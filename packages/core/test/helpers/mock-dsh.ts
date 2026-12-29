/**
 * Small in-memory DSH Web Host used by unit/integration tests and the local demo.
 * It implements the subset of the Host API the mirror uses, including cookie
 * auth, unary RPCs, and the `/api/remote.mux` session/follow stream.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

interface Entry {
  type: 'event'
  event: { type: string; seq: number; time: number; data: Json; surfaceOp?: 'append' }
}

interface Projections {
  title?: string
  todos?: Array<{ content: string; status: string }>
  goal?: { goal: { objective: string; phase: string; maxGoalRounds: number }; roundsStarted: number }
  modelSelection?: { lastUsed: { provider: string; model: string; reasoningEffort: string } }
  tokenUsage?: { uncachedInputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
  contextPressure?: { pressureTokens: number; projectedTokens: number; contextWindow: number }
}

interface MockSession {
  sessionId: string
  title: string
  cwd: string
  updatedAt: number
  running: boolean
  blank: boolean
  parentSessionId?: string
  origin?: string
  nextSeq: number
  records: Entry[]
  windowStartIndex: number
  projections: Projections
  hasMore: boolean
}

interface Subscriber {
  ws: WebSocket
  streamId: string
}

export interface PromptRecord {
  sessionId: string
  text: string
  mode: string
  requestId: string
}

export interface MockDshServer {
  /** Launch URL including the token query parameter. */
  url: string
  token: string
  port: number
  prompts: PromptRecord[]
  cancels: Array<{ sessionId: string }>
  sessions: Map<string, MockSession>
  emit(sessionId: string, event: Omit<Entry['event'], 'seq' | 'time'> & { seq?: number; time?: number }): Entry
  close(): Promise<void>
}

let idCounter = 0
const nextId = (prefix: string): string => `${prefix}-${++idCounter}`

function now(): number {
  return 1_800_000_000_000 + idCounter
}

function pushEvent(session: MockSession, type: string, data: Json, opts: { inWindow?: boolean } = {}): Entry {
  const entry: Entry = {
    type: 'event',
    event: { type, seq: session.nextSeq++, time: now(), data, surfaceOp: 'append' },
  }
  if (opts.inWindow === false) {
    // Older history: insert before the current window and advance the window start.
    session.records.splice(session.windowStartIndex, 0, entry)
    session.windowStartIndex += 1
    session.hasMore = true
  } else {
    session.records.push(entry)
  }
  return entry
}

function makeSession(
  title: string,
  cwd: string,
  options: { sessionId?: string; older?: boolean; blank?: boolean; parentSessionId?: string; origin?: string } = {},
): MockSession {
  const session: MockSession = {
    sessionId: options.sessionId ?? nextId('session'),
    title,
    cwd,
    updatedAt: now(),
    running: false,
    blank: options.blank ?? false,
    nextSeq: 0,
    records: [],
    windowStartIndex: 0,
    hasMore: false,
    projections: {
      title,
      todos: [],
      modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'max' } },
      tokenUsage: { uncachedInputTokens: 4200, outputTokens: 180, cacheReadTokens: 15000, cacheWriteTokens: 0 },
      contextPressure: { pressureTokens: 6200, projectedTokens: 6400, contextWindow: 1_048_576 },
    },
  }
  if (options.parentSessionId) session.parentSessionId = options.parentSessionId
  if (options.origin) session.origin = options.origin
  if (options.blank) return session

  if (options.older) {
    pushEvent(session, 'turn/start', { turn: 1 }, { inWindow: false })
    pushEvent(
      session,
      'user/message',
      {
        content: [{ type: 'text', text: 'Earlier prompt about the release.' }],
        source: { kind: 'user', rpcId: 'initial-older' },
        role: 'user',
        id: nextId('msg'),
      },
      { inWindow: false },
    )
    pushEvent(
      session,
      'assistant/message',
      {
        turn: 1,
        step: 1,
        message: {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'The earlier answer used the draft notes.' },
            { type: 'text', text: 'The draft release was blocked on two checks.' },
          ],
          source: { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' },
        },
      },
      { inWindow: false },
    )
    pushEvent(session, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, { inWindow: false })
    session.hasMore = true
  }

  pushEvent(session, 'turn/start', { turn: 2 })
  pushEvent(session, 'user/message', {
    content: [{ type: 'text', text: 'Show me the release checklist.' }],
    source: { kind: 'user', rpcId: 'initial-1' },
    role: 'user',
    id: nextId('msg'),
  })
  pushEvent(session, 'assistant/message', {
    turn: 2,
    step: 1,
    message: {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'I should inspect the repository files before answering.' },
        {
          type: 'text',
          text: 'Here is the current **release checklist**:\n\n- [x] Version bumped\n- [ ] Publish notes',
        },
        { type: 'tool-call', id: 'call-initial', name: 'read', arguments: '{"path":"CHECKLIST.md"}' },
      ],
      source: { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' },
    },
  })
  pushEvent(session, 'tool/call', {
    turn: 2,
    step: 1,
    callId: 'call-initial',
    name: 'read',
    arguments: '{"path":"CHECKLIST.md"}',
  })
  pushEvent(session, 'tool/result', {
    turn: 2,
    step: 1,
    message: {
      role: 'tool',
      toolCallId: 'call-initial',
      isError: false,
      content: [{ type: 'text', text: '- [x] Version bumped\n- [ ] Publish notes\n- [ ] Tag the release' }],
    },
  })
  pushEvent(session, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  session.projections.todos = [
    { content: 'Verify changelog', status: 'in_progress' },
    { content: 'Publish notes', status: 'pending' },
  ]
  return session
}

function json(
  res: ServerResponse,
  status: number,
  value: unknown,
  headers: Record<string, string | string[]> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(value))
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Start a mock Host on an ephemeral loopback port. */
export async function createMockDshServer(
  options: { token?: string; responseDelayMs?: number } = {},
): Promise<MockDshServer> {
  const token = options.token ?? 'mock-token'
  const delayMs = options.responseDelayMs ?? 8
  const prompts: PromptRecord[] = []
  const cancels: Array<{ sessionId: string }> = []
  const sessions = new Map<string, MockSession>()
  const subscribers = new Map<string, Set<Subscriber>>()
  const validCookies = new Set<string>()
  let cookieCounter = 0
  const sockets = new Set<WebSocket>()

  const main = makeSession('Release readiness', '/tmp/mock-project', { sessionId: 'session-main-1', older: true })
  sessions.set(main.sessionId, main)
  const child = makeSession('Inspect dependencies', '/tmp/mock-project', {
    sessionId: 'session-child-1',
    parentSessionId: main.sessionId,
    origin: 'subagent',
  })
  sessions.set(child.sessionId, child)
  const second = makeSession('Refactor auth flow', '/tmp/other-project', { sessionId: 'session-second-2' })
  sessions.set(second.sessionId, second)
  main.updatedAt = now()
  second.updatedAt = now() - 60_000
  child.updatedAt = now() - 120_000

  const subscribersFor = (sessionId: string): Set<Subscriber> => {
    let set = subscribers.get(sessionId)
    if (!set) {
      set = new Set()
      subscribers.set(sessionId, set)
    }
    return set
  }

  const sendFrame = (subscriber: Subscriber, frame: unknown): void => {
    if (subscriber.ws.readyState === 1) {
      subscriber.ws.send(JSON.stringify({ type: 'item', streamId: subscriber.streamId, value: frame }))
    }
  }

  const broadcast = (sessionId: string, frame: unknown): void => {
    for (const subscriber of subscribersFor(sessionId)) sendFrame(subscriber, frame)
  }

  const emit: MockDshServer['emit'] = (sessionId, event) => {
    const session = sessions.get(sessionId)
    if (!session) throw new Error(`unknown mock session ${sessionId}`)
    const entry: Entry = {
      type: 'event',
      event: {
        type: event.type,
        seq: event.seq ?? session.nextSeq++,
        time: event.time ?? now(),
        data: event.data,
        ...(event.surfaceOp ? { surfaceOp: event.surfaceOp } : {}),
      },
    }
    if (entry.event.seq >= session.nextSeq) session.nextSeq = entry.event.seq + 1
    session.records.push(entry)
    broadcast(sessionId, entry)
    return entry
  }

  const scheduleAutoResponse = (session: MockSession, prompt: PromptRecord): void => {
    const steps: Array<() => void> = []
    let step = 0
    const run = (): void => {
      const next = steps[step++]
      if (!next) return
      next()
      setTimeout(run, delayMs)
    }
    const text = prompt.text
    steps.push(() => {
      session.running = true
      session.updatedAt = now()
      emit(session.sessionId, { type: 'turn/start', data: { turn: 3 } })
    })
    steps.push(() => {
      emit(session.sessionId, {
        type: 'user/message',
        data: {
          content: [{ type: 'text', text }],
          source: { kind: 'user', rpcId: prompt.requestId },
          role: 'user',
          id: nextId('msg'),
        },
      })
    })
    steps.push(() => {
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'start',
          attemptId: 'mock-attempt',
          revision: 1,
          turn: 3,
          step: 1,
          startedAfterSeq: session.nextSeq - 1,
        },
      })
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'mock-attempt',
          revision: 2,
          index: 0,
          time: now(),
          chunk: { type: 'block-start', index: 0, blockType: 'reasoning' },
        },
      })
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'mock-attempt',
          revision: 3,
          index: 1,
          time: now(),
          chunk: { type: 'reasoning-delta', index: 0, text: 'Mock reasoning about the prompt.' },
        },
      })
    })
    steps.push(() => {
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'mock-attempt',
          revision: 4,
          index: 2,
          time: now(),
          chunk: { type: 'block-start', index: 1, blockType: 'text' },
        },
      })
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'mock-attempt',
          revision: 5,
          index: 3,
          time: now(),
          chunk: { type: 'text-delta', index: 1, text: 'Echo: ' },
        },
      })
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'mock-attempt',
          revision: 6,
          index: 4,
          time: now(),
          chunk: { type: 'text-delta', index: 1, text },
        },
      })
    })
    steps.push(() => {
      broadcast(session.sessionId, {
        type: 'assistant-stream',
        frame: {
          type: 'end',
          attemptId: 'mock-attempt',
          revision: 7,
          index: 5,
          outcome: { kind: 'committed', eventType: 'assistant/message', seq: session.nextSeq + 2 },
        },
      })
      emit(session.sessionId, {
        type: 'assistant/message',
        data: {
          turn: 3,
          step: 1,
          message: {
            role: 'assistant',
            content: [
              { type: 'reasoning', text: 'Mock reasoning about the prompt.' },
              { type: 'text', text: `Echo: ${text}` },
            ],
            source: { kind: 'model', provider: 'mock-provider', model: 'mock-model' },
          },
        },
      })
    })
    steps.push(() => {
      session.running = false
      session.updatedAt = now()
      emit(session.sessionId, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
      const title = text.length > 28 ? `${text.slice(0, 27)}…` : text
      session.title = title
      session.projections.title = title
      emit(session.sessionId, { type: 'session/title', data: { title, source: { kind: 'fallback' } } })
    })
    setTimeout(run, delayMs)
  }

  const handleRpc = async (
    method: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: true; value: Json } | { ok: false; code: string; message: string }> => {
    const request = (args.request ?? {}) as Record<string, unknown>
    switch (method) {
      case 'session/list': {
        const items = [...sessions.values()]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((session) => ({
            sessionId: session.sessionId,
            updatedAt: session.updatedAt,
            running: session.running,
            agentAvailable: session.running,
            blank: session.blank,
            cwd: session.cwd,
            ...(session.parentSessionId ? { parentSessionId: session.parentSessionId } : {}),
            ...(session.origin ? { origin: session.origin } : {}),
          })) as Json
        return { ok: true, value: { items } }
      }
      case 'session/projections': {
        const session = sessions.get(String(request.sessionId))
        if (!session) return { ok: true, value: null }
        return {
          ok: true,
          value: { kind: 'sequenced', asOfSeq: session.nextSeq - 1, values: session.projections as unknown as Json },
        }
      }
      case 'session/state': {
        const session = sessions.get(String(request.sessionId))
        if (!session) return { ok: false, code: 'session/not-found', message: 'session not found' }
        return {
          ok: true,
          value: { cursor: session.nextSeq - 1, active: true, running: session.running, queue: [], pendingInput: [] },
        }
      }
      case 'session/prompt': {
        const session = sessions.get(String(request.sessionId))
        if (!session) return { ok: false, code: 'session/not-found', message: 'session not found' }
        const prompt: PromptRecord = {
          sessionId: session.sessionId,
          text: String((Array.isArray(request.content) ? request.content[0] : undefined)?.text ?? ''),
          mode: String(request.mode),
          requestId: String(request.requestId),
        }
        prompts.push(prompt)
        scheduleAutoResponse(session, prompt)
        return { ok: true, value: { accepted: true } }
      }
      case 'session/cancel': {
        const session = sessions.get(String(request.sessionId))
        if (!session) return { ok: false, code: 'session/not-found', message: 'session not found' }
        cancels.push({ sessionId: session.sessionId })
        if (session.running) {
          session.running = false
          setTimeout(
            () =>
              emit(session.sessionId, {
                type: 'turn/end',
                data: { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } },
              }),
            delayMs,
          )
        }
        return { ok: true, value: { accepted: true } }
      }
      case 'session/events': {
        const address = (request.address ?? {}) as Record<string, unknown>
        const id = String(address.sessionId ?? address.childSessionId ?? '')
        const session = sessions.get(id)
        if (!session) return { ok: false, code: 'session/not-found', message: 'session not found' }
        const before = typeof request.beforeSeq === 'number' ? request.beforeSeq : session.nextSeq
        const older = session.records
          .filter((entry) => entry.event.seq < before)
          .slice(0, session.windowStartIndex || 0)
        if (older.length > 0) {
          session.windowStartIndex = 0
          session.hasMore = false
        }
        return { ok: true, value: { cursor: session.nextSeq - 1, records: older as unknown as Json, hasMore: false } }
      }
      default:
        return { ok: false, code: 'gateway/not-found', message: `unknown mock method ${method}` }
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    if (req.method === 'GET' && url.pathname === '/connect') {
      const tokens = url.searchParams.getAll('token')
      const interactions = url.searchParams.getAll('interactions')
      if (tokens.length !== 1 || tokens[0] !== token) {
        res.writeHead(401, { 'content-type': 'text/plain' })
        res.end('unauthorized')
        return
      }
      if (interactions.length > 1 || (interactions[0] !== 'answer' && interactions[0] !== 'none')) {
        res.writeHead(400, { 'content-type': 'text/plain' })
        res.end('interactions must be declared once as answer or none')
        return
      }
      const cookie = `dsh-auth-mock=peer-${++cookieCounter}`
      validCookies.add(cookie)
      res.writeHead(302, {
        location: './api/remote.mux',
        'set-cookie': `${cookie}; Max-Age=3600; Path=/; HttpOnly; SameSite=Strict`,
        'cache-control': 'no-store',
      })
      res.end()
      return
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const cookie = (req.headers.cookie ?? '').split(';')[0]?.trim() ?? ''
      if (!validCookies.has(cookie)) {
        res.writeHead(401, { 'content-type': 'text/plain' })
        res.end('unauthorized')
        return
      }
      let body: { type?: string; rpcId?: string; method?: string; payload?: { args?: Record<string, unknown> } }
      try {
        body = (await readBody(req)) as typeof body
      } catch {
        res.writeHead(400)
        res.end('bad json')
        return
      }
      const method = body.method ?? url.pathname.slice('/api/'.length)
      if (
        body.type !== 'client-request' ||
        typeof body.rpcId !== 'string' ||
        typeof body.method !== 'string' ||
        url.pathname !== `/api/${method}`
      ) {
        json(res, 400, {
          type: 'server-response',
          rpcId: body.rpcId ?? 'invalid',
          result: { ok: false, error: { code: 'gateway/bad-request', message: 'invalid envelope', details: {} } },
        })
        return
      }
      const result = await handleRpc(method, body.payload?.args ?? {})
      json(
        res,
        200,
        result.ok
          ? { type: 'server-response', rpcId: body.rpcId, result: { ok: true, value: result.value } }
          : {
              type: 'server-response',
              rpcId: body.rpcId,
              result: { ok: false, error: { code: result.code, message: result.message, details: {} } },
            },
      )
      return
    }
    res.writeHead(404)
    res.end('not found')
  })

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    const cookie = (req.headers.cookie ?? '').split(';')[0]?.trim() ?? ''
    if (url.pathname !== '/api/remote.mux' || !validCookies.has(cookie)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', (ws: WebSocket) => {
    sockets.add(ws)
    const own: Array<{ sessionId: string; subscriber: Subscriber }> = []
    ws.on('message', (raw) => {
      let message: { type?: string; streamId?: string; endpoint?: string; payload?: { args?: unknown } }
      try {
        message = JSON.parse(String(raw)) as typeof message
      } catch {
        return
      }
      if (message.type !== 'open' || !message.streamId || !message.endpoint) return
      if (message.endpoint !== 'session/follow') {
        ws.send(
          JSON.stringify({
            type: 'error',
            streamId: message.streamId,
            error: { code: 'gateway/not-found', message: 'unsupported stream', details: {} },
          }),
        )
        return
      }
      const args = (message.payload?.args ?? {}) as {
        request?: { address?: { kind?: string; sessionId?: string; childSessionId?: string } }
      }
      const address = args.request?.address
      const sessionId = address?.kind === 'subagent' ? address.childSessionId : address?.sessionId
      const session = sessionId ? sessions.get(sessionId) : undefined
      if (!session) {
        ws.send(
          JSON.stringify({
            type: 'error',
            streamId: message.streamId,
            error: { code: 'session/not-found', message: 'session not found', details: {} },
          }),
        )
        return
      }
      const windowRecords = session.records.slice(session.windowStartIndex)
      ws.send(
        JSON.stringify({
          type: 'item',
          streamId: message.streamId,
          value: {
            type: 'snapshot',
            header: {
              version: 4,
              id: session.sessionId,
              createdAt: session.updatedAt - 10_000,
              cwd: session.cwd,
              ...(session.parentSessionId ? { parentSession: session.parentSessionId } : {}),
              ...(session.origin ? { origin: session.origin } : {}),
              isSeeded: false,
              agentPreset: 'standard',
            },
            cursor: session.nextSeq - 1,
            records: windowRecords,
            hasMore: session.hasMore,
            projections: { asOfSeq: session.nextSeq - 1, values: session.projections },
            assistantStream: { revision: 0 },
          },
        }),
      )
      const subscriber: Subscriber = { ws, streamId: message.streamId }
      subscribersFor(session.sessionId).add(subscriber)
      own.push({ sessionId: session.sessionId, subscriber })
    })
    ws.on('close', () => {
      sockets.delete(ws)
      for (const item of own) subscribersFor(item.sessionId).delete(item.subscriber)
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`,
    token,
    port,
    prompts,
    cancels,
    sessions,
    emit,
    close: async () => {
      for (const ws of sockets) ws.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
