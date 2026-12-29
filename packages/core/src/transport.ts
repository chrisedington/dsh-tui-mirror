import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { DshAuthError, DshDisconnectedError, DshError, DshRemoteError } from './errors.ts'
import { apiUrl, buildConnectUrl, type DshTarget } from './launch-url.ts'

type Waiter = {
  resolve: (result: IteratorResult<unknown>) => void
  reject: (error: unknown) => void
  cleanup?: () => void
}

/** One-consumer queue bridging WebSocket frames to an async generator. */
class StreamQueue {
  private readonly items: unknown[] = []
  private readonly waiters: Waiter[] = []
  private ended = false
  private failure: unknown

  push(item: unknown): void {
    if (this.ended) return
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter.cleanup?.()
      waiter.resolve({ value: item, done: false })
    } else {
      this.items.push(item)
    }
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    for (const waiter of this.waiters.splice(0)) {
      waiter.cleanup?.()
      waiter.resolve({ value: undefined, done: true })
    }
  }

  fail(error: unknown): void {
    if (this.ended) return
    this.ended = true
    this.failure = error
    for (const waiter of this.waiters.splice(0)) {
      waiter.cleanup?.()
      waiter.reject(error)
    }
  }

  next(signal?: AbortSignal): Promise<IteratorResult<unknown>> {
    if (this.items.length > 0) {
      return Promise.resolve({ value: this.items.shift(), done: false })
    }
    if (this.failure !== undefined) return Promise.reject(this.failure)
    if (this.ended) return Promise.resolve({ value: undefined, done: true })
    if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))

    return new Promise<IteratorResult<unknown>>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject }
      if (signal) {
        const onAbort = (): void => {
          const index = this.waiters.indexOf(waiter)
          if (index >= 0) this.waiters.splice(index, 1)
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        waiter.cleanup = () => signal.removeEventListener('abort', onAbort)
      }
      this.waiters.push(waiter)
    })
  }
}

interface WireEnvelope {
  type?: unknown
  rpcId?: unknown
  result?: { ok?: unknown; value?: unknown; error?: { code?: unknown; message?: unknown; details?: unknown } }
}

export interface DshTransportOptions {
  target: DshTarget
  /** Timeout for opening the token exchange and WebSocket. */
  connectTimeoutMs?: number
  /** Default timeout for unary RPCs. */
  requestTimeoutMs?: number
}

/**
 * Authenticated transport for a DSH Web Host. It owns one API Peer (one WebSocket)
 * and exposes unary RPC calls plus multiplexed Gateway streams. It never calls a
 * model or subscribes to forwarded UI events unless asked.
 */
export class DshTransport {
  readonly target: DshTarget
  private readonly connectTimeoutMs: number
  private readonly requestTimeoutMs: number
  private cookie?: string
  private socket?: WebSocket
  private connecting?: Promise<void>
  private closing = false
  private readonly streams = new Map<string, StreamQueue>()
  private disconnectHandler?: (error: DshDisconnectedError) => void

  constructor(options: DshTransportOptions) {
    this.target = options.target
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000
    this.requestTimeoutMs = options.requestTimeoutMs ?? 20_000
  }

  /** Register a callback fired when an established socket closes unexpectedly. */
  onDisconnect(handler: (error: DshDisconnectedError) => void): void {
    this.disconnectHandler = handler
  }

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN && this.cookie !== undefined
  }

  /** Exchange the launch token for a fresh API cookie, then open the authenticated mux socket. */
  async connect(): Promise<void> {
    if (this.connected) return
    if (this.connecting) return this.connecting
    this.closing = false
    const attempt = this.doConnect()
    this.connecting = attempt
    try {
      await attempt
    } finally {
      if (this.connecting === attempt) this.connecting = undefined
    }
  }

  private async doConnect(): Promise<void> {
    this.cookie = undefined
    const cookie = await this.exchangeToken()
    this.cookie = cookie
    try {
      await this.openSocket(cookie)
    } catch (error) {
      this.cookie = undefined
      throw error
    }
  }

  private async exchangeToken(): Promise<string> {
    const url = buildConnectUrl(this.target, 'answer')
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/plain' },
        signal: AbortSignal.timeout(this.connectTimeoutMs),
      })
    } catch {
      throw new DshDisconnectedError(
        `Could not reach DSH at ${this.target.displayUrl}. Check that DSH is still running and that the URL is reachable.`,
      )
    }
    if (response.status === 401) {
      throw new DshAuthError(
        'DSH rejected the launch token. Copy the current `dsh web:` URL (it includes ?token=…) and try again.',
      )
    }
    if (response.status !== 302 && response.status !== 303) {
      const detail = await response.text().catch(() => '')
      throw new DshError(
        `DSH token exchange failed with HTTP ${response.status}${detail ? `: ${detail.trim().slice(0, 160)}` : ''}`,
        'DSH_PROTOCOL',
      )
    }
    const headers = response.headers as Headers & { getSetCookie?: () => string[] }
    const setCookie = headers.getSetCookie?.()[0] ?? headers.get('set-cookie') ?? ''
    const cookie = setCookie.split(';', 1)[0]?.trim() ?? ''
    if (!cookie.includes('=')) {
      throw new DshError('DSH token exchange succeeded without issuing an API cookie.', 'DSH_PROTOCOL')
    }
    return cookie
  }

  private openSocket(cookie: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let opened = false
      let settled = false
      const socket = new WebSocket(this.target.muxUrl, {
        headers: { Cookie: cookie },
        handshakeTimeout: this.connectTimeoutMs,
        perMessageDeflate: true,
      })
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        socket.terminate()
        reject(new DshDisconnectedError(`Timed out opening the live stream to ${this.target.displayUrl}.`))
      }, this.connectTimeoutMs)
      timer.unref?.()

      socket.on('open', () => {
        opened = true
        settled = true
        clearTimeout(timer)
        this.socket = socket
        resolve()
      })
      socket.on('message', (data) => this.handleMessage(socket, data))
      socket.on('error', (error: Error) => {
        if (!opened && !settled) {
          settled = true
          clearTimeout(timer)
          reject(new DshDisconnectedError(`Could not open the DSH live stream: ${error.message}`))
        }
      })
      socket.on('close', (code: number, reason: Buffer) => {
        if (!opened) {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            reject(new DshDisconnectedError(`DSH closed the live stream while connecting (code ${code}).`))
          }
          return
        }
        this.handleSocketClosed(socket, code, reason.toString())
      })
    })
  }

  private handleSocketClosed(socket: WebSocket, code: number, reason: string): void {
    if (this.socket !== socket) return
    this.socket = undefined
    this.cookie = undefined
    const detail = reason ? `: ${reason}` : ''
    const error = new DshDisconnectedError(`The live DSH connection closed (code ${code}${detail}).`)
    for (const queue of this.streams.values()) queue.fail(error)
    this.streams.clear()
    if (!this.closing) this.disconnectHandler?.(error)
  }

  private handleMessage(socket: WebSocket, data: WebSocket.RawData): void {
    if (socket !== this.socket) return
    let message: { type?: unknown; streamId?: unknown; value?: unknown; error?: unknown }
    try {
      message = JSON.parse(data.toString()) as typeof message
    } catch {
      return
    }
    if (typeof message.streamId !== 'string') return
    const queue = this.streams.get(message.streamId)
    if (!queue) return
    if (message.type === 'item') {
      queue.push(message.value)
    } else if (message.type === 'end') {
      this.streams.delete(message.streamId)
      queue.end()
    } else if (message.type === 'error') {
      this.streams.delete(message.streamId)
      const remote = message.error as { code?: unknown; message?: unknown; details?: unknown } | undefined
      const code = typeof remote?.code === 'string' ? remote.code : 'gateway/internal'
      const text = typeof remote?.message === 'string' ? remote.message : 'DSH reported a stream error.'
      queue.fail(new DshRemoteError(code, text, remote?.details))
    }
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState !== WebSocket.OPEN) throw new DshDisconnectedError()
    socket.send(JSON.stringify(message))
  }

  /** Close the socket (which also revokes this API cookie on the Host) and fail active streams. */
  close(): void {
    this.closing = true
    const socket = this.socket
    this.socket = undefined
    this.cookie = undefined
    const error = new DshDisconnectedError('The mirror closed its DSH connection.')
    for (const queue of this.streams.values()) queue.fail(error)
    this.streams.clear()
    if (socket) {
      try {
        socket.close(1000, 'mirror closed')
      } catch {
        socket.terminate()
      }
    }
  }

  /** Invoke one unauthenticated-at-HTTP, cookie-authenticated unary Remote method. */
  async rpc<T>(
    method: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<T> {
    const cookie = this.cookie
    if (!cookie) throw new DshDisconnectedError()
    const rpcId = randomUUID()
    const timeout = AbortSignal.timeout(options.timeoutMs ?? this.requestTimeoutMs)
    const signals = options.signal ? [options.signal, timeout] : [timeout]
    let response: Response
    try {
      response = await fetch(apiUrl(this.target, method), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }),
        signal: AbortSignal.any(signals),
      })
    } catch (cause) {
      if (options.signal?.aborted) throw cause
      if (timeout.aborted) {
        throw new DshError(`DSH did not answer ${method} in time.`, 'DSH_DISCONNECTED')
      }
      throw new DshDisconnectedError(`Could not reach DSH for ${method}.`)
    }
    if (response.status === 401) {
      throw new DshDisconnectedError('DSH rejected the API credential. Reconnecting will request a fresh one.')
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new DshError(
        `DSH ${method} failed with HTTP ${response.status}${body ? `: ${body.trim().slice(0, 160)}` : ''}`,
        'DSH_HTTP',
      )
    }
    let envelope: WireEnvelope
    try {
      envelope = (await response.json()) as WireEnvelope
    } catch (cause) {
      throw new DshError(`DSH returned invalid JSON for ${method}.`, 'DSH_PROTOCOL', { cause })
    }
    if (envelope.type !== 'server-response' || envelope.rpcId !== rpcId || !envelope.result) {
      throw new DshError(`DSH returned an unexpected response envelope for ${method}.`, 'DSH_PROTOCOL')
    }
    if (envelope.result.ok === true) return envelope.result.value as T
    const error = envelope.result.error
    const code = typeof error?.code === 'string' ? error.code : 'gateway/internal'
    const message = typeof error?.message === 'string' ? error.message : `DSH ${method} failed.`
    throw new DshRemoteError(code, message, error?.details)
  }

  /** Open one Gateway Remote stream over the multiplexed WebSocket. */
  async *openStream<T>(
    endpoint: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<T, void, void> {
    const { signal } = options
    if (signal?.aborted) return
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN || !this.cookie) throw new DshDisconnectedError()
    const streamId = randomUUID()
    const queue = new StreamQueue()
    this.streams.set(streamId, queue)
    let terminated = false
    try {
      this.send(socket, { type: 'open', streamId, endpoint, payload: { args } })
      while (true) {
        let next: IteratorResult<unknown>
        try {
          next = await queue.next(signal)
        } catch (error) {
          if (signal?.aborted) return
          throw error
        }
        if (next.done) {
          terminated = true
          return
        }
        yield next.value as T
      }
    } finally {
      this.streams.delete(streamId)
      if (!terminated && !signal?.aborted && socket.readyState === WebSocket.OPEN) {
        try {
          this.send(socket, { type: 'cancel', streamId })
        } catch {
          // The transport is already gone; nothing left to cancel.
        }
      }
    }
  }
}
