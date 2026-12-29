import { useMemo, useRef, useState } from 'react'
import type { TextareaRenderable } from '@opentui/core'
import type { PromptMode, SessionViewSnapshot } from '@dsh-mirror/core'
import type { ConnectionPhase } from '../controller.ts'
import { effectivePromptMode } from '../controller.ts'
import { shortSessionId } from '../format.ts'
import { useTheme } from './context.tsx'

export interface ComposerResult {
  ok: boolean
  error?: string
}

interface ComposerProps {
  snapshot: SessionViewSnapshot | null
  phase: ConnectionPhase
  readOnly: boolean
  promptMode: PromptMode
  focused: boolean
  width: number
  onSubmit: (text: string) => Promise<ComposerResult>
}

const MAX_EDITOR_LINES = 8

export function Composer({ snapshot, phase, readOnly, promptMode, focused, width, onSubmit }: ComposerProps) {
  const c = useTheme()
  const ref = useRef<TextareaRenderable>(null)
  const [sending, setSending] = useState(false)
  const [lineCount, setLineCount] = useState(1)

  const keyBindings = useMemo(
    () => [
      { name: 'return', action: 'submit' as const },
      { name: 'kpenter', action: 'submit' as const },
      { name: 'return', shift: true, action: 'newline' as const },
      { name: 'kpenter', shift: true, action: 'newline' as const },
    ],
    [],
  )

  const address = snapshot?.address
  const isSubagent = address?.kind === 'subagent'
  const hasSession = Boolean(address)
  const canType = hasSession && !isSubagent && !readOnly && phase !== 'error'
  const effectiveMode = effectivePromptMode(snapshot, promptMode)
  const running = Boolean(snapshot?.running)

  const submit = async (): Promise<void> => {
    if (sending) return
    const text = ref.current?.plainText ?? ''
    if (!text.trim()) return
    setSending(true)
    try {
      const result = await onSubmit(text)
      if (result.ok) {
        ref.current?.clear()
        setLineCount(1)
        ref.current?.focus()
      }
    } finally {
      setSending(false)
    }
  }

  let placeholder = 'Message DSH…'
  let staticMessage: string | null = null
  if (!hasSession) {
    staticMessage = 'Select a session to send a prompt.'
  } else if (isSubagent) {
    staticMessage = 'Subagent transcript is read-only. Select its parent session to send a prompt.'
  } else if (readOnly) {
    staticMessage = 'Read-only mirror — prompts are disabled. Toggle it in the command palette (ctrl+p).'
  } else if (phase === 'error') {
    staticMessage = 'DSH is offline. Reconnect from the command palette (ctrl+p).'
  } else if (phase === 'reconnecting' || phase === 'starting') {
    placeholder = 'Waiting for DSH connection…'
  } else if (running && promptMode === 'steer') {
    placeholder = 'Steer the running turn…'
  } else if (running) {
    placeholder = 'Queue a follow-up for DSH…'
  }

  const editorHeight = Math.min(MAX_EDITOR_LINES, Math.max(1, lineCount))
  const compact = width < 66

  return (
    <box
      flexDirection="column"
      flexShrink={0}
      backgroundColor={c.bgAlt}
      border={['top']}
      borderColor={c.border}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1} marginBottom={1}>
        <box flexDirection="row" gap={1} flexShrink={1}>
          <text fg={c.accent}>
            <strong>MESSAGE</strong>
          </text>
          {hasSession && <text fg={c.dim}>#{shortSessionId(snapshot?.sessionId ?? '')}</text>}
          {hasSession && !isSubagent && (
            <text fg={running && effectiveMode === 'steer' ? c.yellow : c.muted}>[{effectiveMode}]</text>
          )}
          {readOnly && <text fg={c.yellow}>[read-only]</text>}
          {sending && <text fg={c.cyan}>sending…</text>}
        </box>
        {!compact && canType ? (
          <text fg={c.dim}>
            {running && promptMode === 'steer' ? 'steer for this turn' : 'enter send · shift+enter newline'}
          </text>
        ) : null}
      </box>

      {staticMessage ? (
        <box
          backgroundColor={c.panel}
          border={['left']}
          borderColor={c.border}
          paddingLeft={1}
          paddingRight={1}
          height={2}
        >
          <text fg={c.muted} wrapMode="word">
            {staticMessage}
          </text>
        </box>
      ) : (
        <box
          backgroundColor={c.panel}
          border={['left']}
          borderColor={focused ? c.accent : c.border}
          paddingLeft={1}
          paddingRight={1}
          height={editorHeight}
        >
          <textarea
            ref={ref}
            focused={focused}
            placeholder={placeholder}
            keyBindings={keyBindings}
            backgroundColor={c.panel}
            focusedBackgroundColor={c.panel}
            textColor={c.textStrong}
            focusedTextColor={c.textStrong}
            placeholderColor={c.dim}
            style={{ width: '100%', height: editorHeight }}
            onContentChange={() => {
              const count = ref.current?.lineCount ?? 1
              if (count !== lineCount) setLineCount(count)
            }}
            onSubmit={() => {
              void submit()
            }}
          />
        </box>
      )}
    </box>
  )
}
