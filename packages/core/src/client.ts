import { randomUUID } from 'node:crypto'
import { DshError } from './errors.ts'
import { parseDshTarget, type DshTarget } from './launch-url.ts'
import { asNumber, asRecord, readProjectionMetadata } from './transcript.ts'
import { DshTransport, type DshTransportOptions } from './transport.ts'
import type {
  FollowOptions,
  JsonRecord,
  ProjectionSnapshot,
  PromptMode,
  PromptReceipt,
  SessionAddress,
  SessionEventsPage,
  SessionFollowFrame,
  SessionListItem,
  SessionState,
  SessionSummary,
} from './types.ts'

export interface DshClientOptions {
  connectTimeoutMs?: number
  requestTimeoutMs?: number
}

export interface ListSessionsOptions {
  /** Fetch per-session projections for titles and metadata. Defaults to true. */
  enrich?: boolean
  concurrency?: number
}

export interface PromptOptions {
  mode?: PromptMode
  requestId?: string
  /** IANA time zone sent to DSH with the prompt. */
  timeZone?: string | null
  signal?: AbortSignal
}

function detectTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

function itemTitle(summary: SessionSummary): string | undefined {
  const hints = summary.projections as { values?: JsonRecord } | undefined
  return hints?.values ? readProjectionMetadata(hints.values).title : undefined
}

/**
 * High-level, pure-proxy DSH client. It authenticates with a launch token,
 * passively follows sessions, and forwards prompts/cancellations. It never
 * creates an agent loop of its own.
 */
export class DshClient {
  readonly target: DshTarget
  readonly transport: DshTransport

  constructor(target: DshTarget | string, options: DshClientOptions = {}) {
    this.target = typeof target === 'string' ? parseDshTarget(target) : target
    const transportOptions: DshTransportOptions = { target: this.target }
    if (options.connectTimeoutMs !== undefined) transportOptions.connectTimeoutMs = options.connectTimeoutMs
    if (options.requestTimeoutMs !== undefined) transportOptions.requestTimeoutMs = options.requestTimeoutMs
    this.transport = new DshTransport(transportOptions)
  }

  get connected(): boolean {
    return this.transport.connected
  }

  connect(): Promise<void> {
    return this.transport.connect()
  }

  /** Close the old API peer and authenticate a fresh one. Use after any transport loss. */
  async reconnect(): Promise<void> {
    this.transport.close()
    await this.transport.connect()
  }

  close(): void {
    this.transport.close()
  }

  onDisconnect(handler: Parameters<DshTransport['onDisconnect']>[0]): void {
    this.transport.onDisconnect(handler)
  }

  /** Non-activating Session list, optionally enriched with title/projection metadata. */
  async listSessions(options: ListSessionsOptions = {}): Promise<SessionListItem[]> {
    const value = await this.transport.rpc<{ items?: SessionSummary[] }>('session/list', { _request: {} })
    if (!Array.isArray(value?.items)) {
      throw new DshError('DSH returned an invalid session list.', 'DSH_PROTOCOL')
    }
    const items: SessionListItem[] = value.items.map((summary) => {
      const title = itemTitle(summary)
      return title ? { ...summary, title } : { ...summary }
    })
    if (options.enrich === false || items.length === 0) return items

    let cursor = 0
    const workerCount = Math.max(1, Math.min(options.concurrency ?? 6, items.length))
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const index = cursor++
        const item = items[index]
        if (!item) continue
        try {
          const projections = await this.getProjections(item.sessionId)
          if (!projections) continue
          const meta = readProjectionMetadata(projections.values)
          items[index] = {
            ...item,
            ...(meta.title ? { title: meta.title } : {}),
            projectionValues: projections.values,
          }
        } catch {
          // A cold, deleting, or unreadable session must not hide the rest of the list.
        }
      }
    })
    await Promise.all(workers)
    return items
  }

  /** Read rich, non-activating projections for one session. */
  async getProjections(sessionId: string): Promise<ProjectionSnapshot | null> {
    const value = await this.transport.rpc<unknown>('session/projections', { request: { sessionId } })
    if (value === null || value === undefined) return null
    const record = asRecord(value)
    if (!record) throw new DshError('DSH returned invalid session projections.', 'DSH_PROTOCOL')
    const values = asRecord(record.values) ?? {}
    return {
      asOfSeq: asNumber(record.asOfSeq) ?? 0,
      values,
    }
  }

  /** Passive runtime state for one session (running, queue, pending UI input). */
  async getState(sessionId: string, signal?: AbortSignal): Promise<SessionState> {
    const value = await this.transport.rpc<SessionState>('session/state', { request: { sessionId } }, { signal })
    if (!value || typeof value !== 'object' || typeof value.running !== 'boolean') {
      throw new DshError('DSH returned an invalid session state.', 'DSH_PROTOCOL')
    }
    return value
  }

  /**
   * Passively follow a session from a snapshot. Deliberately omits `activate`,
   * so attaching a mirror does not resume or take ownership of a cold session.
   * Submitting a prompt through `prompt()` uses DSH's own normal activation path.
   */
  follow(
    address: SessionAddress,
    options: FollowOptions = {},
    signal?: AbortSignal,
  ): AsyncGenerator<SessionFollowFrame> {
    const maxMessages = Math.max(1, options.maxMessages ?? 120)
    const request: Record<string, unknown> = {
      address,
      assistantStream: options.assistantStream ?? true,
      maxMessages,
      turnWindow: {
        minMessages: Math.min(maxMessages, Math.max(1, options.minMessages ?? 40)),
        minTurns: Math.max(1, options.minTurns ?? 2),
      },
    }
    return this.transport.openStream<SessionFollowFrame>('session/follow', { request }, { signal })
  }

  /** Load one older, turn-aligned history page without activating the session. */
  async loadOlder(
    address: SessionAddress,
    beforeSeq: number,
    options: { maxMessages?: number; signal?: AbortSignal } = {},
  ): Promise<SessionEventsPage> {
    const maxMessages = Math.max(1, options.maxMessages ?? 60)
    const value = await this.transport.rpc<SessionEventsPage>(
      'session/events',
      {
        request: {
          address,
          beforeSeq,
          maxMessages,
          turnWindow: { minMessages: Math.min(maxMessages, 20), minTurns: 1 },
        },
      },
      { signal: options.signal },
    )
    if (!value || !Array.isArray(value.records)) {
      throw new DshError('DSH returned an invalid history page.', 'DSH_PROTOCOL')
    }
    return value
  }

  /**
   * Forward a prompt to a DSH session. The caller's text becomes a normal user
   * message; DSH admits, queues, runs, and persists it exactly as it would for
   * a prompt typed in the Web UI.
   */
  async prompt(sessionId: string, text: string, options: PromptOptions = {}): Promise<PromptReceipt> {
    if (!text.trim()) throw new DshError('Cannot send an empty prompt.', 'DSH_CONFIG')
    const requestId = options.requestId ?? randomUUID()
    const mode = options.mode ?? 'queue'
    const timeZone = options.timeZone === null ? undefined : (options.timeZone ?? detectTimeZone())
    const request: Record<string, unknown> = {
      requestId,
      sessionId,
      mode,
      content: [{ type: 'text', text }],
    }
    if (timeZone) request.clientTimeZone = timeZone
    const value = await this.transport.rpc<{ accepted?: boolean }>(
      'session/prompt',
      { request },
      { signal: options.signal },
    )
    if (value?.accepted !== true) {
      throw new DshError('DSH did not accept the prompt.', 'DSH_PROTOCOL')
    }
    return { accepted: true, requestId }
  }

  /** Ask DSH to cancel the active turn without dropping queued input. */
  async cancel(sessionId: string): Promise<void> {
    const value = await this.transport.rpc<{ accepted?: boolean }>('session/cancel', { request: { sessionId } })
    if (value?.accepted !== true) throw new DshError('DSH did not accept the cancellation.', 'DSH_PROTOCOL')
  }
}

/** Convenience factory used by frontends and tests. */
export function createDshClient(url: string, options: DshClientOptions & { token?: string } = {}): DshClient {
  const target = parseDshTarget(url, options.token ? { token: options.token } : {})
  return new DshClient(target, options)
}
