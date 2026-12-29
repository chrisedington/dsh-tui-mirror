import type { MirrorUiState } from '../controller.ts'
import { useTheme } from './context.tsx'

export function ErrorView({ state, host, onRetry }: { state: MirrorUiState; host: string; onRetry: () => void }) {
  const c = useTheme()
  const authProblem = state.error?.toLowerCase().includes('token') || state.error?.toLowerCase().includes('credential')
  return (
    <box flexDirection="column" flexGrow={1} alignItems="center" justifyContent="center" padding={2}>
      <box flexDirection="column" border={['left']} borderColor={c.red} paddingLeft={2} paddingRight={2}>
        <text fg={c.red}>
          <strong>◆ CANNOT CONNECT TO DSH</strong>
        </text>
        <box height={1} />
        <text fg={c.textStrong} wrapMode="word">
          {state.error ?? 'The DSH connection failed.'}
        </text>
        <box height={1} />
        {authProblem ? (
          <text fg={c.muted} wrapMode="word">
            The launch token changes every time DSH starts. Start DSH, copy the new URL from the `dsh web:` line
            (including ?token=…), and relaunch dsh-mirror with it. Or run dsh-mirror without --url to let it start DSH.
          </text>
        ) : (
          <text fg={c.muted} wrapMode="word">
            Check that DSH is running at {host}. Connection failures retry automatically; authentication failures need a
            fresh launch URL.
          </text>
        )}
        <box height={1} />
        <box flexDirection="row" gap={2}>
          <text fg={c.accent} onMouseDown={onRetry}>
            <strong>enter</strong> retry
          </text>
          <text fg={c.muted}>
            <strong>ctrl+p</strong> menu
          </text>
          <text fg={c.muted}>
            <strong>ctrl+c</strong> quit
          </text>
        </box>
      </box>
    </box>
  )
}
