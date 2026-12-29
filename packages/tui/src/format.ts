import { homedir } from 'node:os'
import type {
  ContextPressureInfo,
  ModelInfo,
  SessionListItem,
  SessionViewSnapshot,
  TimelineItem,
  TokenUsageInfo,
} from '@dsh-mirror/core'

export function shortSessionId(id: string): string {
  return id.replace(/^session-/, '').slice(0, 8)
}

export function basename(path: string | undefined): string {
  if (!path) return ''
  const trimmed = path.replace(/[\\/]+$/, '')
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

export function shortenHome(path: string | undefined): string {
  if (!path) return ''
  const home = homedir()
  return path === home ? '~' : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** Whitespace, plus C0, DEL and C1 controls: text from a session must not reach the terminal as an escape sequence. */
const SPACE_OR_CONTROL = /[\s\p{Cc}]+/gu

/** One safe line of at most `width` characters. */
export function truncate(text: string, width: number): string {
  if (width <= 0) return ''
  const single = text.replace(SPACE_OR_CONTROL, ' ').trim()
  if (single.length <= width) return single
  return `${single.slice(0, Math.max(0, width - 1))}…`
}

export function displaySessionTitle(
  session: Pick<SessionListItem, 'title' | 'sessionId' | 'origin'> | undefined,
  snapshot?: SessionViewSnapshot | null,
  width = 44,
): string {
  const liveTitle = snapshot?.title?.trim()
  if (liveTitle) return truncate(liveTitle, width)
  const listTitle = session?.title?.trim()
  if (listTitle) return truncate(listTitle, width)
  const firstUser = snapshot?.items.find(
    (item): item is Extract<TimelineItem, { kind: 'user' }> => item.kind === 'user' && item.sourceKind === 'user',
  )
  if (firstUser?.text.trim()) return truncate(firstUser.text, width)
  if (session?.origin === 'subagent') return `Subagent ${shortSessionId(session.sessionId)}`
  return `Session ${shortSessionId(session?.sessionId ?? snapshot?.sessionId ?? '')}`
}

export function sidebarDescription(
  session: SessionListItem,
  active: boolean,
  snapshot: SessionViewSnapshot | null,
  now = Date.now(),
): string {
  const parts: string[] = []
  const running = active && snapshot ? snapshot.running : session.running
  if (running) parts.push('● working')
  if (session.origin === 'subagent') parts.push('subagent')
  if (session.cwd) parts.push(basename(session.cwd))
  parts.push(relativeTime(session.updatedAt, now))
  return parts.join(' · ')
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 45) return 'now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  const weeks = Math.round(days / 7)
  if (weeks < 6) return `${weeks}w`
  return new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function formatTokens(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}

export function formatContext(pressure: ContextPressureInfo | undefined): string {
  if (!pressure) return ''
  const used = pressure.projectedTokens ?? pressure.pressureTokens
  const total = pressure.contextWindow
  if (used === undefined) return ''
  if (!total) return formatTokens(used)
  const percent = Math.min(999, Math.round((used / total) * 100))
  return `${formatTokens(used)}/${formatTokens(total)} (${percent}%)`
}

export function formatUsage(usage: TokenUsageInfo | undefined): string {
  if (!usage) return ''
  const pieces: string[] = []
  if (usage.outputTokens !== undefined) pieces.push(`${formatTokens(usage.outputTokens)} out`)
  if (usage.cacheReadTokens) pieces.push(`${formatTokens(usage.cacheReadTokens)} cached`)
  return pieces.join(' · ')
}

export function modelLabel(model: ModelInfo | undefined): string {
  if (!model) return ''
  const name = model.model ?? model.provider ?? ''
  const effort = model.reasoningEffort
  return effort && name ? `${name}:${effort}` : name || effort || ''
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return `${minutes}m ${seconds}s`
}

export function sourceLabel(sourceKind: string): string {
  if (sourceKind === 'user') return 'YOU'
  if (sourceKind === 'goal') return 'GOAL'
  if (sourceKind === 'agent-message') return 'AGENT'
  return sourceKind.replace(/[-_]/g, ' ').toUpperCase()
}

/** First lines of text with a compact ellipsis marker when truncated. */
export function clipLines(text: string, maxLines: number, maxChars = 4000): string {
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  let clipped = lines.slice(0, maxLines).join('\n')
  let truncated = lines.length > maxLines
  if (clipped.length > maxChars) {
    clipped = clipped.slice(0, maxChars)
    truncated = true
  }
  return truncated ? `${clipped}\n…` : clipped
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}
