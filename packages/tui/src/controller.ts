import { randomUUID } from 'node:crypto'
import {
  DshAuthError,
  DshDisconnectedError,
  DshError,
  DshRemoteError,
  SessionModel,
  sessionAddressOf,
  type DshClient,
  type PromptMode,
  type SessionListItem,
  type SessionSummary,
  type SessionViewSnapshot,
} from '@dsh-mirror/core'
import { displaySessionTitle } from './format.ts'

export type ConnectionPhase = 'starting' | 'connected' | 'reconnecting' | 'error'

export interface Toast {
  id: number
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
}

export interface MirrorUiState {
  phase: ConnectionPhase
  error?: string
  fatal: boolean
  sessions: SessionListItem[]
  activeSessionId: string | null
  snapshot: SessionViewSnapshot | null
  reading: boolean
  loadingOlder: boolean
  refreshing: boolean
  readOnly: boolean
  showReasoning: boolean
  verboseTools: boolean
  showSubagents: boolean
  promptMode: PromptMode
  toasts: Toast[]
}

export interface MirrorControllerOptions {
  readOnly?: boolean
  sessionRef?: string
  cwd?: string
  showReasoning?: boolean
  verboseTools?: boolean
  showSubagents?: boolean
  sessionPollMs?: number
}

export interface SendResult {
  ok: boolean
  error?: string
  mode?: PromptMode
}

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000] as const

function describeError(error: unknown): string {
  if (error instanceof DshError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}

function isAuthFailure(error: unknown): error is DshAuthError {
  return error instanceof DshAuthError
}

function isConfigFailure(error: unknown): boolean {
  return error instanceof DshError && error.code === 'DSH_CONFIG'
}

function isRecoverable(error: unknown): boolean {
  return error instanceof DshDisconnectedError || (error instanceof DshError && error.code === 'DSH_DISCONNECTED')
}

/** The effective mode DSH receives: steering only makes sense while a turn is running. */
export function effectivePromptMode(snapshot: SessionViewSnapshot | null, preferred: PromptMode): PromptMode {
  return snapshot?.running && preferred === 'steer' ? 'steer' : 'queue'
}

/**
 * Framework-agnostic TUI controller. It coordinates transport lifecycle,
 * session selection, follow reconnection, prompt forwarding, and reversible
 * view preferences. All UI state is exposed through immutable snapshots.
 */
export class MirrorController {
  private state: MirrorUiState
  private readonly listeners = new Set<() => void>()
  private model: SessionModel | null = null
  private unsubscribeModel: (() => void) | null = null
  private followAbort: AbortController | null = null
  private followToken = 0
  private stopping = false
  private started = false
  private initialized = false
  private recovery: Promise<boolean> | null = null
  private refreshPromise: Promise<void> | null = null
  private readonly pendingSleeps = new Set<{ timer: ReturnType<typeof setTimeout>; resolve: (v: boolean) => void }>()
  private readonly toastTimers = new Map<number, ReturnType<typeof setTimeout>>()
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private toastSeq = 0
  private options: MirrorControllerOptions

  constructor(
    private readonly client: DshClient,
    options: MirrorControllerOptions = {},
  ) {
    this.options = { ...options }
    this.state = {
      phase: 'starting',
      fatal: false,
      sessions: [],
      activeSessionId: null,
      snapshot: null,
      reading: false,
      loadingOlder: false,
      refreshing: false,
      readOnly: options.readOnly ?? false,
      showReasoning: options.showReasoning ?? true,
      verboseTools: options.verboseTools ?? false,
      showSubagents: options.showSubagents ?? false,
      promptMode: 'queue',
      toasts: [],
    }
    this.client.onDisconnect(() => {
      if (this.stopping || this.state.phase !== 'connected') return
      this.setState({ phase: 'reconnecting', error: 'Connection to DSH was lost. Reconnecting…', reading: false })
      if (this.followAbort === null) void this.recoverFromDisconnect()
    })
  }

  readonly getSnapshot = (): MirrorUiState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The model for the active session, if one is selected. */
  get activeModel(): SessionModel | null {
    return this.model
  }

  private setState(patch: Partial<MirrorUiState>): void {
    this.state = { ...this.state, ...patch }
    const current = Array.from(this.listeners)
    for (const listener of current) listener()
  }

  private setFatal(message: string): void {
    this.setState({ phase: 'error', fatal: true, error: message, reading: false })
  }

  /** Start connecting, load sessions, and follow the initial session. Safe to call again after an error. */
  async start(): Promise<void> {
    if (this.started) {
      await this.retry()
      return
    }
    this.started = true
    this.stopping = false
    await this.bootstrap()
  }

  private async bootstrap(): Promise<void> {
    this.setState({ phase: 'starting', fatal: false, error: undefined })
    const connected = await this.connectWithRetry()
    if (!connected || this.stopping) return
    await this.refreshSessions({ silent: true })
    if (this.stopping || this.state.fatal) return
    if (this.state.phase !== 'connected') this.setState({ phase: 'connected', error: undefined })
    this.startAutoRefresh()
    const ref = this.options.sessionRef
    this.options = { ...this.options, sessionRef: undefined }
    this.selectInitialSession(ref)
    this.initialized = true
  }

  private async connectWithRetry(): Promise<boolean> {
    let attempt = 0
    while (!this.stopping) {
      try {
        await this.client.connect()
        return true
      } catch (error) {
        if (isAuthFailure(error) || isConfigFailure(error)) {
          this.setFatal(describeError(error))
          return false
        }
        this.setState({
          phase: 'reconnecting',
          error: `Trying to reach DSH at ${this.client.target.displayUrl}…`,
          reading: false,
        })
        const waited = await this.sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 8000)
        attempt += 1
        if (!waited) return false
      }
    }
    return false
  }

  /** Close stale state and authenticate a fresh API peer. Deduplicated across callers. */
  private recoverConnection(): Promise<boolean> {
    if (this.recovery) return this.recovery
    this.recovery = (async (): Promise<boolean> => {
      let attempt = 0
      while (!this.stopping) {
        try {
          await this.client.reconnect()
          return true
        } catch (error) {
          if (isAuthFailure(error) || isConfigFailure(error)) {
            this.setFatal(describeError(error))
            return false
          }
          this.setState({ phase: 'reconnecting', error: 'Connection to DSH was lost. Reconnecting…', reading: false })
          const waited = await this.sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 8000)
          attempt += 1
          if (!waited) return false
        }
      }
      return false
    })().finally(() => {
      this.recovery = null
    })
    return this.recovery
  }

  private async recoverFromDisconnect(): Promise<void> {
    const ok = await this.recoverConnection()
    if (!ok || this.stopping) return
    this.setState({ phase: 'connected', error: undefined })
    await this.refreshSessions({ silent: true })
    if (this.state.activeSessionId === null) this.selectInitialSession()
    else {
      const active = this.state.sessions.find((item) => item.sessionId === this.state.activeSessionId)
      if (active && !this.followAbort) this.startFollowing(active, this.state.activeSessionId)
    }
  }

  private async refreshSessions(options: { silent?: boolean } = {}): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise
    this.refreshPromise = this.doRefreshSessions(options).finally(() => {
      this.refreshPromise = null
    })
    return this.refreshPromise
  }

  private async doRefreshSessions(options: { silent?: boolean }): Promise<void> {
    if (!options.silent) this.setState({ refreshing: true })
    try {
      let lastError: unknown
      for (let attempt = 0; attempt < 2 && !this.stopping; attempt += 1) {
        try {
          const items = await this.client.listSessions()
          this.applySessionList(items)
          if (this.state.phase === 'reconnecting' && this.client.connected) {
            this.setState({ phase: 'connected', error: undefined, fatal: false })
          }
          return
        } catch (error) {
          lastError = error
          if (isAuthFailure(error)) {
            this.setFatal(describeError(error))
            return
          }
          if (attempt === 0 && isRecoverable(error)) {
            this.setState({ phase: 'reconnecting', error: 'Connection to DSH was lost. Reconnecting…', reading: false })
            const ok = await this.recoverConnection()
            if (ok && !this.stopping) continue
            return
          }
          break
        }
      }
      if (!this.stopping && lastError !== undefined && !options.silent) this.toast(describeError(lastError), 'error')
    } finally {
      if (!options.silent) this.setState({ refreshing: false })
    }
  }

  private applySessionList(items: SessionListItem[]): void {
    const activeId = this.state.activeSessionId
    const activeRow = activeId ? items.find((item) => item.sessionId === activeId) : undefined
    if (activeRow?.title && this.model && this.model.getSnapshot().title !== activeRow.title) {
      this.model.setTitle(activeRow.title)
    }
    this.setState({ sessions: items })
    if (!this.initialized || this.stopping) return
    if (activeId === null && items.length > 0) {
      this.selectInitialSession()
    } else if (activeId !== null && !items.some((item) => item.sessionId === activeId)) {
      // The session was deleted or became unavailable while we were mirroring it.
      this.stopFollowing()
      this.setState({ activeSessionId: null, snapshot: null, reading: false, loadingOlder: false })
      this.toast('The active session is no longer available in DSH.', 'warning')
      this.selectInitialSession()
    }
  }

  private startAutoRefresh(): void {
    if (this.pollTimer) return
    const interval = this.options.sessionPollMs ?? 15_000
    if (interval <= 0) return
    this.pollTimer = setInterval(() => {
      if (this.stopping || this.state.phase !== 'connected' || this.refreshPromise) return
      void this.refreshSessions({ silent: true })
    }, interval)
    this.pollTimer.unref?.()
  }

  private pickInitialSession(ref: string | undefined): SessionListItem | null {
    const sessions = this.state.sessions
    if (sessions.length === 0) return null
    if (ref) {
      const needle = ref.trim()
      const exact = sessions.find((item) => item.sessionId === needle)
      if (exact) return exact
      const byPrefix = sessions.filter((item) =>
        item.sessionId.replace(/^session-/, '').startsWith(needle.replace(/^session-/, '')),
      )
      if (byPrefix.length > 0) return byPrefix[0] ?? null
      const lowered = needle.toLowerCase()
      const byTitle = sessions.find((item) => item.title?.toLowerCase().includes(lowered))
      if (byTitle) return byTitle
      this.toast(`No session matched “${ref}”. Opening the most recent session instead.`, 'warning')
    }
    const topLevel = sessions.filter((item) => item.origin !== 'subagent')
    const sameDirectory = this.options.cwd ? topLevel.find((item) => item.cwd === this.options.cwd) : undefined
    return sameDirectory ?? topLevel[0] ?? sessions[0] ?? null
  }

  selectInitialSession(ref?: string): void {
    const target = this.pickInitialSession(ref)
    if (!target) {
      this.setState({ activeSessionId: null, snapshot: null, reading: false })
      return
    }
    this.selectSession(target.sessionId)
  }

  /** Follow an existing DSH session. Creates a fresh model so snapshot windows never leak between sessions. */
  selectSession(sessionId: string): void {
    const summary = this.state.sessions.find((item) => item.sessionId === sessionId)
    if (!summary) {
      this.toast('That session is no longer in the DSH session list.', 'warning')
      return
    }
    if (
      this.state.activeSessionId === sessionId &&
      this.followAbort &&
      !this.followAbort.signal.aborted &&
      this.state.reading
    )
      return
    this.startFollowing(summary, sessionId)
  }

  private startFollowing(summary: SessionSummary & Partial<SessionListItem>, sessionId: string): void {
    this.stopFollowing()
    const model = new SessionModel({
      sessionId,
      address: sessionAddressOf(summary),
      title: summary.title,
      cwd: summary.cwd,
      running: summary.running,
      projectionValues: summary.projectionValues,
    })
    this.model = model
    this.unsubscribeModel = model.subscribe(() => this.onModelUpdate(model))
    const abort = new AbortController()
    this.followAbort = abort
    const token = this.followToken
    this.setState({
      activeSessionId: sessionId,
      snapshot: model.getSnapshot(),
      reading: true,
      loadingOlder: false,
    })
    void this.followLoop(summary, model, token, abort.signal)
  }

  private stopFollowing(): void {
    this.followToken += 1
    this.followAbort?.abort()
    this.followAbort = null
    this.unsubscribeModel?.()
    this.unsubscribeModel = null
    this.model = null
  }

  private onModelUpdate(model: SessionModel): void {
    if (this.model !== model) return
    const snapshot = model.getSnapshot()
    let sessions = this.state.sessions
    const activeId = this.state.activeSessionId
    if (activeId) {
      const index = sessions.findIndex((item) => item.sessionId === activeId)
      const current = index >= 0 ? sessions[index] : undefined
      if (current) {
        const title = snapshot.title || current.title
        const running = snapshot.running
        if (current.running !== running || current.title !== title) {
          sessions = [...sessions]
          sessions[index] = {
            ...current,
            running,
            ...(title ? { title } : {}),
          }
        }
      }
    }
    this.setState({ snapshot, ...(sessions !== this.state.sessions ? { sessions } : {}) })
  }

  private async followLoop(
    session: SessionSummary & Partial<SessionListItem>,
    model: SessionModel,
    token: number,
    signal: AbortSignal,
  ): Promise<void> {
    const current = (): boolean =>
      !this.stopping && !signal.aborted && token === this.followToken && this.model === model
    while (current()) {
      let gotSnapshot = false
      try {
        if (!this.client.connected) throw new DshDisconnectedError('The live DSH connection is not open.')
        const frames = this.client.follow(sessionAddressOf(session), {}, signal)
        for await (const frame of frames) {
          if (!current()) return
          if (frame.type === 'snapshot') {
            gotSnapshot = true
            this.setState({ phase: 'connected', error: undefined, reading: true, fatal: false })
            void this.syncPassiveState(session, model, current)
          }
          model.applyFrame(frame)
        }
        if (!current()) return
        if (gotSnapshot) throw new DshDisconnectedError('DSH ended the session stream.')
      } catch (error) {
        if (!current()) return
        if (isAuthFailure(error) || isConfigFailure(error)) {
          this.setFatal(describeError(error))
          return
        }
        if (error instanceof DshRemoteError) {
          this.setState({ reading: false })
          this.toast(describeError(error), 'error')
          return
        }
        this.setState({
          phase: 'reconnecting',
          error: 'Connection to DSH was lost. Reconnecting…',
          reading: false,
        })
        const ok = await this.recoverConnection()
        if (!ok || !current()) return
        // Loop and reopen follow with a fresh snapshot. Phase returns to connected on that snapshot.
      }
    }
  }

  private async syncPassiveState(session: SessionSummary, model: SessionModel, current: () => boolean): Promise<void> {
    if (session.origin === 'subagent') return
    try {
      const state = await this.client.getState(session.sessionId)
      if (current()) model.applyPassiveState(state)
    } catch {
      // Passive state is best-effort; the follow stream owns error reporting and reconnect.
    }
  }

  /** Reload the session list. Never changes the active session. */
  async refresh(): Promise<void> {
    await this.refreshSessions()
  }

  /** Send a prompt through DSH's normal prompt endpoint. Returns a receipt-like result. */
  async sendPrompt(text: string, preferredMode: PromptMode): Promise<SendResult> {
    if (this.state.readOnly)
      return { ok: false, error: 'Read-only mode is on. Disable it in the command palette to send prompts.' }
    const snapshot = this.model?.getSnapshot()
    const address = snapshot?.address
    if (!address) return { ok: false, error: 'No session is selected.' }
    if (address.kind !== 'session')
      return { ok: false, error: 'Subagent sessions are read-only. Select their parent session to send prompts.' }
    if (!this.client.connected) return { ok: false, error: 'Not connected to DSH yet.' }
    const trimmed = text.replace(/\s+$/, '').replace(/^\s+/, '')
    if (!trimmed.trim()) return { ok: false, error: 'Write a prompt first.' }
    const mode = effectivePromptMode(snapshot, preferredMode)
    const requestId = randomUUID()
    this.model?.addPendingPrompt(trimmed, requestId)
    try {
      await this.client.prompt(address.sessionId, trimmed, { mode, requestId })
      if (this.model && this.model.getSnapshot().sessionId === address.sessionId)
        this.model.markPromptAccepted(requestId)
      return { ok: true, mode }
    } catch (error) {
      if (this.model && this.model.getSnapshot().sessionId === address.sessionId)
        this.model.removePendingPrompt(requestId)
      this.handleActionError(error)
      return { ok: false, error: describeError(error), mode }
    }
  }

  /** Request cancellation of the active turn. */
  async cancelActive(): Promise<boolean> {
    if (this.state.readOnly) {
      this.toast('Read-only mode is on; cancellation is disabled too.', 'warning')
      return false
    }
    const snapshot = this.model?.getSnapshot()
    if (!snapshot?.sessionId || snapshot.address?.kind !== 'session') return false
    if (!snapshot.running) return false
    try {
      await this.client.cancel(snapshot.sessionId)
      this.toast('Cancellation requested.', 'info')
      return true
    } catch (error) {
      this.handleActionError(error)
      return false
    }
  }

  /** Prepend one older history page to the active session. */
  async loadOlder(): Promise<void> {
    const snapshot = this.model?.getSnapshot()
    if (!snapshot?.address || !snapshot.firstSeq || !snapshot.hasMore || this.state.loadingOlder) return
    if (this.state.loadingOlder) return
    this.setState({ loadingOlder: true })
    try {
      const page = await this.client.loadOlder(snapshot.address, snapshot.firstSeq)
      if (this.model?.getSnapshot().sessionId === snapshot.sessionId) {
        const added = this.model.prependRecords(page.records, page.hasMore)
        this.toast(
          added > 0
            ? `Loaded ${added} older item${added === 1 ? '' : 's'}.`
            : page.hasMore
              ? 'Older page contained no new displayable items.'
              : 'Reached the start of this session.',
          'info',
        )
      }
    } catch (error) {
      this.handleActionError(error)
    } finally {
      this.setState({ loadingOlder: false })
    }
  }

  private handleActionError(error: unknown): void {
    if (isAuthFailure(error) || isConfigFailure(error)) {
      this.setFatal(describeError(error))
      return
    }
    this.toast(describeError(error), 'error')
    if (isRecoverable(error)) {
      this.setState({ phase: 'reconnecting', error: 'Connection to DSH was lost. Reconnecting…', reading: false })
      void this.recoverAfterActionLoss()
    }
  }

  private async recoverAfterActionLoss(): Promise<void> {
    const ok = await this.recoverConnection()
    if (!ok || this.stopping) return
    const snapshot = this.model?.getSnapshot()
    const activeId = this.state.activeSessionId
    const summary = activeId ? this.state.sessions.find((item) => item.sessionId === activeId) : undefined
    if (summary) {
      // Reopen follow even if the old loop already ended; dedupe on the shared connection happens in followLoop.
      if (!this.followAbort || !this.state.reading) this.startFollowing(summary, activeId as string)
      else this.setState({ phase: 'connected', error: undefined })
    } else if (snapshot === null) {
      this.setState({ phase: 'connected', error: undefined })
    }
    await this.refreshSessions({ silent: true })
  }

  /** Retry startup/connection after an error screen. */
  async retry(): Promise<void> {
    this.stopping = false
    this.initialized = false
    this.stopFollowing()
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    this.setState({ activeSessionId: null, snapshot: null, reading: false, loadingOlder: false })
    await this.bootstrap()
  }

  // ---- Reversible view preferences ----------------------------------------

  toggleReadOnly(): void {
    this.setState({ readOnly: !this.state.readOnly })
    this.toast(
      this.state.readOnly ? 'Read-only mode on. Prompts and cancellation are disabled.' : 'Read-only mode off.',
      'info',
    )
  }

  toggleReasoning(): void {
    this.setState({ showReasoning: !this.state.showReasoning })
  }

  toggleVerboseTools(): void {
    this.setState({ verboseTools: !this.state.verboseTools })
  }

  toggleDeliveryMode(): void {
    this.setState({ promptMode: this.state.promptMode === 'queue' ? 'steer' : 'queue' })
  }

  toggleSubagents(): void {
    const showSubagents = !this.state.showSubagents
    this.setState({ showSubagents })
    const active = this.state.sessions.find((item) => item.sessionId === this.state.activeSessionId)
    if (!showSubagents && active?.origin === 'subagent') this.selectInitialSession()
  }

  // ---- Toasts --------------------------------------------------------------

  toast(text: string, tone: Toast['tone'] = 'info'): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const existing = this.state.toasts.find((item) => item.text === trimmed && item.tone === tone)
    if (existing) {
      const old = this.toastTimers.get(existing.id)
      if (old) clearTimeout(old)
      const timer = setTimeout(() => this.dismissToast(existing.id), 4500)
      timer.unref?.()
      this.toastTimers.set(existing.id, timer)
      return
    }
    const id = ++this.toastSeq
    const toast: Toast = { id, tone, text: trimmed }
    const toasts = [...this.state.toasts.slice(-2), toast]
    this.setState({ toasts })
    const timer = setTimeout(() => this.dismissToast(id), 4500)
    timer.unref?.()
    this.toastTimers.set(id, timer)
  }

  dismissToast(id: number): void {
    const timer = this.toastTimers.get(id)
    if (timer) clearTimeout(timer)
    this.toastTimers.delete(id)
    if (!this.state.toasts.some((item) => item.id === id)) return
    this.setState({ toasts: this.state.toasts.filter((item) => item.id !== id) })
  }

  // ---- Lifecycle -----------------------------------------------------------

  private sleep(ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const entry = {
        timer: setTimeout(() => {
          this.pendingSleeps.delete(entry)
          resolve(!this.stopping)
        }, ms),
        resolve,
      }
      entry.timer.unref?.()
      this.pendingSleeps.add(entry)
    })
  }

  /** Stop timers/streams and close the DSH connection. */
  stop(): void {
    this.stopping = true
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    for (const entry of this.pendingSleeps) {
      clearTimeout(entry.timer)
      entry.resolve(false)
    }
    this.pendingSleeps.clear()
    for (const timer of this.toastTimers.values()) clearTimeout(timer)
    this.toastTimers.clear()
    this.stopFollowing()
    this.client.close()
  }
}

/** Helper used by the CLI/Rex launcher to pick a title for the terminal window. */
export function activeTitle(state: MirrorUiState): string {
  const active = state.sessions.find((item) => item.sessionId === state.activeSessionId)
  return displaySessionTitle(active, state.snapshot, 60)
}
