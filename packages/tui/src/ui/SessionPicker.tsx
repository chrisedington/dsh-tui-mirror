import type { SessionListItem, SessionViewSnapshot } from '@dsh-mirror/core'
import { resultWindow } from '../commands.ts'
import { basename, displaySessionTitle, relativeTime, shortSessionId, truncate } from '../format.ts'
import { useTheme } from './context.tsx'

interface SessionPickerProps {
  sessions: readonly SessionListItem[]
  snapshot: SessionViewSnapshot | null
  activeSessionId: string | null
  query: string
  selectedIndex: number
  maxRows: number
  onQueryChange: (value: string) => void
}

function sessionDescription(session: SessionListItem, now = Date.now()): string {
  return [
    session.origin === 'subagent' ? 'subagent' : 'session',
    session.cwd ? truncate(basename(session.cwd), 28) : 'unknown workspace',
    session.running ? '● working' : '',
    relativeTime(session.updatedAt, now),
    shortSessionId(session.sessionId),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function SessionPicker({
  sessions,
  snapshot,
  activeSessionId,
  query,
  selectedIndex,
  maxRows,
  onQueryChange,
}: SessionPickerProps) {
  const c = useTheme()
  const { rows, start, selected } = resultWindow(sessions, selectedIndex, maxRows)
  return (
    <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={c.accent}>
          <strong>SWITCH DSH SESSION</strong>
        </text>
        <text fg={c.dim}>{sessions.length > 0 ? `${selected + 1}/${sessions.length}` : '0/0'} · esc close</text>
      </box>
      <box
        backgroundColor={c.panel}
        border={['bottom']}
        borderColor={c.borderFocus}
        paddingLeft={1}
        paddingRight={1}
        marginTop={1}
        flexShrink={0}
      >
        <input
          focused
          value={query}
          placeholder="Filter by title, path, or session id…"
          backgroundColor={c.panel}
          focusedBackgroundColor={c.panel}
          textColor={c.textStrong}
          focusedTextColor={c.textStrong}
          placeholderColor={c.dim}
          onInput={onQueryChange}
        />
      </box>
      <box flexDirection="column" flexGrow={1} marginTop={1} minHeight={0}>
        {rows.length === 0 ? (
          <box paddingTop={1}>
            <text fg={c.muted}>No sessions match “{query}”.</text>
          </box>
        ) : (
          rows.map((session, offset) => {
            const index = start + offset
            const active = index === selected
            const viewing = session.sessionId === activeSessionId
            const rawTitle = displaySessionTitle(session, viewing ? snapshot : null, 84)
            const title = `${session.origin === 'subagent' ? '↳ ' : ''}${rawTitle}`
            return (
              <box
                key={session.sessionId}
                flexDirection="column"
                backgroundColor={active ? c.selectedBg : c.bg}
                paddingLeft={1}
                paddingRight={1}
                height={2}
                flexShrink={0}
              >
                <box flexDirection="row" justifyContent="space-between">
                  <text fg={active ? c.selectedText : c.textStrong}>
                    <strong>{title}</strong>
                  </text>
                  {viewing ? <text fg={active ? c.muted : c.accent}>viewing</text> : null}
                </box>
                <text fg={active ? c.muted : c.dim}>{sessionDescription(session)}</text>
              </box>
            )
          })
        )}
      </box>
    </box>
  )
}
