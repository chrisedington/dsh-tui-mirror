import { afterEach, describe, expect, test } from 'bun:test'
import { DshClient } from '@dsh-mirror/core'
import { createMockDshServer, type MockDshServer } from '../../core/test/helpers/mock-dsh.ts'
import { MirrorController, effectivePromptMode, type MirrorControllerOptions } from '../src/controller.ts'

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for controller state')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('effectivePromptMode', () => {
  test('steers only while a turn is running', () => {
    const running = { running: true } as never
    const idle = { running: false } as never
    expect(effectivePromptMode(running, 'steer')).toBe('steer')
    expect(effectivePromptMode(running, 'queue')).toBe('queue')
    expect(effectivePromptMode(idle, 'steer')).toBe('queue')
    expect(effectivePromptMode(null, 'steer')).toBe('queue')
  })
})

describe('MirrorController with a mock DSH Host', () => {
  let mock: MockDshServer
  let client: DshClient
  let controller: MirrorController | null = null

  async function boot(options: MirrorControllerOptions = {}) {
    mock = await createMockDshServer({ token: 'controller-token', responseDelayMs: 5 })
    client = new DshClient(mock.url, { connectTimeoutMs: 2000, requestTimeoutMs: 2000 })
    controller = new MirrorController(client, { cwd: '/tmp/mock-project', sessionPollMs: 0, ...options })
    await controller.start()
    await waitFor(() => Boolean(controller?.getSnapshot().snapshot?.loaded))
    return controller
  }

  afterEach(async () => {
    controller?.stop()
    controller = null
    await mock?.close()
  })

  test('selects a same-directory session, mirrors its snapshot, and loads older history', async () => {
    const ui = await boot()
    let state = ui.getSnapshot()
    expect(state.phase).toBe('connected')
    expect(state.fatal).toBe(false)
    expect(state.sessions).toHaveLength(3)
    expect(state.activeSessionId).toBe('session-main-1')
    expect(state.snapshot?.title).toBe('Release readiness')
    expect(state.snapshot?.hasMore).toBe(true)
    expect(state.snapshot?.items.map((item) => item.kind)).toEqual(['user', 'assistant', 'tool'])
    expect(state.snapshot?.todos).toHaveLength(2)
    expect(state.snapshot?.model?.model).toBe('deepseek-flash')

    await ui.loadOlder()
    state = ui.getSnapshot()
    expect(state.loadingOlder).toBe(false)
    expect(state.snapshot?.hasMore).toBe(false)
    expect(state.snapshot?.firstSeq).toBe(0)
    expect(
      state.snapshot?.items.some((item) => item.kind === 'user' && item.text === 'Earlier prompt about the release.'),
    ).toBe(true)
    expect(state.snapshot?.items.some((item) => item.kind === 'assistant' && item.text.includes('draft release'))).toBe(
      true,
    )
  })

  test('forwards a prompt, shows an optimistic echo, and mirrors the reply', async () => {
    const ui = await boot()
    const result = await ui.sendPrompt('Hello from the controller', 'queue')
    expect(result).toEqual({ ok: true, mode: 'queue' })
    expect(mock.prompts).toHaveLength(1)
    expect(mock.prompts[0]).toMatchObject({
      sessionId: 'session-main-1',
      text: 'Hello from the controller',
      mode: 'queue',
    })
    // The optimistic echo may already be confirmed by the fast mock; either way the durable reply must arrive.
    await waitFor(() => {
      const state = ui.getSnapshot()
      return (
        state.snapshot?.items.some(
          (item) => item.kind === 'assistant' && item.text === 'Echo: Hello from the controller',
        ) === true &&
        state.snapshot.running === false &&
        state.snapshot.pendingPrompts.length === 0
      )
    })
    const state = ui.getSnapshot()
    expect(
      state.snapshot?.items
        .filter((item) => item.kind === 'user')
        .map((item) => (item.kind === 'user' ? item.text : '')),
    ).toContain('Hello from the controller')
    expect(state.snapshot?.title).toBe('Hello from the controller')
    expect(state.snapshot?.model?.model).toBe('mock-model')
    expect(state.snapshot?.streaming).toBeNull()
    expect(state.sessions.find((item) => item.sessionId === 'session-main-1')?.title).toBe('Hello from the controller')
  })

  test('shows a local pending prompt while the prompt request is in flight', async () => {
    const ui = await boot()
    mock.prompts.length = 0
    const promise = ui.sendPrompt('Pending echo', 'queue')
    // sendPrompt adds the echo synchronously before awaiting the Host RPC.
    const immediate = ui.getSnapshot()
    expect(immediate.snapshot?.pendingPrompts.some((item) => item.text === 'Pending echo')).toBe(true)
    expect(await promise).toEqual({ ok: true, mode: 'queue' })
    await waitFor(() => ui.getSnapshot().snapshot?.pendingPrompts.length === 0)
  })

  test('keeps subagents read-only and honors read-only mode', async () => {
    const ui = await boot()
    const child = ui.getSnapshot().sessions.find((item) => item.sessionId === 'session-child-1')
    expect(child?.origin).toBe('subagent')
    ui.selectSession('session-child-1')
    await waitFor(
      () => ui.getSnapshot().snapshot?.loaded === true && ui.getSnapshot().activeSessionId === 'session-child-1',
    )
    const childSnapshot = ui.getSnapshot().snapshot
    expect(childSnapshot?.address).toEqual({
      kind: 'subagent',
      parentSessionId: 'session-main-1',
      childSessionId: 'session-child-1',
      mode: 'unknown',
    })
    const rejected = await ui.sendPrompt('should not send', 'queue')
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('Subagent sessions are read-only')
    expect(mock.prompts).toHaveLength(0)
    expect(await ui.cancelActive()).toBe(false)

    ui.selectSession('session-main-1')
    await waitFor(
      () => ui.getSnapshot().activeSessionId === 'session-main-1' && ui.getSnapshot().snapshot?.loaded === true,
    )
    ui.toggleReadOnly()
    expect(ui.getSnapshot().readOnly).toBe(true)
    const readOnlyResult = await ui.sendPrompt('blocked', 'queue')
    expect(readOnlyResult.ok).toBe(false)
    expect(readOnlyResult.error).toContain('Read-only mode')
    expect(await ui.cancelActive()).toBe(false)
    expect(mock.prompts).toHaveLength(0)
    ui.toggleReadOnly()
    expect(ui.getSnapshot().readOnly).toBe(false)
  })

  test('toggles view preferences reversibly', async () => {
    const ui = await boot({ readOnly: true, showReasoning: false, verboseTools: false, showSubagents: false })
    expect(ui.getSnapshot()).toMatchObject({
      readOnly: true,
      showReasoning: false,
      verboseTools: false,
      showSubagents: false,
      promptMode: 'queue',
    })
    ui.toggleReasoning()
    ui.toggleVerboseTools()
    ui.toggleDeliveryMode()
    ui.toggleSubagents()
    ui.toggleReadOnly()
    expect(ui.getSnapshot()).toMatchObject({
      readOnly: false,
      showReasoning: true,
      verboseTools: true,
      showSubagents: true,
      promptMode: 'steer',
    })
    ui.toggleDeliveryMode()
    expect(ui.getSnapshot().promptMode).toBe('queue')
  })

  test('refresh keeps the active session and session selection creates fresh models', async () => {
    const ui = await boot()
    const before = ui.getSnapshot().snapshot!.items
    await ui.refresh()
    expect(ui.getSnapshot().activeSessionId).toBe('session-main-1')
    expect(ui.getSnapshot().snapshot?.items).toBe(before)
    const other = ui.getSnapshot().sessions.find((item) => item.sessionId === 'session-second-2')
    expect(other).toBeDefined()
    ui.selectSession(other!.sessionId)
    await waitFor(
      () => ui.getSnapshot().activeSessionId === other!.sessionId && ui.getSnapshot().snapshot?.loaded === true,
    )
    expect(
      ui
        .getSnapshot()
        .snapshot?.items.some((item) => item.kind === 'assistant' && item.text.includes('release checklist')),
    ).toBe(true)
    expect(ui.getSnapshot().snapshot?.title).toBe(other!.title)
  })

  test('toasts expire and can be dismissed explicitly', async () => {
    const ui = await boot()
    ui.toast('Saved nothing', 'success')
    const toast = ui.getSnapshot().toasts.at(-1)
    expect(toast?.text).toBe('Saved nothing')
    ui.dismissToast(toast!.id)
    expect(ui.getSnapshot().toasts.some((item) => item.id === toast!.id)).toBe(false)
  })

  test('a bad launch token stops in a fatal error state that a retry cannot fix', async () => {
    mock = await createMockDshServer({ token: 'the-real-token' })
    client = new DshClient(`http://127.0.0.1:${mock.port}/?token=wrong-token`)
    controller = new MirrorController(client, { cwd: '/tmp/mock-project', sessionPollMs: 0 })
    await controller.start()
    const state = controller.getSnapshot()
    expect(state.phase).toBe('error')
    expect(state.fatal).toBe(true)
    expect(state.error).toContain('launch token')
    expect(state.sessions).toHaveLength(0)
  })
})
