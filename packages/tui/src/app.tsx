import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { RGBA, SyntaxStyle, type ScrollBoxRenderable } from '@opentui/core'
import { useKeyboard, useRenderer, useTerminalDimensions } from '@opentui/react'
import type { TimelineItem } from '@dsh-mirror/core'
import { filterCommands, filterSessions, browsableSessions, type PaletteCommand } from './commands.ts'
import { effectivePromptMode, type MirrorController, type MirrorUiState, type Toast } from './controller.ts'
import { displaySessionTitle, formatTokens, shortenHome } from './format.ts'
import { resolveTheme, type Theme } from './theme.ts'
import { CommandPalette } from './ui/CommandPalette.tsx'
import { Composer, type ComposerResult } from './ui/Composer.tsx'
import { SyntaxStyleContext, ThemeContext, useTheme } from './ui/context.tsx'
import { ErrorView } from './ui/ErrorView.tsx'
import { Header, hostLabel } from './ui/Header.tsx'
import { Help } from './ui/Help.tsx'
import { SessionPicker } from './ui/SessionPicker.tsx'
import { Sidebar } from './ui/Sidebar.tsx'
import { TimelineView, Welcome } from './ui/Timeline.tsx'

type ModalKind = 'palette' | 'sessions' | 'help' | null

export interface AppProps {
  controller: MirrorController
  /** Resolved DSH base URL, used for display only. */
  host: string
  /** Full launch URL including its token. Only leaves the process when the user copies it. */
  launchUrl: string
  /** This mirror started DSH, so quitting stops DSH too. */
  ownsHost: boolean
  theme?: string
  onQuit: () => void
}

function makeSyntaxStyle(theme: Theme, renderer: ReturnType<typeof useRenderer>): SyntaxStyle | null {
  if (!renderer.nativeScene) return null
  return SyntaxStyle.fromStyles(
    {
      keyword: { fg: RGBA.fromHex(theme.accentAlt), bold: true },
      string: { fg: RGBA.fromHex(theme.green) },
      number: { fg: RGBA.fromHex(theme.yellow) },
      comment: { fg: RGBA.fromHex(theme.dim), italic: true },
      function: { fg: RGBA.fromHex(theme.accent) },
      type: { fg: RGBA.fromHex(theme.cyan) },
      operator: { fg: RGBA.fromHex(theme.magenta) },
      property: { fg: RGBA.fromHex(theme.cyan) },
      variable: { fg: RGBA.fromHex(theme.text) },
      constant: { fg: RGBA.fromHex(theme.yellow) },
      constructor: { fg: RGBA.fromHex(theme.cyan) },
      punctuation: { fg: RGBA.fromHex(theme.muted) },
      default: { fg: RGBA.fromHex(theme.text) },
    },
    renderer.nativeScene,
  )
}

/** Root component. Renders inside a ThemeContext provider created by <App />. */
function MirrorApp({ controller, host, launchUrl, ownsHost, onQuit }: AppProps) {
  const c = useTheme()
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const width = dimensions.width || 120
  const height = dimensions.height || 36
  const [sidebarWanted, setSidebarFocused] = useState(false)
  const [modal, setModal] = useState<ModalKind>(null)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const scrollRef = useRef<ScrollBoxRenderable>(null)
  const lastCtrlC = useRef(0)
  const hostText = hostLabel(host)

  const showSidebar = width >= 100
  // The terminal can shrink while the sidebar has the keyboard, for example when a phone attaches.
  const sidebarFocused = showSidebar && sidebarWanted
  const sidebarWidth = Math.min(36, Math.max(30, Math.floor(width * 0.28)))
  const chatWidth = showSidebar ? width - sidebarWidth - 1 : width
  const modalMaxRows = Math.max(3, Math.floor((height - 10) / 2))
  const transcriptWidth = Math.max(30, chatWidth - 6)

  const closeModal = useCallback((): void => {
    setModal(null)
    setQuery('')
    setSelectedIndex(0)
  }, [])

  const openModal = useCallback((kind: Exclude<ModalKind, null>): void => {
    setQuery('')
    setSelectedIndex(0)
    setSidebarFocused(false)
    setModal(kind)
  }, [])

  /** The sidebar where there is room for one, the full-screen picker where there isn't. */
  const browseSessions = useCallback((): void => {
    if (showSidebar) setSidebarFocused((value) => !value)
    else openModal('sessions')
  }, [openModal, showSidebar])

  const openSession = useCallback(
    (sessionId: string): void => {
      closeModal()
      setSidebarFocused(false)
      controller.selectSession(sessionId)
    },
    [closeModal, controller],
  )

  useEffect(() => {
    const active = state.sessions.find((item) => item.sessionId === state.activeSessionId)
    const title = displaySessionTitle(active, state.snapshot, 60)
    try {
      renderer.setTerminalTitle(state.activeSessionId ? `DSH Mirror · ${title}` : 'DSH Mirror')
    } catch {
      // Setting the terminal title is optional.
    }
  }, [renderer, state.activeSessionId, state.snapshot?.title, state.sessions])

  useEffect(() => {
    // A fresh follow snapshot replaces the transcript; make sure the newest item is visible.
    if (!state.snapshot?.loaded) return
    const handle = setTimeout(() => scrollRef.current?.scrollTo(Infinity), 0)
    return () => clearTimeout(handle)
  }, [state.activeSessionId, state.snapshot?.loaded, state.snapshot?.revision === 0])

  const jumpToLatest = useCallback((): void => {
    scrollRef.current?.scrollTo(Infinity)
  }, [])

  const quit = useCallback((): void => {
    controller.stop()
    onQuit()
  }, [controller, onQuit])

  const handleCtrlC = useCallback((): void => {
    const now = Date.now()
    const running = Boolean(state.snapshot?.running)
    if (running && !state.readOnly) {
      void controller.cancelActive()
      lastCtrlC.current = now
      return
    }
    if (now - lastCtrlC.current < 1800) {
      quit()
      return
    }
    lastCtrlC.current = now
    controller.toast(
      ownsHost ? 'Press ctrl+c again to quit and stop DSH.' : 'Press ctrl+c again to quit. DSH keeps running.',
      'info',
    )
  }, [controller, ownsHost, quit, state.readOnly, state.snapshot?.running])

  const copyText = useCallback(
    (text: string, success: string): void => {
      let copied = false
      try {
        copied = renderer.copyToClipboardOSC52(text)
      } catch {
        copied = false
      }
      controller.toast(
        copied ? success : 'Clipboard copy failed; your terminal may not support OSC 52.',
        copied ? 'success' : 'warning',
      )
    },
    [controller, renderer],
  )

  const copyLastReply = useCallback((): void => {
    const items = state.snapshot?.items ?? []
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]
      if (item?.kind === 'assistant' && item.text.trim()) {
        copyText(item.text, 'Copied the last assistant reply to the clipboard.')
        return
      }
    }
  }, [copyText, state.snapshot?.items])

  const snapshot = state.snapshot
  const hasAssistantText = snapshot?.items.some((item) => item.kind === 'assistant' && item.text.trim()) ?? false
  const canLoadOlder = Boolean(snapshot?.hasMore) && !state.loadingOlder
  const canCancel = Boolean(snapshot?.running) && !state.readOnly

  const commands: PaletteCommand[] = [
    {
      id: 'sessions',
      label: 'Switch session…',
      description: 'Search all DSH sessions and follow another one',
      shortcut: 'ctrl+b',
      keywords: 'open list picker select session',
      enabled: state.sessions.length > 0,
      run: () => openModal('sessions'),
    },
    {
      id: 'refresh',
      label: 'Refresh sessions',
      description: 'Reload the list and titles from DSH',
      shortcut: 'ctrl+r',
      keywords: 'reload list',
      enabled: true,
      run: () => controller.refresh(),
    },
    {
      id: 'older',
      label: 'Load older history',
      description: 'Fetch one older page of this session transcript',
      shortcut: 'ctrl+o',
      keywords: 'scrollback past transcript',
      enabled: canLoadOlder,
      run: () => controller.loadOlder(),
    },
    {
      id: 'reasoning',
      label: state.showReasoning ? 'Hide reasoning' : 'Show reasoning',
      description: 'Toggle assistant thinking blocks in the transcript',
      shortcut: 'ctrl+t',
      keywords: 'thinking thoughts',
      enabled: true,
      run: () => controller.toggleReasoning(),
    },
    {
      id: 'tools',
      label: state.verboseTools ? 'Collapse tool output' : 'Expand tool output',
      description: 'Toggle compact previews versus full tool arguments and results',
      shortcut: 'ctrl+e',
      keywords: 'verbose expand arguments results',
      enabled: true,
      run: () => controller.toggleVerboseTools(),
    },
    {
      id: 'mode',
      label: state.promptMode === 'queue' ? 'Steer running turns by default' : 'Queue follow-ups by default',
      description: 'Choose how prompts are delivered while DSH is working',
      keywords: 'steer queue delivery mode',
      enabled: true,
      run: () => controller.toggleDeliveryMode(),
    },
    {
      id: 'readonly',
      label: state.readOnly ? 'Turn read-only mode off' : 'Turn read-only mode on',
      description: 'Read-only hides prompt and cancel actions; DSH is never touched',
      keywords: 'observe passive disable input',
      enabled: true,
      run: () => controller.toggleReadOnly(),
    },
    {
      id: 'subagents',
      label: state.showSubagents ? 'Hide subagent sessions' : 'Show subagent sessions',
      description: 'Include child sessions in the sidebar and picker',
      keywords: 'children subagent list',
      enabled: true,
      run: () => controller.toggleSubagents(),
    },
    {
      id: 'copy',
      label: 'Copy last assistant reply',
      description: 'Send the latest assistant text to your clipboard with OSC 52',
      keywords: 'clipboard yank osc52',
      enabled: hasAssistantText,
      run: copyLastReply,
    },
    {
      id: 'copy-url',
      label: 'Copy launch URL',
      description: 'Opens this DSH in a browser or a second mirror. Treat it like a password',
      keywords: 'browser web address link token share clipboard',
      enabled: true,
      run: () => copyText(launchUrl, 'Copied the launch URL. It gives full access to this DSH, so keep it private.'),
    },
    {
      id: 'cancel',
      label: 'Cancel active DSH turn',
      description: 'Ask DSH to stop the turn; queued prompts are kept',
      shortcut: 'ctrl+c',
      keywords: 'abort stop interrupt',
      enabled: canCancel,
      run: () => controller.cancelActive(),
    },
    {
      id: 'reconnect',
      label: 'Reconnect to DSH',
      description: 'Authenticate a fresh API peer and reload the active session',
      keywords: 'retry auth refresh connection',
      enabled: true,
      run: () => controller.retry(),
    },
    {
      id: 'help',
      label: 'Keyboard shortcuts & protocol help',
      description: 'What every key does and why this is a pure proxy',
      keywords: 'keys docs about',
      enabled: true,
      run: () => openModal('help'),
    },
    {
      id: 'quit',
      label: 'Quit mirror',
      description: ownsHost
        ? 'Close the mirror and stop the DSH it started'
        : 'Close the terminal mirror; DSH keeps running',
      keywords: 'exit close',
      enabled: true,
      run: quit,
    },
  ]

  const filteredCommands = useMemo(
    () => filterCommands(commands, modal === 'palette' ? query : ''),
    [commands, modal, query],
  )
  const filteredSessions = useMemo(
    () =>
      filterSessions(
        browsableSessions(state.sessions, state.showSubagents, state.activeSessionId),
        modal === 'sessions' ? query : '',
        state.activeSessionId,
        state.snapshot,
      ),
    [
      state.sessions,
      state.showSubagents,
      state.activeSessionId,
      state.snapshot?.title,
      state.snapshot?.sessionId,
      modal,
      query,
    ],
  )
  const paletteIndex = Math.min(selectedIndex, Math.max(0, filteredCommands.length - 1))
  const sessionIndex = Math.min(selectedIndex, Math.max(0, filteredSessions.length - 1))
  useEffect(() => {
    setSelectedIndex(0)
  }, [modal, query])

  const executeSelection = useCallback((): void => {
    if (modal === 'palette') {
      const command = filteredCommands[paletteIndex]
      if (!command) return
      if (!command.enabled) {
        controller.toast('That command is not available right now.', 'info')
        return
      }
      closeModal()
      void command.run()
      return
    }
    if (modal === 'sessions') {
      const session = filteredSessions[sessionIndex]
      if (session) openSession(session.sessionId)
    }
  }, [closeModal, controller, filteredCommands, filteredSessions, modal, openSession, paletteIndex, sessionIndex])

  useKeyboard((key) => {
    if (key.eventType === 'release') return
    const name = key.name
    const ctrl = key.ctrl
    const consume = (): void => {
      key.preventDefault()
      key.stopPropagation()
    }

    if (modal === 'help') {
      consume()
      closeModal()
      return
    }

    if (ctrl && name === 'c') {
      consume()
      handleCtrlC()
      return
    }

    if (modal === 'palette' || modal === 'sessions') {
      const length = modal === 'palette' ? filteredCommands.length : filteredSessions.length
      if (name === 'escape') {
        consume()
        closeModal()
        return
      }
      if (name === 'up' || (ctrl && name === 'p')) {
        consume()
        setSelectedIndex((index) => (length === 0 ? 0 : (Math.min(index, length - 1) - 1 + length) % length))
        return
      }
      if (name === 'down' || (ctrl && name === 'n')) {
        consume()
        setSelectedIndex((index) => (length === 0 ? 0 : (Math.min(index, length - 1) + 1) % length))
        return
      }
      if (name === 'return' || name === 'kpenter') {
        consume()
        executeSelection()
        return
      }
      // Let the focused filter input receive all other keys. Ctrl shortcuts not handled above are ignored here.
      return
    }

    if (ctrl && name === 'p') {
      consume()
      openModal('palette')
      return
    }
    if ((ctrl && name === 'b') || name === 'tab') {
      consume()
      browseSessions()
      return
    }
    if (ctrl && name === 'r') {
      consume()
      void controller.refresh()
      return
    }
    if (ctrl && name === 'o') {
      consume()
      void controller.loadOlder()
      return
    }
    if (ctrl && name === 't') {
      consume()
      controller.toggleReasoning()
      return
    }
    if (ctrl && name === 'e') {
      consume()
      controller.toggleVerboseTools()
      return
    }
    if (ctrl && name === 'g') {
      consume()
      jumpToLatest()
      return
    }

    if (sidebarFocused) {
      if (name === 'escape') {
        consume()
        setSidebarFocused(false)
        return
      }
      // The Select renderable owns arrows and Enter while focused. Let its events through unchanged.
      return
    }

    if (state.fatal) {
      if (name === 'return' || name === 'kpenter') {
        consume()
        void controller.retry()
      }
      return
    }

    if (name === 'pageup') {
      consume()
      scrollRef.current?.scrollBy(-0.85, 'viewport')
      return
    }
    if (name === 'pagedown') {
      consume()
      scrollRef.current?.scrollBy(0.85, 'viewport')
      return
    }
  })

  const handleSubmit = useCallback(
    async (text: string): Promise<ComposerResult> => {
      const result = await controller.sendPrompt(text, state.promptMode)
      return { ok: result.ok, ...(result.error ? { error: result.error } : {}) }
    },
    [controller, state.promptMode],
  )

  const sidebar = showSidebar ? (
    <Sidebar state={state} width={sidebarWidth} focused={sidebarFocused && modal === null} onSelect={openSession} />
  ) : null

  const modalView =
    modal === 'palette' ? (
      <CommandPalette
        commands={filteredCommands}
        query={query}
        selectedIndex={paletteIndex}
        maxRows={modalMaxRows}
        onQueryChange={setQuery}
      />
    ) : modal === 'sessions' ? (
      <SessionPicker
        sessions={filteredSessions}
        snapshot={state.snapshot}
        activeSessionId={state.activeSessionId}
        query={query}
        selectedIndex={sessionIndex}
        maxRows={modalMaxRows}
        width={chatWidth}
        onQueryChange={setQuery}
        onSelect={openSession}
      />
    ) : modal === 'help' ? (
      <Help compact={height < 28} ownsHost={ownsHost} />
    ) : null

  const latestToast: Toast | undefined = state.toasts[state.toasts.length - 1]

  const chatBody = state.fatal ? (
    <ErrorView state={state} host={hostText} onRetry={() => void controller.retry()} />
  ) : state.activeSessionId === null || snapshot === null ? (
    state.phase === 'starting' || (state.phase === 'reconnecting' && state.sessions.length === 0) ? (
      <box flexDirection="column" flexGrow={1} alignItems="center" justifyContent="center">
        <text fg={state.phase === 'reconnecting' ? c.yellow : c.cyan}>
          <strong>{state.phase === 'reconnecting' ? '◌ Reconnecting to DSH…' : '◆ Connecting to DSH…'}</strong>
        </text>
        <text fg={c.muted}>{state.error ?? hostText}</text>
      </box>
    ) : (
      <Welcome host={hostText} width={transcriptWidth} hasSessions={state.sessions.length > 0} />
    )
  ) : (
    <>
      {state.phase === 'reconnecting' && (
        <box height={1} flexShrink={0} backgroundColor="#241d10" paddingLeft={2}>
          <text fg={c.yellow}>
            ◌ {state.error ?? 'Reconnecting to DSH…'} The transcript will refresh when the connection returns.
          </text>
        </box>
      )}
      <scrollbox
        ref={scrollRef}
        focused={false}
        stickyScroll
        stickyStart="bottom"
        style={{ flexGrow: 1, minHeight: 0, paddingLeft: 2, paddingRight: 2, paddingTop: 1 }}
        scrollbarOptions={{
          showArrows: false,
          trackOptions: { foregroundColor: c.borderFocus, backgroundColor: c.bg },
        }}
      >
        <TimelineView
          items={snapshot.items}
          streaming={snapshot.streaming}
          showReasoning={state.showReasoning}
          verboseTools={state.verboseTools}
          model={snapshot.model}
          loaded={snapshot.loaded}
          width={transcriptWidth}
        />
      </scrollbox>
      <Composer
        snapshot={snapshot}
        phase={state.phase}
        readOnly={state.readOnly}
        promptMode={state.promptMode}
        focused={!sidebarFocused && modal === null && state.phase !== 'error'}
        width={chatWidth}
        onSubmit={handleSubmit}
      />
    </>
  )

  let footerLeft = 'enter send · shift+enter newline · ctrl+p menu · ctrl+b sessions'
  let footerRight = ''
  if (modal === 'palette' || modal === 'sessions') {
    footerLeft = '↑↓ navigate · enter select · esc close'
  } else if (modal === 'help') {
    footerLeft = 'any key closes help'
  } else if (sidebarFocused) {
    footerLeft = '↑↓ browse sessions · enter open · esc back'
  } else if (state.fatal) {
    footerLeft = 'enter retry · ctrl+p menu · ctrl+c twice quit'
  } else if (width < 112) {
    footerLeft = 'ctrl+p menu · ctrl+b sessions · ctrl+c quit'
  } else if (state.readOnly) {
    footerLeft = 'read-only mirror · ctrl+p menu · ctrl+b sessions · ctrl+o older · ctrl+g latest'
  } else {
    footerLeft = 'enter send · shift+enter newline · ctrl+p menu · ctrl+b sessions · ctrl+o older · ctrl+g latest'
  }
  if (!modal && !state.fatal) {
    const bits: string[] = []
    if (state.snapshot?.agentPreset) bits.push(`preset ${state.snapshot.agentPreset}`)
    const used = state.snapshot?.contextPressure?.projectedTokens ?? state.snapshot?.contextPressure?.pressureTokens
    const windowSize = state.snapshot?.contextPressure?.contextWindow
    if (used !== undefined) bits.push(`ctx ${formatTokens(used)}${windowSize ? `/${formatTokens(windowSize)}` : ''}`)
    if (state.snapshot?.tokenUsage?.outputTokens !== undefined)
      bits.push(`${formatTokens(state.snapshot.tokenUsage.outputTokens)} out`)
    if (state.snapshot?.cwd && showSidebar === false) bits.push(shortenHome(state.snapshot.cwd))
    footerRight = bits.join(' · ')
  }

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={c.bg}>
      <Header state={state} host={hostText} width={width} />
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        {sidebar}
        {modalView && (
          <box flexDirection="column" flexGrow={1} minWidth={0} minHeight={0}>
            {modalView}
          </box>
        )}
        {/* Hidden, not removed, so that a half-written message is still there when the dialog closes. */}
        <box flexDirection="column" flexGrow={1} minWidth={0} minHeight={0} visible={modalView === null}>
          {chatBody}
        </box>
      </box>
      {latestToast && (
        <box height={1} flexShrink={0} paddingLeft={2} paddingRight={2} backgroundColor={c.bgAlt}>
          <ToastLine toast={latestToast} />
        </box>
      )}
      <box
        height={1}
        flexShrink={0}
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={c.panelAlt}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={c.dim}>{footerLeft}</text>
        {footerRight && width >= 100 ? <text fg={c.dim}>{footerRight}</text> : null}
      </box>
    </box>
  )
}

function ToastLine({ toast }: { toast: Toast }) {
  const c = useTheme()
  const color =
    toast.tone === 'error' ? c.red : toast.tone === 'warning' ? c.yellow : toast.tone === 'success' ? c.green : c.cyan
  return (
    <text fg={color}>
      ● <span fg={c.muted}>{toast.text}</span>
    </text>
  )
}

/** Public root: resolves the theme and owns the syntax style's lifetime. */
export function App({ theme, ...app }: AppProps) {
  const renderer = useRenderer()
  const resolved = useMemo(() => resolveTheme(theme), [theme])
  const syntax = useMemo(() => makeSyntaxStyle(resolved, renderer), [resolved, renderer])
  useEffect(() => () => syntax?.destroy(), [syntax])
  return (
    <ThemeContext.Provider value={resolved}>
      <SyntaxStyleContext.Provider value={syntax}>
        <MirrorApp {...app} />
      </SyntaxStyleContext.Provider>
    </ThemeContext.Provider>
  )
}

export type { MirrorUiState, TimelineItem, effectivePromptMode }
