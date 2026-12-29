import type { MirrorUiState } from '../controller.ts'
import { displaySessionTitle, modelLabel } from '../format.ts'
import { useTheme } from './context.tsx'

export function hostLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')
    return `${parsed.host}${path}`
  } catch {
    return url
  }
}

export function connectionLabel(state: MirrorUiState): string {
  if (state.phase === 'starting') return 'connecting'
  if (state.phase === 'reconnecting') return 'reconnecting'
  if (state.phase === 'error') return 'offline'
  if (!state.reading && state.activeSessionId) return 'syncing'
  return 'connected'
}

function connectionColor(phase: MirrorUiState['phase'], theme: ReturnType<typeof useTheme>): string {
  if (phase === 'connected') return theme.green
  if (phase === 'error') return theme.red
  if (phase === 'starting') return theme.cyan
  return theme.yellow
}

interface HeaderProps {
  state: MirrorUiState
  host: string
  width: number
}

export function Header({ state, host, width }: HeaderProps) {
  const c = useTheme()
  const active = state.sessions.find((item) => item.sessionId === state.activeSessionId)
  const model = modelLabel(state.snapshot?.model) || 'no model'
  const status = connectionLabel(state)
  const dot = connectionColor(state.phase, c)
  const narrow = width < 92
  // A narrow header drops the model and the host, so the title gets what the status leaves over.
  const running = Boolean(state.snapshot?.running)
  const room = narrow ? width - 14 - status.length - (running ? '● LIVE  '.length : 0) : width - 58
  const title = displaySessionTitle(active, state.snapshot, Math.max(12, Math.min(52, room)))
  return (
    <box
      height={1}
      flexDirection="row"
      justifyContent="space-between"
      backgroundColor={c.panelAlt}
      paddingLeft={1}
      paddingRight={1}
      flexShrink={0}
    >
      <box flexDirection="row" gap={1} flexShrink={1}>
        <text fg={c.accent}>
          <strong>◆ DSH</strong>
        </text>
        {!narrow && <text fg={c.dim}>mirror</text>}
        <text fg={c.border}>│</text>
        <text fg={state.activeSessionId ? c.textStrong : c.muted}>{state.activeSessionId ? title : 'no session'}</text>
      </box>
      <box flexDirection="row" gap={2} flexShrink={0}>
        {running && (
          <text fg={c.green}>
            <strong>● LIVE</strong>
          </text>
        )}
        {!narrow && state.activeSessionId && <text fg={c.muted}>{model}</text>}
        <text fg={dot}>
          ● <span fg={narrow ? c.muted : c.text}>{status}</span>
        </text>
        {!narrow && <text fg={c.dim}>{host}</text>}
      </box>
    </box>
  )
}
