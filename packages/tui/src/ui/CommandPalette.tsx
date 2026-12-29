import type { PaletteCommand } from '../commands.ts'
import { resultWindow } from '../commands.ts'
import { useTheme } from './context.tsx'

interface CommandPaletteProps {
  commands: readonly PaletteCommand[]
  query: string
  selectedIndex: number
  maxRows: number
  onQueryChange: (value: string) => void
}

export function CommandPalette({ commands, query, selectedIndex, maxRows, onQueryChange }: CommandPaletteProps) {
  const c = useTheme()
  const { rows, start, selected } = resultWindow(commands, selectedIndex, maxRows)
  return (
    <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={c.accent}>
          <strong>COMMAND PALETTE</strong>
        </text>
        <text fg={c.dim}>{commands.length > 0 ? `${selected + 1}/${commands.length}` : '0/0'} · esc close</text>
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
          placeholder="Type a command…"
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
            <text fg={c.muted}>No commands match “{query}”.</text>
          </box>
        ) : (
          rows.map((command, offset) => {
            const index = start + offset
            const active = index === selected
            return (
              <box
                key={command.id}
                flexDirection="column"
                backgroundColor={active ? c.selectedBg : c.bg}
                paddingLeft={1}
                paddingRight={1}
                height={2}
                flexShrink={0}
              >
                <box flexDirection="row" justifyContent="space-between">
                  <text fg={!command.enabled ? c.dim : active ? c.selectedText : c.textStrong}>
                    <strong>{command.label}</strong>
                  </text>
                  {command.shortcut ? (
                    <text fg={active ? c.muted : c.dim}>{command.shortcut}</text>
                  ) : !command.enabled ? (
                    <text fg={c.dim}>unavailable</text>
                  ) : null}
                </box>
                <text fg={active ? c.muted : c.dim}>{command.description}</text>
              </box>
            )
          })
        )}
      </box>
    </box>
  )
}
