import type {
  AssistantStreamFrame,
  ContextPressureInfo,
  GoalInfo,
  JsonRecord,
  JsonValue,
  ModelInfo,
  PendingPrompt,
  ProjectionSnapshot,
  SessionAddress,
  SessionEventEntry,
  SessionFollowFrame,
  SessionFollowSnapshot,
  SessionState,
  SessionViewSnapshot,
  SessionWireEvent,
  StreamingAssistant,
  StreamingBlock,
  TimelineAssistantItem,
  TimelineItem,
  TimelineNoticeItem,
  TimelineToolItem,
  TimelineUserItem,
  TodoItem,
  TokenUsageInfo,
} from './types.ts'

// ---- Value helpers --------------------------------------------------------

export function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

export function asArray(value: unknown): JsonValue[] | undefined {
  return Array.isArray(value) ? (value as JsonValue[]) : undefined
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** Extract plain text from DSH content blocks. Non-text blocks become compact placeholders. */
export function contentToText(
  content: unknown,
  options: { separator?: string } = {},
): { text: string; attachments: number } {
  const blocks = Array.isArray(content) ? content : typeof content === 'string' ? [content] : []
  const parts: string[] = []
  let attachments = 0
  for (const block of blocks) {
    if (typeof block === 'string') {
      parts.push(block)
      continue
    }
    const record = asRecord(block)
    if (!record) continue
    const type = asString(record.type)
    if (type === 'text' || type === 'input_text' || type === 'output_text') {
      const text = asString(record.text)
      if (text !== undefined) parts.push(text)
    } else if (type === 'image' || type === 'image_url' || type === 'input_image') {
      attachments += 1
      parts.push('[image]')
    } else if (type === 'file') {
      attachments += 1
      const name = asString(record.name) ?? asString(record.filename)
      parts.push(name ? `[file: ${name}]` : '[file]')
    } else if (type === 'reasoning') {
      const text = asString(record.text)
      if (text !== undefined) parts.push(text)
    }
  }
  return { text: parts.join(options.separator ?? '\n\n'), attachments }
}

export function parseTodos(value: unknown): TodoItem[] {
  const list = asArray(value)
  if (!list) return []
  const todos: TodoItem[] = []
  for (const entry of list) {
    const record = asRecord(entry)
    if (!record) continue
    const content = asString(record.content)
    if (content === undefined) continue
    todos.push({ content, status: asString(record.status) ?? 'pending' })
  }
  return todos
}

export function parseGoal(value: unknown): GoalInfo | undefined {
  const outer = asRecord(value)
  if (!outer) return undefined
  const inner = asRecord(outer.goal) ?? outer
  const objective = asString(inner.objective)
  if (!objective) return undefined
  return {
    objective,
    phase: asString(inner.phase) ?? 'active',
    ...(asNumber(outer.roundsStarted) === undefined ? {} : { roundsStarted: asNumber(outer.roundsStarted) }),
    ...(asNumber(inner.maxGoalRounds) === undefined ? {} : { maxGoalRounds: asNumber(inner.maxGoalRounds) }),
  }
}

export interface ProjectionMetadata {
  title?: string
  todos?: TodoItem[]
  goal?: GoalInfo
  model?: ModelInfo
  tokenUsage?: TokenUsageInfo
  contextPressure?: ContextPressureInfo
}

/** Read the handful of projections the mirror displays. Unknown keys are ignored. */
export function readProjectionMetadata(values: JsonRecord | undefined): ProjectionMetadata {
  if (!values) return {}
  const result: ProjectionMetadata = {}
  const title = asString(values.title)
  if (title && title.trim()) result.title = title.trim()
  if (Array.isArray(values.todos)) result.todos = parseTodos(values.todos)
  const goal = parseGoal(values.goal)
  if (goal) result.goal = goal
  const selection = asRecord(values.modelSelection)
  const chosen = asRecord(selection?.lastUsed) ?? asRecord(selection?.next)
  if (chosen) {
    const provider = asString(chosen.provider)
    const model = asString(chosen.model)
    const reasoningEffort = asString(chosen.reasoningEffort)
    if (provider || model) {
      result.model = {
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      }
    }
  }
  const usage = asRecord(values.tokenUsage)
  if (usage) {
    const tokenUsage: TokenUsageInfo = {}
    for (const key of ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) {
      const n = asNumber(usage[key])
      if (n !== undefined) tokenUsage[key] = n
    }
    result.tokenUsage = tokenUsage
  }
  const pressure = asRecord(values.contextPressure)
  if (pressure) {
    const contextPressure: ContextPressureInfo = {}
    for (const key of ['pressureTokens', 'projectedTokens', 'contextWindow'] as const) {
      const n = asNumber(pressure[key])
      if (n !== undefined) contextPressure[key] = n
    }
    result.contextPressure = contextPressure
  }
  return result
}

/** A short, human-friendly summary of a tool's JSON arguments. */
export function summarizeToolArguments(name: string, raw: string, maxLength = 160): string {
  let parsed: JsonRecord | undefined
  try {
    parsed = asRecord(JSON.parse(raw))
  } catch {
    parsed = undefined
  }
  let summary = ''
  if (parsed) {
    const preferredKeys = [
      'description',
      'command',
      'path',
      'file_path',
      'query',
      'url',
      'code',
      'pattern',
      'objective',
    ]
    for (const key of preferredKeys) {
      const value = parsed[key]
      if (typeof value === 'string' && value.trim()) {
        summary = key === 'description' || name === 'run_code' ? value : value
        break
      }
    }
    if (!summary) {
      const keys = Object.keys(parsed)
      summary = keys.length > 0 ? keys.map((key) => `${key}=${formatInline(parsed[key])}`).join(' ') : raw
    }
  } else {
    summary = raw
  }
  summary = summary.replace(/\s+/g, ' ').trim()
  return summary.length > maxLength ? `${summary.slice(0, Math.max(0, maxLength - 1))}…` : summary
}

function formatInline(value: JsonValue | undefined): string {
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 59)}…` : value
  if (value === null || value === undefined) return ''
  const encoded = JSON.stringify(value)
  return encoded.length > 60 ? `${encoded.slice(0, 59)}…` : encoded
}

/** Convert a durable event timestamp (milliseconds) into a compact local time. */
export function formatClock(time: number): string {
  try {
    return new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function sessionAddressOf(summary: {
  sessionId: string
  parentSessionId?: string
  origin?: string
}): SessionAddress {
  if (summary.origin === 'subagent' && summary.parentSessionId) {
    return {
      kind: 'subagent',
      parentSessionId: summary.parentSessionId,
      childSessionId: summary.sessionId,
      mode: 'unknown',
    }
  }
  return { kind: 'session', sessionId: summary.sessionId }
}

export function isOrdinarySession(address: SessionAddress | null | undefined): boolean {
  return address?.kind === 'session'
}

// ---- Event accumulation ---------------------------------------------------

const HIDDEN_USER_SOURCES = new Set([
  'runtime-context',
  'skill-catalog',
  'time-context',
  'ptc-mode',
  'agent-instructions',
  'system-reminder',
  'environment',
])

const USER_SOURCES = new Set(['user', 'goal', 'agent-message'])

function turnEndNotice(data: JsonRecord): TimelineNoticeItem['tone'] | undefined {
  const reason = asRecord(data.reason)
  const kind = asString(reason?.kind) ?? 'completed'
  if (kind === 'completed' || kind === 'forked') return undefined
  if (kind === 'error') return 'error'
  return 'warning'
}

function noticeFromTurnEnd(event: SessionWireEvent, data: JsonRecord): TimelineNoticeItem | undefined {
  const reason = asRecord(data.reason)
  const kind = asString(reason?.kind) ?? 'completed'
  const tone = turnEndNotice(data)
  if (!tone) return undefined
  let title = 'Turn ended'
  let text: string | undefined
  if (kind === 'aborted') {
    title = 'Turn cancelled'
    const cause = asRecord(reason?.reason)
    const causeKind = asString(cause?.kind)
    if (causeKind && causeKind !== 'user') text = `Reason: ${causeKind.replace(/[-_]/g, ' ')}`
  } else if (kind === 'blocked') {
    title = 'Turn blocked'
  } else if (kind === 'max-tokens') {
    title = 'Output limit reached'
  } else if (kind === 'interrupted') {
    title = 'Turn interrupted'
  } else if (kind === 'error') {
    title = 'Turn failed'
    const failure = asRecord(reason?.error)
    text = asString(failure?.message) ?? asString(failure?.code) ?? asString(reason?.error)
  } else {
    title = `Turn ended (${kind.replace(/[-_]/g, ' ')})`
  }
  return {
    kind: 'notice',
    key: `turn-end:${event.seq}`,
    seq: event.seq,
    time: event.time,
    tone,
    title,
    ...(text ? { text } : {}),
  }
}

/** Internal accumulator that turns durable DSH events into timeline items. */
class Accumulator {
  readonly items: TimelineItem[] = []
  readonly seen = new Set<number>()
  readonly confirmedRequestIds = new Set<string>()
  readonly commandNames = new Map<string, string>()
  streaming: StreamingAssistant | null = null
  running = false
  title = ''
  todos: TodoItem[] = []
  goal: GoalInfo | undefined
  model: ModelInfo | undefined
  tokenUsage: TokenUsageInfo | undefined
  contextPressure: ContextPressureInfo | undefined

  applyProjections(meta: ProjectionMetadata): void {
    if (meta.title !== undefined) this.title = meta.title
    if (meta.todos !== undefined) this.todos = meta.todos
    if (meta.goal !== undefined) this.goal = meta.goal
    if (meta.model !== undefined) this.model = meta.model
    if (meta.tokenUsage !== undefined) this.tokenUsage = meta.tokenUsage
    if (meta.contextPressure !== undefined) this.contextPressure = meta.contextPressure
  }

  process(event: SessionWireEvent): void {
    if (this.seen.has(event.seq)) return
    this.seen.add(event.seq)
    const data = asRecord(event.data) ?? {}
    switch (event.type) {
      case 'turn/start':
        this.running = true
        break
      case 'turn/end': {
        this.running = false
        const notice = noticeFromTurnEnd(event, data)
        if (notice) this.items.push(notice)
        break
      }
      case 'user/message':
        this.pushUserMessage(event, data)
        break
      case 'assistant/message':
        this.pushAssistantMessage(event, data)
        break
      case 'tool/call':
        this.pushToolCall(event, data)
        break
      case 'tool/result':
        this.pushToolResult(event, data)
        break
      case 'session/title': {
        const title = asString(data.title)?.trim()
        if (title) this.title = title
        break
      }
      case 'todo/write':
        this.todos = parseTodos(data.todos)
        break
      case 'goal/change': {
        const goal = parseGoal(data)
        if (goal) this.goal = goal
        break
      }
      case 'command/run': {
        const commandId = asString(data.commandId)
        const name = asString(data.name)
        if (commandId && name) this.commandNames.set(commandId, name)
        break
      }
      case 'command/done': {
        const commandId = asString(data.commandId)
        const name = commandId ? this.commandNames.get(commandId) : undefined
        const text = asString(data.text)?.trim()
        if (text) {
          this.items.push({
            kind: 'notice',
            key: `command:${commandId ?? event.seq}`,
            seq: event.seq,
            time: event.time,
            tone: asString(data.kind) === 'success' ? 'info' : 'warning',
            title: name ? `/${name}` : 'Command',
            text,
            sourceKind: 'command',
          })
        }
        break
      }
      default:
        break
    }
  }

  private pushUserMessage(event: SessionWireEvent, data: JsonRecord): void {
    const source = asRecord(data.source) ?? {}
    const sourceKind = asString(source.kind) ?? 'unknown'
    const rpcId = asString(source.rpcId)
    if (rpcId) this.confirmedRequestIds.add(rpcId)
    if (HIDDEN_USER_SOURCES.has(sourceKind)) return
    const { text, attachments } = contentToText(data.content)
    if (!text.trim() && attachments === 0) return
    const time = event.time
    if (USER_SOURCES.has(sourceKind)) {
      this.items.push({
        kind: 'user',
        key: `user:${asString(data.id) ?? event.seq}`,
        seq: event.seq,
        time,
        text,
        sourceKind,
        ...(rpcId ? { requestId: rpcId } : {}),
        ...(attachments > 0 ? { attachments } : {}),
      })
      return
    }
    const friendly = sourceKind.replace(/[-_]/g, ' ').replace(/^./, (char) => char.toUpperCase())
    this.items.push({
      kind: 'notice',
      key: `notice:${event.seq}`,
      seq: event.seq,
      time,
      tone: 'info',
      title: friendly,
      text,
      sourceKind,
    })
  }

  private pushAssistantMessage(event: SessionWireEvent, data: JsonRecord): void {
    this.streaming = null
    const message = asRecord(data.message) ?? {}
    const blocks = asArray(message.content) ?? []
    const reasoningParts: string[] = []
    const textParts: string[] = []
    for (const block of blocks) {
      const record = asRecord(block)
      if (!record) continue
      if (record.type === 'reasoning') {
        const text = asString(record.text)
        if (text) reasoningParts.push(text)
      } else if (record.type === 'text') {
        const text = asString(record.text)
        if (text) textParts.push(text)
      }
    }
    const text = textParts.join('\n\n')
    const reasoning = reasoningParts.join('\n\n')
    const source = asRecord(message.source)
    const provider = asString(source?.provider)
    const model = asString(source?.model)
    if (provider || model) {
      this.model = {
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(this.model?.reasoningEffort ? { reasoningEffort: this.model.reasoningEffort } : {}),
      }
    }
    if (!text && !reasoning) return
    const item: TimelineAssistantItem = {
      kind: 'assistant',
      key: `assistant:${event.seq}`,
      seq: event.seq,
      time: event.time,
      text,
      reasoning,
      turn: asNumber(data.turn) ?? 0,
      step: asNumber(data.step) ?? 0,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
    }
    this.items.push(item)
  }

  private pushToolCall(event: SessionWireEvent, data: JsonRecord): void {
    const callId = asString(data.callId) ?? `call:${event.seq}`
    if (this.items.some((item) => item.kind === 'tool' && item.callId === callId)) return
    const name = asString(data.name) ?? 'tool'
    const rawArgs = typeof data.arguments === 'string' ? data.arguments : JSON.stringify(data.arguments ?? {}, null, 2)
    this.items.push({
      kind: 'tool',
      key: `tool:${callId}`,
      seq: event.seq,
      time: event.time,
      callId,
      name,
      argumentsText: rawArgs,
      status: 'running',
      ...(asNumber(data.turn) === undefined ? {} : { turn: asNumber(data.turn) }),
      ...(asNumber(data.step) === undefined ? {} : { step: asNumber(data.step) }),
    })
  }

  private pushToolResult(event: SessionWireEvent, data: JsonRecord): void {
    const message = asRecord(data.message) ?? {}
    const callId = asString(message.toolCallId) ?? asString(data.callId) ?? `result:${event.seq}`
    const { text } = contentToText(message.content)
    const isError = asBoolean(message.isError) === true || data.error !== undefined
    let resultText = text
    if (!resultText && data.error !== undefined) {
      resultText = typeof data.error === 'string' ? data.error : JSON.stringify(data.error, null, 2)
    }
    const existing = this.items.find((item): item is TimelineToolItem => item.kind === 'tool' && item.callId === callId)
    if (existing) {
      const index = this.items.indexOf(existing)
      if (index >= 0) {
        this.items[index] = {
          ...existing,
          status: isError ? 'error' : 'success',
          resultText,
          endedAt: event.time,
        }
      }
      return
    }
    this.items.push({
      kind: 'tool',
      key: `tool:${callId}`,
      seq: event.seq,
      time: event.time,
      callId,
      name: asString(message.toolName) ?? asString(data.name) ?? 'tool',
      argumentsText: '',
      status: isError ? 'error' : 'success',
      resultText,
      endedAt: event.time,
    })
  }

  applyStreamFrame(frame: AssistantStreamFrame): void {
    if (frame.type === 'start') {
      this.streaming = { attemptId: frame.attemptId, revision: frame.revision, blocks: [] }
      return
    }
    if (frame.type === 'end') {
      if (this.streaming?.attemptId === frame.attemptId) this.streaming = null
      return
    }
    if (!this.streaming || this.streaming.attemptId !== frame.attemptId) {
      this.streaming = { attemptId: frame.attemptId, revision: frame.revision, blocks: [] }
    } else {
      this.streaming = { ...this.streaming, revision: frame.revision, blocks: this.streaming.blocks }
    }
    const chunk = asRecord(frame.chunk)
    if (!chunk) return
    const blocks = this.streaming.blocks
    const ensure = (type: string, index: number): StreamingBlock => {
      let block = blocks.find((candidate) => candidate.index === index)
      if (!block) {
        block = { index, type, text: '' }
        blocks.push(block)
      }
      return block
    }
    const type = asString(chunk.type)
    const index = asNumber(chunk.index) ?? 0
    if (type === 'block-start') {
      const blockType = asString(chunk.blockType) ?? 'text'
      const existing = blocks.find((candidate) => candidate.index === index)
      if (existing) {
        existing.type = blockType
      } else {
        blocks.push({ index, type: blockType, text: '' })
      }
    } else if (type === 'text-delta' || type === 'reasoning-delta') {
      const blockType = type === 'text-delta' ? 'text' : 'reasoning'
      const block = ensure(blockType, index)
      block.type = blockType
      block.text += asString(chunk.text) ?? ''
    } else if (type === 'tool-call-delta') {
      const block = ensure('tool-call', index)
      const name = asString(chunk.name)
      if (name) block.name = name
      block.text += asString(chunk.argumentsDelta) ?? ''
    } else if (type === 'block-end') {
      const completed = asRecord(chunk.block)
      if (completed) {
        const blockType = asString(completed.type) ?? 'text'
        if (blockType === 'text' || blockType === 'reasoning' || blockType === 'tool-call') {
          const block = ensure(blockType, index)
          block.type = blockType
          if (blockType === 'tool-call') {
            block.name = asString(completed.name) ?? block.name
            block.text = block.text || JSON.stringify(completed.arguments ?? {})
          } else {
            block.text = asString(completed.text) ?? block.text
          }
        }
      }
    }
  }
}

// ---- Public session model -------------------------------------------------

export interface SessionInit {
  sessionId?: string
  address?: SessionAddress
  title?: string
  cwd?: string
  running?: boolean
  projectionValues?: JsonRecord
}

/**
 * Reactive, framework-agnostic view of one DSH session. Feed it DSH frames or
 * records and read immutable snapshots. The model never talks to a model or
 * mutates DSH; it is a pure projection used by any frontend.
 */
export class SessionModel {
  private acc = new Accumulator()
  private sessionId: string | null = null
  private address: SessionAddress | null = null
  private cwd: string | undefined
  private agentPreset: string | undefined
  private hasMore = false
  private firstSeq: number | null = null
  private loaded = false
  private pending: PendingPrompt[] = []
  private revision = 0
  private readonly listeners = new Set<() => void>()
  private snapshot: SessionViewSnapshot

  constructor(init: SessionInit = {}) {
    this.sessionId = init.sessionId ?? null
    this.address = init.address ?? null
    this.cwd = init.cwd
    if (init.title) this.acc.title = init.title
    if (init.running) this.acc.running = true
    if (init.projectionValues) this.acc.applyProjections(readProjectionMetadata(init.projectionValues))
    this.snapshot = this.buildSnapshot()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot(): SessionViewSnapshot {
    return this.snapshot
  }

  private emit(): void {
    this.revision += 1
    this.snapshot = this.buildSnapshot()
    const current = Array.from(this.listeners)
    for (const listener of current) listener()
  }

  private pendingAsItems(): TimelineUserItem[] {
    return this.pending.map((prompt) => ({
      kind: 'user',
      key: `pending:${prompt.requestId}`,
      seq: null,
      time: prompt.time,
      text: prompt.text,
      sourceKind: 'user',
      requestId: prompt.requestId,
      pending: true,
      accepted: prompt.accepted,
    }))
  }

  private buildSnapshot(): SessionViewSnapshot {
    const items = this.acc.items.concat(this.pendingAsItems())
    let lastSeq = 0
    for (const seq of this.acc.seen) if (seq > lastSeq) lastSeq = seq
    return {
      sessionId: this.sessionId,
      address: this.address,
      title: this.acc.title,
      ...(this.cwd ? { cwd: this.cwd } : {}),
      ...(this.agentPreset ? { agentPreset: this.agentPreset } : {}),
      items,
      streaming: this.acc.streaming,
      running: this.acc.running,
      hasMore: this.hasMore,
      firstSeq: this.firstSeq,
      lastSeq,
      loaded: this.loaded,
      todos: this.acc.todos,
      ...(this.acc.goal ? { goal: this.acc.goal } : {}),
      ...(this.acc.model ? { model: this.acc.model } : {}),
      ...(this.acc.tokenUsage ? { tokenUsage: this.acc.tokenUsage } : {}),
      ...(this.acc.contextPressure ? { contextPressure: this.acc.contextPressure } : {}),
      pendingPrompts: this.pending,
      revision: this.revision,
    }
  }

  /** Replace the view with a fresh follow snapshot (also used on reconnect). */
  loadSnapshot(frame: SessionFollowSnapshot): void {
    const previousTitle = this.acc.title
    const next = new Accumulator()
    if (this.address?.kind === 'session' && this.address.sessionId !== frame.header.id) {
      // The caller is expected to create a model per session; keep identity honest if they don't.
      this.sessionId = frame.header.id
      this.address = { kind: 'session', sessionId: frame.header.id }
    }
    this.cwd = frame.header.cwd ?? this.cwd
    this.agentPreset = frame.header.agentPreset
    const meta = readProjectionMetadata(frame.projections?.values)
    if (meta.title === undefined && previousTitle) next.title = previousTitle
    next.applyProjections(meta)
    for (const record of frame.records) next.process(record.event)
    this.acc = next
    this.pending = this.pending.filter((prompt) => !next.confirmedRequestIds.has(prompt.requestId))
    this.hasMore = frame.hasMore
    this.firstSeq = frame.records[0]?.event.seq ?? null
    this.loaded = true
    this.emit()
  }

  /** Apply one follow frame. Unknown frame kinds are ignored. */
  applyFrame(frame: SessionFollowFrame): void {
    if (frame.type === 'snapshot') {
      this.loadSnapshot(frame)
    } else if (frame.type === 'event') {
      this.applyRecord(frame)
    } else if (frame.type === 'assistant-stream') {
      this.applyAssistantFrame(frame.frame)
    }
  }

  applyRecord(entry: SessionEventEntry): void {
    const event = entry.event
    if (this.acc.seen.has(event.seq)) return
    const rpcId = asString(asRecord(asRecord(event.data)?.source)?.rpcId)
    this.acc.process(event)
    if (this.firstSeq === null) this.firstSeq = event.seq
    if (rpcId) this.pending = this.pending.filter((prompt) => prompt.requestId !== rpcId)
    this.emit()
  }

  applyAssistantFrame(frame: AssistantStreamFrame): void {
    this.acc.applyStreamFrame(frame)
    this.emit()
  }

  /** Add older history before the current window. Returns how many displayed items were added. */
  prependRecords(records: SessionEventEntry[], hasMore: boolean): number {
    const older = new Accumulator()
    for (const record of records) older.process(record.event)
    const newItems = older.items.filter((item) => item.seq === null || !this.acc.seen.has(item.seq))
    for (const seq of older.seen) this.acc.seen.add(seq)
    if (records[0]) this.firstSeq = Math.min(this.firstSeq ?? records[0].event.seq, records[0].event.seq)
    this.acc.items.unshift(...newItems)
    this.hasMore = hasMore
    this.emit()
    return newItems.length
  }

  /** Update displayed metadata from a sequenced projection baseline. */
  applyProjectionValues(values: JsonRecord, options: { preserveTitle?: boolean } = {}): void {
    const meta = readProjectionMetadata(values)
    if (options.preserveTitle) delete meta.title
    this.acc.applyProjections(meta)
    this.emit()
  }

  /** Passive Host state, used to seed `running` when no turn event is in the window. */
  applyPassiveState(state: SessionState): void {
    this.acc.running = state.running
    this.emit()
  }

  setRunning(running: boolean): void {
    if (this.acc.running === running) return
    this.acc.running = running
    this.emit()
  }

  setTitle(title: string): void {
    if (!title || this.acc.title === title) return
    this.acc.title = title
    this.emit()
  }

  /** Show a local optimistic prompt until its durable user/message confirms it. */
  addPendingPrompt(text: string, requestId: string, time = Date.now()): void {
    if (this.pending.some((prompt) => prompt.requestId === requestId)) return
    this.pending = [...this.pending, { requestId, text, time, accepted: false }]
    this.emit()
  }

  markPromptAccepted(requestId: string): void {
    let changed = false
    this.pending = this.pending.map((prompt) => {
      if (prompt.requestId !== requestId || prompt.accepted) return prompt
      changed = true
      return { ...prompt, accepted: true }
    })
    if (changed) this.emit()
  }

  removePendingPrompt(requestId: string): void {
    const next = this.pending.filter((prompt) => prompt.requestId !== requestId)
    if (next.length === this.pending.length) return
    this.pending = next
    this.emit()
  }
}

/** Convenience helper for feeding a raw follow stream directly into a SessionModel. */
export async function consumeFollowStream(
  model: SessionModel,
  frames: AsyncIterable<SessionFollowFrame>,
): Promise<void> {
  for await (const frame of frames) model.applyFrame(frame)
}

export type { ProjectionSnapshot }
