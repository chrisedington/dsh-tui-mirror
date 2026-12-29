import { useTheme } from './context.tsx'

const SHORTCUTS: Array<[string, string]> = [
  ['enter', 'Send the prompt to DSH (Shift+Enter inserts a newline)'],
  ['ctrl+p', 'Command palette: tools, read-only, refresh, reconnect, quit'],
  ['ctrl+b  /  tab', 'Focus the session sidebar; Enter opens the highlighted session'],
  ['ctrl+o', 'Load one older page of transcript history'],
  ['ctrl+r', 'Refresh the DSH session list'],
  ['ctrl+t', 'Show or hide assistant reasoning'],
  ['ctrl+e', 'Collapse or expand tool arguments and output'],
  ['ctrl+g', 'Jump back to the newest transcript item'],
  ['pgup / pgdn', 'Scroll the transcript a page at a time'],
  ['ctrl+c', 'Cancel the running DSH turn; press twice when idle to quit'],
  ['esc', 'Close a dialog or leave the session sidebar'],
]

const COMPACT_SHORTCUTS: Array<[string, string]> = [
  ['enter', 'Send prompt (Shift+Enter = newline)'],
  ['ctrl+p', 'Command palette'],
  ['ctrl+b / tab', 'Focus sessions sidebar'],
  ['ctrl+o / ctrl+r', 'Load older history / refresh sessions'],
  ['ctrl+t / ctrl+e', 'Toggle reasoning / tool output'],
  ['ctrl+g / pgup/dn', 'Jump to latest / scroll transcript'],
  ['ctrl+c', 'Cancel turn; twice when idle quits'],
  ['esc', 'Close dialog or leave sidebar'],
]

export function Help({ compact = false, ownsHost }: { compact?: boolean; ownsHost: boolean }) {
  const c = useTheme()
  const shortcuts = compact ? COMPACT_SHORTCUTS : SHORTCUTS
  return (
    <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={c.accent}>
          <strong>DSH MIRROR · HELP</strong>
        </text>
        <text fg={c.dim}>any key to close</text>
      </box>
      <box flexDirection="column" marginTop={1} flexShrink={0}>
        {shortcuts.map(([key, description]) => (
          <box key={key} flexDirection="row" gap={2}>
            <box width={16} flexShrink={0}>
              <text fg={c.accent}>{key}</text>
            </box>
            <text fg={c.text} wrapMode="word">
              {description}
            </text>
          </box>
        ))}
      </box>
      <box flexDirection="column" marginTop={compact ? 1 : 2} border={['top']} borderColor={c.border} paddingTop={1}>
        <text fg={c.muted}>
          <strong>PURE PROXY, BY DESIGN</strong>
        </text>
        <text fg={c.muted} wrapMode="word">
          {compact
            ? 'DSH owns the session, model, tools, approvals, and transcript. This terminal only follows DSH’s stream and forwards prompts or cancellations; it runs no model and writes nothing. Read-only mode removes prompt and cancel actions. Subagent transcripts are always read-only.'
            : 'DSH owns the session, model, tools, approvals, and persistence. This terminal only follows DSH’s session stream and forwards prompts or cancellations through DSH’s normal API. It never runs a model, never edits a transcript, and writes nothing to disk.'}{' '}
          {ownsHost
            ? 'This mirror started DSH, so quitting stops DSH and any running turn. Your sessions are kept.'
            : 'Close it at any time; DSH is unaffected.'}
        </text>
        {!compact && (
          <>
            <box height={1} />
            <text fg={c.muted} wrapMode="word">
              Read-only mode removes the prompt and cancel actions entirely. Subagent transcripts are always read-only.
              Attaching to a cold session does not resume it; only sending a prompt activates DSH normally.
            </text>
          </>
        )}
      </box>
      <box height={1} />
    </box>
  )
}
