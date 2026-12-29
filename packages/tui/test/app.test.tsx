import { afterEach, describe, expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'
import { DshClient } from '@dsh-mirror/core'
import { createMockDshServer, type MockDshServer } from '../../core/test/helpers/mock-dsh.ts'
import { App } from '../src/app.tsx'
import { MirrorController } from '../src/controller.ts'

type Screen = Awaited<ReturnType<typeof testRender>>

const PHONE = { width: 54, height: 27 }
const DESKTOP = { width: 130, height: 36 }

describe('browsing sessions', () => {
  let mock: MockDshServer
  let controller: MirrorController
  let screen: Screen

  async function open(size: { width: number; height: number }): Promise<void> {
    mock = await createMockDshServer({ token: 'app-token', responseDelayMs: 5 })
    const client = new DshClient(mock.url, { connectTimeoutMs: 2000, requestTimeoutMs: 2000 })
    controller = new MirrorController(client, { cwd: '/tmp/mock-project', sessionPollMs: 0 })
    screen = await testRender(
      <App controller={controller} host={mock.url} launchUrl={mock.url} ownsHost={false} onQuit={() => {}} />,
      size,
    )
    await act(async () => controller.start())
    await see('release checklist')
  }

  /** Draws until `text` is on the screen, and returns that screen. */
  async function see(text: string): Promise<string> {
    const deadline = Date.now() + 2500
    for (;;) {
      await act(async () => {
        await Bun.sleep(5)
        await screen.renderOnce()
      })
      const frame = screen.captureCharFrame()
      if (frame.includes(text)) return frame
      if (Date.now() > deadline) throw new Error(`Never saw “${text}” in:\n${frame}`)
    }
  }

  async function press(key: string, modifiers?: { ctrl?: boolean }): Promise<void> {
    await act(async () => {
      screen.mockInput.pressKey(key, modifiers)
      await Bun.sleep(30)
    })
  }

  afterEach(async () => {
    controller.stop()
    await act(async () => screen.renderer.destroy())
    await mock.close()
  })

  test('ctrl+b shows the sessions on a phone, and Enter opens one', async () => {
    await open(PHONE)
    await press('b', { ctrl: true })
    const frame = await see('SWITCH DSH SESSION')
    expect(frame).toContain('Release readiness')
    expect(frame).toContain('Refactor auth flow')
    expect(frame).not.toContain('MESSAGE')
    expect(frame).not.toContain('Inspect dependencies')

    for (const letter of 'auth') await press(letter)
    await see('1/1')
    await press('RETURN')
    await see('MESSAGE')
    expect(controller.getSnapshot().activeSessionId).toBe('session-second-2')
  })

  test('tapping a session opens it', async () => {
    await open(PHONE)
    await press('TAB')
    const rows = (await see('Refactor auth flow')).split('\n')
    const y = rows.findIndex((row) => row.includes('Refactor auth flow'))
    await act(async () => screen.mockMouse.click(8, y))
    await see('MESSAGE')
    expect(controller.getSnapshot().activeSessionId).toBe('session-second-2')
  })

  test('a half-written message survives a dialog', async () => {
    await open(PHONE)
    await act(async () => screen.mockInput.typeText('not sent yet'))
    await see('not sent yet')
    await press('b', { ctrl: true })
    await see('SWITCH DSH SESSION')
    await press('ESCAPE')
    await see('not sent yet')
    await act(async () => screen.mockInput.typeText(', still typing'))
    await see('not sent yet, still typing')
  })

  test('a wide terminal uses the sidebar, and shrinking gives the keyboard back to the message', async () => {
    await open(DESKTOP)
    await press('b', { ctrl: true })
    const frame = await see('esc back')
    expect(frame).toContain('SESSIONS')
    expect(frame).toContain('MESSAGE')

    await act(async () => screen.resize(PHONE.width, PHONE.height))
    await see('ctrl+b sessions')
    await act(async () => screen.mockInput.typeText('hello'))
    await see('hello')
  })

  test('a phone header gives the title the room that is left', async () => {
    await open(PHONE)
    const header = (await see('connected')).split('\n')[0]
    expect(header).toContain('Release readiness')
  })
})
