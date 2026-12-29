import {
  formatClock,
  summarizeToolArguments,
  type StreamingAssistant,
  type StreamingBlock,
  type TimelineItem,
  type TimelineToolItem,
  type TimelineUserItem,
} from '@dsh-mirror/core'
import { clipLines, formatDuration, sourceLabel, truncate } from '../format.ts'
import { useSyntaxStyle, useTheme } from './context.tsx'

interface RichTextProps {
  text: string
  fg: string
  streaming?: boolean
  dim?: boolean
}

export function RichText({ text, fg, streaming = false }: RichTextProps) {
  const syntax = useSyntaxStyle()
  if (!syntax) {
    return (
      <text fg={fg} wrapMode="word">
        {text}
      </text>
    )
  }
  return <markdown content={text} syntaxStyle={syntax} fg={fg} streaming={streaming} conceal />
}

function friendlyModel(model: string | undefined, provider: string | undefined): string {
  if (model) return model
  if (provider) return provider
  return 'DSH'
}

export function UserMessage({ item }: { item: TimelineUserItem }) {
  const c = useTheme()
  const label = sourceLabel(item.sourceKind)
  const bar = item.sourceKind === 'user' ? c.accent : item.sourceKind === 'goal' ? c.accentAlt : c.cyan
  const badge = item.pending ? (item.accepted ? 'QUEUED / SENDING' : 'SENDING') : undefined
  return (
    <box
      flexDirection="column"
      backgroundColor={c.userBg}
      border={['left']}
      borderColor={bar}
      paddingLeft={1}
      paddingRight={1}
      marginBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between">
        <box flexDirection="row" gap={1}>
          <text fg={bar}>
            <strong>{label}</strong>
          </text>
          {badge && <text fg={c.yellow}>{badge}</text>}
        </box>
        <text fg={c.dim}>{formatClock(item.time)}</text>
      </box>
      <text fg={c.textStrong} wrapMode="word" selectable>
        {item.text}
      </text>
    </box>
  )
}

interface AssistantBlockProps {
  reasoning: string
  text: string
  time?: number
  model?: string
  provider?: string
  streaming?: boolean
  showReasoning: boolean
}

function AssistantBlock({
  reasoning,
  text,
  time,
  model,
  provider,
  streaming = false,
  showReasoning,
}: AssistantBlockProps) {
  const c = useTheme()
  const label = friendlyModel(model, provider)
  return (
    <box flexDirection="column" paddingLeft={1} marginBottom={1}>
      <box flexDirection="row" justifyContent="space-between">
        <box flexDirection="row" gap={1}>
          <text fg={c.accent}>
            <strong>◆ {label}</strong>
          </text>
          {streaming && <text fg={c.green}>responding…</text>}
        </box>
        {time ? <text fg={c.dim}>{formatClock(time)}</text> : null}
      </box>
      {showReasoning && reasoning ? (
        <box
          flexDirection="column"
          border={['left']}
          borderColor={c.border}
          paddingLeft={1}
          marginTop={1}
          marginBottom={1}
        >
          <text fg={c.muted}>
            <em>Thinking</em>
          </text>
          <RichText text={reasoning} fg={c.muted} streaming={streaming} />
        </box>
      ) : null}
      {text ? <RichText text={text} fg={c.textStrong} streaming={streaming} /> : null}
      {streaming && !text && !reasoning ? (
        <text fg={c.dim}>
          <em>Waiting for the first token…</em>
        </text>
      ) : null}
    </box>
  )
}

export function AssistantMessage({
  item,
  showReasoning,
}: {
  item: Extract<TimelineItem, { kind: 'assistant' }>
  showReasoning: boolean
}) {
  return (
    <AssistantBlock
      reasoning={item.reasoning}
      text={item.text}
      time={item.time}
      model={item.model}
      provider={item.provider}
      showReasoning={showReasoning}
    />
  )
}

export function ToolCall({ item, verboseTools }: { item: TimelineToolItem; verboseTools: boolean }) {
  const c = useTheme()
  const running = item.status === 'running'
  const error = item.status === 'error'
  const icon = running ? '◐' : error ? '✗' : '✓'
  const color = running ? c.yellow : error ? c.red : c.green
  const duration = item.endedAt !== undefined ? formatDuration(item.endedAt - item.time) : undefined
  const summary = truncate(summarizeToolArguments(item.name, item.argumentsText, 160), 90)
  const hasResult = item.resultText !== undefined && item.resultText.length > 0
  const resultPreview = hasResult
    ? clipLines(item.resultText as string, verboseTools ? 32 : 2, verboseTools ? 8000 : 260)
    : undefined
  const argumentPreview =
    verboseTools && item.argumentsText.trim() ? clipLines(item.argumentsText, 14, 4000) : undefined
  return (
    <box
      flexDirection="column"
      backgroundColor={c.toolBg}
      border={['left']}
      borderColor={color}
      paddingLeft={1}
      paddingRight={1}
      marginBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <box flexDirection="row" gap={1} flexShrink={1}>
          <text fg={color}>
            <strong>
              {icon} {item.name}
            </strong>
          </text>
          {summary ? (
            <text fg={c.muted} wrapMode="none" truncate>
              {summary}
            </text>
          ) : null}
        </box>
        <text fg={c.dim} flexShrink={0}>
          {running ? 'running' : (duration ?? formatClock(item.time))}
        </text>
      </box>
      {argumentPreview ? (
        <box flexDirection="column" marginTop={1}>
          <text fg={c.dim}>args</text>
          <text fg={c.muted} wrapMode="word">
            {argumentPreview}
          </text>
        </box>
      ) : null}
      {resultPreview ? (
        <box flexDirection="column" marginTop={1}>
          {!verboseTools && <text fg={c.dim}>output</text>}
          <text fg={error ? c.red : verboseTools ? c.text : c.dim} wrapMode="word">
            {resultPreview}
          </text>
        </box>
      ) : null}
    </box>
  )
}

export function Notice({
  item,
  verboseTools,
}: {
  item: Extract<TimelineItem, { kind: 'notice' }>
  verboseTools: boolean
}) {
  const c = useTheme()
  const color =
    item.tone === 'error' ? c.red : item.tone === 'warning' ? c.yellow : item.tone === 'success' ? c.green : c.cyan
  const body = item.text ? clipLines(item.text, verboseTools ? 24 : 5, verboseTools ? 5000 : 900) : undefined
  return (
    <box flexDirection="column" border={['left']} borderColor={color} paddingLeft={1} marginBottom={1}>
      <box flexDirection="row" gap={1}>
        <text fg={color}>
          <strong>{item.title}</strong>
        </text>
        {item.time ? <text fg={c.dim}>{formatClock(item.time)}</text> : null}
      </box>
      {body ? (
        <text fg={c.muted} wrapMode="word">
          {body}
        </text>
      ) : null}
    </box>
  )
}

function sortedStreaming(blocks: readonly StreamingBlock[]): { reasoning: string; text: string } {
  const ordered = [...blocks].sort((a, b) => a.index - b.index)
  const reasoning = ordered
    .filter((block) => block.type === 'reasoning')
    .map((block) => block.text)
    .join('')
  const text = ordered
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
  return { reasoning, text }
}

export function StreamingMessage({
  streaming,
  showReasoning,
  model,
  provider,
}: {
  streaming: StreamingAssistant
  showReasoning: boolean
  model?: string
  provider?: string
}) {
  const { reasoning, text } = sortedStreaming(streaming.blocks)
  return (
    <AssistantBlock
      reasoning={reasoning}
      text={text}
      model={model}
      provider={provider}
      streaming
      showReasoning={showReasoning}
    />
  )
}

export function TimelineItemView({
  item,
  showReasoning,
  verboseTools,
}: {
  item: TimelineItem
  showReasoning: boolean
  verboseTools: boolean
}) {
  switch (item.kind) {
    case 'user':
      return <UserMessage item={item} />
    case 'assistant':
      return <AssistantMessage item={item} showReasoning={showReasoning} />
    case 'tool':
      return <ToolCall item={item} verboseTools={verboseTools} />
    case 'notice':
      return <Notice item={item} verboseTools={verboseTools} />
  }
}

interface TimelineProps {
  items: readonly TimelineItem[]
  streaming: StreamingAssistant | null
  showReasoning: boolean
  verboseTools: boolean
  model?: { provider?: string; model?: string }
  loaded: boolean
  width: number
}

export function TimelineView({ items, streaming, showReasoning, verboseTools, model, loaded, width }: TimelineProps) {
  const c = useTheme()
  if (!loaded) {
    return (
      <box flexDirection="column" paddingTop={2} alignItems="center">
        <text fg={c.muted}>Loading conversation from DSH…</text>
        <text fg={c.dim}>The snapshot arrives over the read-only follow stream.</text>
      </box>
    )
  }
  if (items.length === 0 && !streaming) {
    return (
      <box flexDirection="column" paddingTop={2} paddingLeft={1}>
        <text fg={c.textStrong}>
          <strong>Blank session</strong>
        </text>
        <text fg={c.muted} wrapMode="word">
          {width < 60
            ? 'Type below to start this session in DSH.'
            : 'Nothing has happened here yet. Type a prompt below and DSH will run it exactly as it would from the Web UI.'}
        </text>
      </box>
    )
  }
  return (
    <box flexDirection="column">
      {items.map((item) => (
        <TimelineItemView key={item.key} item={item} showReasoning={showReasoning} verboseTools={verboseTools} />
      ))}
      {streaming ? (
        <StreamingMessage
          streaming={streaming}
          showReasoning={showReasoning}
          model={model?.model}
          provider={model?.provider}
        />
      ) : null}
    </box>
  )
}

export function Welcome({ host, width, hasSessions }: { host: string; width: number; hasSessions: boolean }) {
  const c = useTheme()
  const wide = width >= 70
  return (
    <box flexDirection="column" flexGrow={1} alignItems="center" justifyContent="center" padding={1}>
      {wide ? (
        <ascii-font text="DSH MIRROR" font="tiny" color={[c.accent, c.accentAlt, c.cyan]} backgroundColor={c.bg} />
      ) : (
        <text fg={c.accent}>
          <strong>◆ DSH MIRROR</strong>
        </text>
      )}
      <box height={1} />
      <text fg={c.textStrong}>
        <strong>A pure proxy terminal for DeepSeek Harness</strong>
      </text>
      <text fg={c.muted} wrapMode="word">
        {hasSessions
          ? 'Pick a session to follow. DSH keeps owning the agent, tools, and transcript.'
          : 'No sessions yet. Start a chat in the DSH browser UI and it appears here. To open it, press ctrl+p and choose Copy launch URL.'}
      </text>
      <box height={1} />
      <box flexDirection="column" border={['left']} borderColor={c.border} paddingLeft={2}>
        <text fg={c.muted}>
          <span fg={c.accent}>ctrl+p</span> command palette · <span fg={c.accent}>ctrl+b</span> browse sessions
        </text>
        <text fg={c.muted}>
          <span fg={c.accent}>ctrl+o</span> load older · <span fg={c.accent}>ctrl+r</span> refresh sessions
        </text>
        <text fg={c.muted}>
          connected to <span fg={c.text}>{host}</span> · nothing is stored locally
        </text>
      </box>
      <box height={1} />
      <text fg={c.dim}>Views DSH sessions · forwards prompts through DSH · owns no agent loop</text>
    </box>
  )
}
