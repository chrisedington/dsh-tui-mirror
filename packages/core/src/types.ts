/** Public data types shared by the DSH transport, session model, and terminal UI. */

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type JsonRecord = Record<string, JsonValue>

export type SessionAddress =
  | { kind: 'session'; sessionId: string }
  | {
      kind: 'subagent'
      parentSessionId: string
      childSessionId: string
      mode: 'one-shot' | 'continuable' | 'unknown'
    }

export interface SessionSummary {
  sessionId: string
  updatedAt: number
  running: boolean
  agentAvailable: boolean
  blank: boolean
  formatStatus?: 'current' | 'migration-required'
  parentSessionId?: string
  origin?: string
  cwd?: string
  projections?: { kind?: 'cached' | 'sequenced'; asOfSeq?: number; values?: JsonRecord }
}

export interface SessionListItem extends SessionSummary {
  /** Human title when DSH has one (from the session projection). */
  title?: string
  /** Sequenced projection values, when available. */
  projectionValues?: JsonRecord
}

export interface SessionWireHeader {
  version: number
  id: string
  createdAt: number
  cwd?: string
  parentSession?: string
  isSeeded?: boolean
  origin?: string
  delegationDepth?: number
  agentPreset?: string
}

export interface SessionWireEvent {
  type: string
  seq: number
  time: number
  data: JsonValue
  ignorable?: true
  sourceEventSeqs?: JsonValue
  surfaceOp?: JsonValue
}

export interface SessionEventEntry {
  type: 'event'
  event: SessionWireEvent
}

export interface ProjectionSnapshot {
  asOfSeq: number
  values: JsonRecord
}

export type AssistantStreamFrame =
  | {
      type: 'start'
      attemptId: string
      revision: number
      turn: number
      step: number
      startedAfterSeq?: number
    }
  | {
      type: 'chunk'
      attemptId: string
      revision: number
      index: number
      time: number
      chunk: JsonValue
    }
  | {
      type: 'end'
      attemptId: string
      revision: number
      index: number
      outcome: { kind: 'committed'; eventType: string; seq: number } | { kind: 'abandoned' }
    }

export interface SessionFollowSnapshot {
  type: 'snapshot'
  header: SessionWireHeader
  cursor: number
  records: SessionEventEntry[]
  hasMore: boolean
  projections?: ProjectionSnapshot
  assistantStream?: { revision: number }
}

export type SessionFollowFrame =
  SessionFollowSnapshot | SessionEventEntry | { type: 'assistant-stream'; frame: AssistantStreamFrame }

export interface SessionQueuedItem {
  id: string
  placement: 'queued' | 'steering' | 'context'
  rpcId?: string
  content: JsonValue[]
}

export interface SessionState {
  cursor: number
  active: boolean
  running: boolean
  queue: SessionQueuedItem[] | null
  pendingInput: string[]
}

export interface SessionEventsPage {
  cursor: number
  records: SessionEventEntry[]
  hasMore: boolean
}

export type PromptMode = 'queue' | 'steer'

export interface PromptReceipt {
  accepted: true
  requestId: string
}

export interface FollowOptions {
  maxMessages?: number
  minMessages?: number
  minTurns?: number
  assistantStream?: boolean
}

// ---- View model -----------------------------------------------------------

export interface TodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed' | string
}

export interface GoalInfo {
  objective: string
  phase: string
  roundsStarted?: number
  maxGoalRounds?: number
}

export interface ModelInfo {
  provider?: string
  model?: string
  reasoningEffort?: string
}

export interface TokenUsageInfo {
  uncachedInputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface ContextPressureInfo {
  pressureTokens?: number
  projectedTokens?: number
  contextWindow?: number
}

export interface StreamingBlock {
  index: number
  type: 'reasoning' | 'text' | 'tool-call' | string
  text: string
  name?: string
}

export interface StreamingAssistant {
  attemptId: string
  revision: number
  blocks: StreamingBlock[]
}

export interface TimelineUserItem {
  kind: 'user'
  key: string
  seq: number | null
  time: number
  text: string
  sourceKind: string
  requestId?: string
  pending?: boolean
  accepted?: boolean
  attachments?: number
}

export interface TimelineAssistantItem {
  kind: 'assistant'
  key: string
  seq: number
  time: number
  text: string
  reasoning: string
  turn: number
  step: number
  provider?: string
  model?: string
}

export interface TimelineToolItem {
  kind: 'tool'
  key: string
  seq: number
  time: number
  callId: string
  name: string
  argumentsText: string
  status: 'running' | 'success' | 'error' | 'cancelled'
  resultText?: string
  endedAt?: number
  turn?: number
  step?: number
}

export interface TimelineNoticeItem {
  kind: 'notice'
  key: string
  seq: number | null
  time: number
  tone: 'info' | 'warning' | 'error' | 'success'
  title: string
  text?: string
  sourceKind?: string
}

export type TimelineItem = TimelineUserItem | TimelineAssistantItem | TimelineToolItem | TimelineNoticeItem

export interface PendingPrompt {
  requestId: string
  text: string
  time: number
  accepted: boolean
}

export interface SessionViewSnapshot {
  sessionId: string | null
  address: SessionAddress | null
  title: string
  cwd?: string
  agentPreset?: string
  items: readonly TimelineItem[]
  streaming: StreamingAssistant | null
  running: boolean
  hasMore: boolean
  firstSeq: number | null
  lastSeq: number
  loaded: boolean
  todos: readonly TodoItem[]
  goal?: GoalInfo
  model?: ModelInfo
  tokenUsage?: TokenUsageInfo
  contextPressure?: ContextPressureInfo
  pendingPrompts: readonly PendingPrompt[]
  revision: number
}
