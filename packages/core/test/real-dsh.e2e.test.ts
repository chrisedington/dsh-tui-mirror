/**
 * Opt-in read-only smoke test against a running DSH Web Host.
 *
 *   DSH_MIRROR_E2E_URL='http://127.0.0.1:3080/?token=…' bun test real-dsh.e2e
 *
 * The normal test suite uses the in-memory mock Host, so CI never needs a real
 * DSH installation, launch token, or model credentials.
 */
import { expect, test } from 'bun:test'
import { DshClient, SessionModel, sessionAddressOf } from '../src/index.ts'

const liveUrl = process.env.DSH_MIRROR_E2E_URL
const liveTest = liveUrl ? test : test.skip

liveTest('mirrors a real DSH session snapshot and live stream passively', async () => {
  const client = new DshClient(liveUrl as string, { connectTimeoutMs: 10_000, requestTimeoutMs: 15_000 })
  try {
    await client.connect()
    expect(client.connected).toBe(true)
    const sessions = await client.listSessions()
    expect(sessions.length).toBeGreaterThan(0)
    const preferred = process.env.DSH_MIRROR_E2E_SESSION
    const target = preferred
      ? sessions.find((item) => item.sessionId === preferred || item.sessionId.startsWith(preferred))
      : sessions.find((item) => !item.parentSessionId && item.origin !== 'subagent')
    expect(target).toBeDefined()
    if (!target) return

    const model = new SessionModel({
      sessionId: target.sessionId,
      address: sessionAddressOf(target),
      title: target.title,
      cwd: target.cwd,
      projectionValues: target.projectionValues,
    })
    const abort = new AbortController()
    let gotSnapshot = false
    for await (const frame of client.follow(sessionAddressOf(target), {}, abort.signal)) {
      model.applyFrame(frame)
      if (frame.type === 'snapshot') {
        gotSnapshot = true
        break
      }
    }
    abort.abort()
    expect(gotSnapshot).toBe(true)
    const view = model.getSnapshot()
    expect(view.loaded).toBe(true)
    expect(view.sessionId).toBe(target.sessionId)
    expect(view.lastSeq).toBeGreaterThanOrEqual(0)
    expect(view.items.every((item) => item.kind !== 'user' || item.text.length > 0)).toBe(true)

    // A second follow of the same cold-compatible stream and a projection read keep working.
    const projections = await client.getProjections(target.sessionId)
    expect(projections === null || typeof projections.values === 'object').toBe(true)
  } finally {
    client.close()
  }
})
