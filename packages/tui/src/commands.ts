import type { SessionListItem, SessionViewSnapshot } from '@dsh-mirror/core'
import { displaySessionTitle } from './format.ts'

export interface PaletteCommand {
  id: string
  label: string
  description: string
  shortcut?: string
  keywords?: string
  enabled: boolean
  run: () => void | Promise<void>
}

function matches(needle: string, ...haystacks: Array<string | undefined>): boolean {
  const tokens = needle.toLowerCase().split(/\s+/).filter(Boolean)
  const corpus = haystacks.filter(Boolean).join(' ').toLowerCase()
  return tokens.every((token) => corpus.includes(token))
}

export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const trimmed = query.trim()
  if (!trimmed) return [...commands]
  return commands.filter((command) =>
    matches(trimmed, command.label, command.description, command.keywords, command.id),
  )
}

/** The sessions to browse. Subagents are left out unless asked for, except one that is open. */
export function browsableSessions(
  sessions: readonly SessionListItem[],
  showSubagents: boolean,
  activeSessionId: string | null,
): SessionListItem[] {
  return sessions.filter((item) => showSubagents || item.origin !== 'subagent' || item.sessionId === activeSessionId)
}

export function filterSessions(
  sessions: readonly SessionListItem[],
  query: string,
  activeSessionId: string | null,
  snapshot: SessionViewSnapshot | null,
): SessionListItem[] {
  const trimmed = query.trim()
  if (!trimmed) return [...sessions]
  return sessions.filter((item) => {
    const active = item.sessionId === activeSessionId
    return matches(
      trimmed,
      displaySessionTitle(item, active ? snapshot : null, 200),
      item.sessionId,
      item.cwd,
      item.origin,
      item.parentSessionId,
    )
  })
}

/** Keep the selected row in view inside a fixed-height result window. */
export function resultWindow<T>(
  items: readonly T[],
  selectedIndex: number,
  maxRows: number,
): { rows: T[]; start: number; selected: number } {
  if (items.length === 0) return { rows: [], start: 0, selected: 0 }
  const selected = Math.min(Math.max(selectedIndex, 0), items.length - 1)
  const limit = Math.max(1, maxRows)
  let start = Math.max(0, selected - Math.floor(limit / 2))
  start = Math.min(start, Math.max(0, items.length - limit))
  return { rows: items.slice(start, start + limit), start, selected }
}
