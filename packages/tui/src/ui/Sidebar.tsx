import { browsableSessions } from '../commands.ts'
import type { MirrorUiState } from '../controller.ts'
import { basename, displaySessionTitle, formatContext, shortenHome, truncate } from '../format.ts'
import { useTheme } from './context.tsx'

interface SidebarProps {
  state: MirrorUiState
  width: number
  focused: boolean
  onSelect: (sessionId: string) => void
}

/** Sidebar with a keyboard-driven session list and a context card. Narrow terminals use SessionPicker instead. */
export function Sidebar({ state, width, focused, onSelect }: SidebarProps) {
  const c = useTheme()
  const visible = browsableSessions(state.sessions, state.showSubagents, state.activeSessionId)
  const options = visible.map((item) => {
    const active = item.sessionId === state.activeSessionId
    const rawTitle = displaySessionTitle(item, active ? state.snapshot : null, 80)
    const prefix = item.origin === 'subagent' ? '↳ ' : ''
    const running = active && state.snapshot ? state.snapshot.running : item.running
    const name = `${running ? '● ' : ''}${prefix}${rawTitle}`
    return {
      name: truncate(name, Math.max(12, width - 5)),
      description: truncate(
        [
          item.cwd ? basename(item.cwd) : '',
          item.origin === 'subagent' ? 'subagent' : '',
          item.sessionId === state.activeSessionId ? 'viewing' : '',
        ]
          .filter(Boolean)
          .join(' · '),
        Math.max(12, width - 5),
      ),
      value: item.sessionId,
    }
  })
  const selectedIndex = Math.max(
    0,
    visible.findIndex((item) => item.sessionId === state.activeSessionId),
  )
  const snapshot = state.snapshot
  const done = snapshot?.todos.filter((item) => item.status === 'completed').length ?? 0
  const todoTotal = snapshot?.todos.length ?? 0
  const contextLine = formatContext(snapshot?.contextPressure)

  return (
    <box
      width={width}
      flexShrink={0}
      flexDirection="column"
      backgroundColor={c.panel}
      border={['right']}
      borderColor={focused ? c.borderFocus : c.border}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" justifyContent="space-between" paddingTop={1} flexShrink={0}>
        <text fg={focused ? c.accent : c.muted}>
          <strong>SESSIONS</strong>
        </text>
        <text fg={c.dim}>
          {state.refreshing
            ? 'refreshing…'
            : `${visible.length}${state.sessions.length !== visible.length ? `/${state.sessions.length}` : ''}`}
        </text>
      </box>
      {visible.length > 0 ? (
        <select
          focused={focused}
          options={options}
          selectedIndex={selectedIndex}
          showDescription
          showScrollIndicator
          showSelectionIndicator={focused}
          itemSpacing={0}
          backgroundColor={c.panel}
          focusedBackgroundColor={c.panel}
          textColor={c.text}
          focusedTextColor={c.text}
          selectedBackgroundColor={focused ? c.selectedBg : '#182131'}
          selectedTextColor={focused ? c.selectedText : c.accent}
          descriptionColor={c.dim}
          selectedDescriptionColor={focused ? c.muted : c.muted}
          style={{ flexGrow: 1, minHeight: 0, marginTop: 1 }}
          onSelect={(index, option) => {
            const id = option?.value as string | undefined
            if (id) onSelect(id)
          }}
          onChange={(index, option) => {
            // While browsing the sidebar, keep the preview selection local; Enter commits via onSelect.
            void index
            void option
          }}
        />
      ) : (
        <box flexGrow={1} paddingTop={2}>
          <text fg={c.muted} wrapMode="word">
            No sessions yet. Start a chat in DSH, then refresh.
          </text>
        </box>
      )}

      <box flexDirection="column" border={['top']} borderColor={c.border} paddingTop={1} flexShrink={0}>
        {todoTotal > 0 ? (
          <box flexDirection="column">
            <box flexDirection="row" justifyContent="space-between">
              <text fg={c.muted}>
                <strong>TODOS</strong>
              </text>
              <text fg={c.dim}>
                {done}/{todoTotal}
              </text>
            </box>
            {snapshot?.todos.slice(0, 5).map((todo, index) => {
              const complete = todo.status === 'completed'
              const active = todo.status === 'in_progress'
              return (
                <text
                  key={`${index}:${todo.content}`}
                  fg={complete ? c.dim : active ? c.accent : c.text}
                  wrapMode="word"
                >
                  {complete ? '✓' : active ? '◐' : '○'} {todo.content}
                </text>
              )
            })}
            {todoTotal > 5 && <text fg={c.dim}>+{todoTotal - 5} more…</text>}
          </box>
        ) : snapshot?.goal ? (
          <box flexDirection="column">
            <text fg={c.accentAlt}>
              <strong>GOAL</strong> <span fg={c.dim}>{snapshot.goal.phase}</span>
            </text>
            <text fg={c.text} wrapMode="word">
              {truncate(snapshot.goal.objective, 150)}
            </text>
            <text fg={c.dim}>
              {snapshot.goal.roundsStarted !== undefined ? `round ${snapshot.goal.roundsStarted}` : ''}
              {snapshot.goal.maxGoalRounds ? `/${snapshot.goal.maxGoalRounds}` : ''}
            </text>
          </box>
        ) : (
          <box flexDirection="column">
            <text fg={c.muted}>
              <strong>WORKSPACE</strong>
            </text>
            <text fg={c.text} wrapMode="word">
              {snapshot?.cwd ? shortenHome(snapshot.cwd) : '—'}
            </text>
            {(snapshot?.agentPreset || contextLine) && (
              <text fg={c.dim} wrapMode="word">
                {[
                  snapshot?.agentPreset ? `preset ${snapshot.agentPreset}` : '',
                  contextLine ? `ctx ${contextLine}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </text>
            )}
          </box>
        )}
      </box>

      <box paddingTop={1} paddingBottom={1} flexShrink={0}>
        <text fg={focused ? c.accent : c.dim}>
          {focused ? '↑↓ browse · enter open · esc back' : 'ctrl+b to browse sessions'}
        </text>
      </box>
    </box>
  )
}
