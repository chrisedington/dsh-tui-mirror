import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  DshAuthError,
  DshClient,
  DshRemoteError,
  type SessionEventEntry,
  type SessionFollowSnapshot,
} from '../src/index.ts'
import { createMockDshServer, type MockDshServer } from './helpers/mock-dsh.ts'

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('DshClient against a mock DSH Host', () => {
  let mock: MockDshServer
  let client: DshClient

  beforeEach(async () => {
    mock = await createMockDshServer({ token: 'client-test-token', responseDelayMs: 4 })
    client = new DshClient(mock.url, { connectTimeoutMs: 2000, requestTimeoutMs: 2000 })
  })

  afterEach(async () => {
    client.close()
    await mock.close()
  })

  test('connects with the launch token and lists sessions enriched with projections', async () => {
    expect(client.connected).toBe(false)
    await client.connect()
    expect(client.connected).toBe(true)
    expect(client.target.displayUrl).not.toContain('client-test-token')
    const sessions = await client.listSessions()
    expect(sessions.length).toBe(3)
    const main = sessions.find((item) => item.origin !== 'subagent' && item.title === 'Release readiness')
    expect(main).toBeDefined()
    expect(main?.cwd).toBe('/tmp/mock-project')
    expect(main?.projectionValues?.title).toBe('Release readiness')
    expect(sessions.find((item) => item.sessionId === 'session-child-1')?.origin).toBe('subagent')
    expect(sessions[0]?.sessionId).toBe(main?.sessionId)
    // List enrichment is optional and preserves raw summaries when disabled.
    const plain = await client.listSessions({ enrich: false })
    expect(plain.find((item) => item.sessionId === main?.sessionId)?.projectionValues).toBeUndefined()
  })

  test('rejects a bad launch token with a typed auth error', async () => {
    const bad = new DshClient(`http://127.0.0.1:${mock.port}/?token=wrong`)
    await expect(bad.connect()).rejects.toBeInstanceOf(DshAuthError)
    expect(bad.connected).toBe(false)
  })

  test('follows passively, receives snapshots and live assistant frames', async () => {
    await client.connect()
    const sessions = await client.listSessions()
    const main = sessions.find((item) => item.origin !== 'subagent' && item.title === 'Release readiness')!
    const frames: unknown[] = []
    let snapshotSeen = false
    const abort = new AbortController()
    const consumer = (async () => {
      for await (const frame of client.follow({ kind: 'session', sessionId: main.sessionId }, {}, abort.signal)) {
        frames.push(frame)
        if (frame.type === 'snapshot') {
          snapshotSeen = true
          expect(frame.header.id).toBe(main.sessionId)
          expect(frame.hasMore).toBe(true)
          expect(frame.records.length).toBeGreaterThan(0)
        }
        if (frame.type === 'event' && frame.event.type === 'turn/end' && frame.event.seq > 9) break
      }
    })()
    await waitFor(() => snapshotSeen)
    const receipt = await client.prompt(main.sessionId, 'Hello from the test', { mode: 'queue' })
    expect(receipt.accepted).toBe(true)
    expect(client.connected).toBe(true)
    await consumer
    abort.abort()
    const snapshot = frames.find(
      (frame): frame is SessionFollowSnapshot => (frame as { type?: string }).type === 'snapshot',
    )
    expect(snapshot?.projections?.values.title).toBe('Release readiness')
    const streamFrames = frames.filter(
      (frame): frame is { type: 'assistant-stream'; frame: { type: string } } =>
        (frame as { type?: string }).type === 'assistant-stream',
    )
    expect(streamFrames.some((frame) => frame.frame.type === 'chunk')).toBe(true)
    const events = frames.filter((frame): frame is SessionEventEntry => (frame as { type?: string }).type === 'event')
    expect(events.some((frame) => frame.event.type === 'user/message')).toBe(true)
    expect(events.some((frame) => frame.event.type === 'assistant/message')).toBe(true)
    expect(mock.prompts).toEqual([
      { sessionId: main.sessionId, text: 'Hello from the test', mode: 'queue', requestId: receipt.requestId },
    ])
  })

  test('loads older history without activating a session', async () => {
    await client.connect()
    const main = (await client.listSessions()).find((item) => item.title === 'Release readiness')!
    const page = await client.loadOlder({ kind: 'session', sessionId: main.sessionId }, 4)
    expect(page.hasMore).toBe(false)
    expect(page.records.length).toBe(4)
    expect(page.records[1]?.event.type).toBe('user/message')
    const next = await client.loadOlder({ kind: 'session', sessionId: main.sessionId }, 4)
    expect(next.records).toHaveLength(0)
  })

  test('forwards cancellations and surfaces Remote errors', async () => {
    await client.connect()
    await client.cancel('session-does-not-exist').then(
      () => {
        throw new Error('expected rejection')
      },
      (error) => {
        expect(error).toBeInstanceOf(DshRemoteError)
        expect((error as DshRemoteError).remoteCode).toBe('session/not-found')
      },
    )
    const main = (await client.listSessions()).find((item) => item.title === 'Release readiness')!
    await client.cancel(main.sessionId)
    expect(mock.cancels).toEqual([{ sessionId: main.sessionId }])
    await expect(client.prompt(main.sessionId, '   ')).rejects.toThrow('empty prompt')
  })

  test('can reconnect with a fresh API peer', async () => {
    await client.connect()
    expect((await client.listSessions()).length).toBe(3)
    await client.reconnect()
    expect(client.connected).toBe(true)
    expect((await client.listSessions()).length).toBe(3)
    expect((await client.getState((await client.listSessions())[0]!.sessionId)).active).toBe(true)
  })

  test('passive follow can be opened for a subagent address', async () => {
    await client.connect()
    const abort = new AbortController()
    let snapshot: SessionFollowSnapshot | null = null
    for await (const frame of client.follow(
      {
        kind: 'subagent',
        parentSessionId: 'parent',
        childSessionId: 'session-child-1',
        mode: 'unknown',
      },
      {},
      abort.signal,
    )) {
      if (frame.type === 'snapshot') {
        snapshot = frame
        break
      }
    }
    expect(snapshot?.header.id).toBe('session-child-1')
    expect(snapshot?.header.origin).toBe('subagent')
  })
})
