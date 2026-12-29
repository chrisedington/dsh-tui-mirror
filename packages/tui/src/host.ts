import { spawn, type ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { redactTokens } from '@dsh-mirror/core'

/**
 * Lifecycle of a DSH Web Host that this mirror started itself.
 *
 * - starting: spawned, launch URL not printed yet. Leaves on the URL, an exit, a timeout, or a stop.
 * - ready:    launch URL known. Leaves on a stop or an exit.
 * - stopping: asked to exit. Always leaves, because a SIGKILL follows the grace period.
 * - stopped / crashed: the process is gone.
 */
export type HostState = 'starting' | 'ready' | 'stopping' | 'stopped' | 'crashed'
export type HostEvent = 'announced' | 'stop' | 'exited'

const TRANSITIONS: Record<HostState, Partial<Record<HostEvent, HostState>>> = {
  starting: { announced: 'ready', stop: 'stopping', exited: 'crashed' },
  ready: { stop: 'stopping', exited: 'crashed' },
  stopping: { exited: 'stopped' },
  stopped: {},
  crashed: {},
}

/** The only place a host changes state. Events that do not apply leave the state unchanged. */
export function nextHostState(state: HostState, event: HostEvent): HostState {
  return TRANSITIONS[state][event] ?? state
}

export class DshHostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DshHostError'
  }
}

export interface DshHostOptions {
  /** DSH uses its working directory as the default workspace. */
  cwd: string
  port?: string
  openBrowser?: boolean
  /** Test seam: the program and leading arguments that run DSH, started in `cwd`. */
  command?: readonly [string, ...string[]]
  startTimeoutMs?: number
  stopGraceMs?: number
}

/** Starts DSH in the workspace, which is `$1`. The remaining arguments are DSH's own. */
const START_IN_WORKSPACE = 'cd -- "$1" && shift && exec dsh "$@"'
/** Generous: the first run downloads DSH and its dependencies. */
const START_TIMEOUT_MS = 5 * 60_000
const STOP_GRACE_MS = 8000
const STOP_POLL_MS = 50
const LOG_LINES = 200
const SHOWN_LOG_LINES = 12

export interface DshCommand {
  program: string
  args: string[]
  cwd: string
}

/**
 * How to run `dsh web` in the workspace.
 *
 * npx itself runs in the home directory. In the workspace it would obey that project's `.npmrc` and
 * `node_modules`, so opening an untrusted checkout could run a program that only claims to be DSH.
 * `-y` is there because nobody can answer npx's install question while its input is closed.
 */
export function dshCommand(options: DshHostOptions): DshCommand {
  const flags = [
    ...(options.openBrowser ? [] : ['--no-open']),
    ...(options.port === undefined ? [] : ['--port', options.port]),
  ]
  if (options.command) {
    const [program, ...args] = options.command
    return { program, args: [...args, ...flags], cwd: options.cwd }
  }
  return {
    program: 'npx',
    args: [
      '-y',
      '--package=@deepseek-ai/dsh',
      '--',
      'sh',
      '-c',
      START_IN_WORKSPACE,
      'sh',
      options.cwd,
      'web',
      ...flags,
    ],
    cwd: homedir(),
  }
}

/** Read the launch URL out of a `dsh web: http://…/?token=…` startup line. */
export function parseLaunchLine(line: string): string | null {
  const candidate = /^dsh web:\s+(https?:\/\/\S+)\s*$/.exec(line)?.[1]
  if (!candidate) return null
  return URL.canParse(candidate) && new URL(candidate).searchParams.get('token') ? candidate : null
}

/** Turn DSH's own output into something a person can act on. */
export function describeStartFailure(log: readonly string[], exit: string): string {
  const conflict = /EADDRINUSE.*?:(\d+)\s*$/m.exec(log.join('\n'))
  if (conflict) {
    return [
      `Port ${conflict[1]} is already in use, most likely by a DSH that is already running.`,
      "  Follow that one:    dsh-mirror --url '<its dsh web: URL>'",
      '                      (in a mirror that started DSH: ctrl+p → Copy launch URL)',
      '  Or start another:   dsh-mirror --port 0',
    ].join('\n')
  }
  const shown = log.filter((line) => line.trim()).slice(0, SHOWN_LOG_LINES)
  return [`DSH could not start (${exit}).`, ...shown.map((line) => `  ${line}`)].join('\n')
}

/**
 * A terminal multiplexer may start this mirror by absolute path, without the shell setup that puts
 * a version-managed Node on PATH. Its npx lives beside the runtime that is already running.
 */
function environmentWithRuntime(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: [process.env.PATH, dirname(process.execPath)].filter(Boolean).join(delimiter) }
}

/** A `dsh web` process owned by this mirror, from spawn to exit. */
export class DshHostProcess {
  private current: HostState = 'starting'
  private child: ChildProcess | null = null
  private exited: Promise<void> = Promise.resolve()
  private stopping: Promise<void> | null = null
  private readonly log: string[] = []
  private readonly crashListeners = new Set<(message: string) => void>()

  constructor(private readonly options: DshHostOptions) {}

  get state(): HostState {
    return this.current
  }

  /** Called when DSH exits by itself after it was ready. */
  onCrash(listener: (message: string) => void): void {
    this.crashListeners.add(listener)
  }

  /** Spawn DSH and resolve with its launch URL. The URL is a secret: never log it. */
  start(): Promise<string> {
    if (this.child) throw new DshHostError('This DSH host was already started.')
    if (process.platform === 'win32') {
      return Promise.reject(
        new DshHostError('Starting DSH is not supported on Windows yet. Run `dsh web` and pass its URL with --url.'),
      )
    }
    const { program, args, cwd } = dshCommand(this.options)
    // A process group of its own lets stop() see and, if it must, kill everything npx started.
    const child = spawn(program, args, {
      cwd,
      env: environmentWithRuntime(),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.child = child

    return new Promise<string>((resolve, reject) => {
      const timeoutMs = this.options.startTimeoutMs ?? START_TIMEOUT_MS
      const timer = setTimeout(() => {
        reject(new DshHostError(`DSH did not print its address within ${Math.round(timeoutMs / 1000)}s.`))
        void this.stop()
      }, timeoutMs)

      const onLine = (line: string): void => {
        const url = this.current === 'starting' ? parseLaunchLine(line) : null
        this.remember(line)
        if (!url) return
        clearTimeout(timer)
        this.current = nextHostState(this.current, 'announced')
        resolve(url)
      }
      this.readLines(child.stdout, onLine)
      this.readLines(child.stderr, onLine)

      this.exited = new Promise<void>((done) => {
        const finish = (failure: string, describe: (failure: string) => string): void => {
          clearTimeout(timer)
          const before = this.current
          this.current = nextHostState(before, 'exited')
          done()
          if (before === 'starting') reject(new DshHostError(describe(failure)))
          else if (before === 'stopping') reject(new DshHostError('DSH was stopped before it was ready.'))
          else if (before === 'ready') {
            for (const listener of this.crashListeners) listener(`DSH stopped by itself (${failure}).`)
          }
        }
        const describeExit = (code: number | null, signal: NodeJS.Signals | null): string =>
          signal ? `signal ${signal}` : `exit code ${code}`
        child.once('error', (error: NodeJS.ErrnoException) => {
          finish(error.message, () =>
            error.code === 'ENOENT'
              ? `Could not run \`${program}\`. Check that Node.js is installed, or pass a running DSH with --url.`
              : `Could not run \`${program}\`: ${error.message}`,
          )
        })
        child.once('exit', (code, signal) => {
          // While starting, wait for `close` so DSH's explanation has been read before it is reported.
          if (this.current !== 'starting') finish(describeExit(code, signal), String)
        })
        child.once('close', (code, signal) => {
          finish(describeExit(code, signal), (exit) => describeStartFailure(this.log, exit))
        })
      })
    })
  }

  /** Ask DSH to shut down cleanly, then force it. Resolves when every process it started is gone. */
  async stop(): Promise<void> {
    this.current = nextHostState(this.current, 'stop')
    if (this.current !== 'stopping' || !this.child) return
    this.stopping ??= this.shutDown(this.child)
    await this.stopping
  }

  /** Last resort for a process `exit` handler, where nothing asynchronous can run. */
  terminateSync(): void {
    if (this.current === 'starting' || this.current === 'ready') this.child?.kill('SIGTERM')
  }

  private async shutDown(child: ChildProcess): Promise<void> {
    // Signal npx only. It forwards the signal, and DSH treats a second one as "skip cleanup, exit now".
    child.kill('SIGTERM')
    const deadline = Date.now() + (this.options.stopGraceMs ?? STOP_GRACE_MS)
    while (this.signalGroup(child, 0) && Date.now() < deadline) await delay(STOP_POLL_MS)
    this.signalGroup(child, 'SIGKILL')
    await this.exited
  }

  /** Returns false once no process is left in the group. */
  private signalGroup(child: ChildProcess, signal: NodeJS.Signals | 0): boolean {
    if (child.pid === undefined) return false
    try {
      process.kill(-child.pid, signal)
      return true
    } catch {
      return false
    }
  }

  private remember(line: string): void {
    this.log.push(redactTokens(line))
    if (this.log.length > LOG_LINES) this.log.shift()
  }

  private readLines(stream: NodeJS.ReadableStream | null, onLine: (line: string) => void): void {
    let pending = ''
    stream?.setEncoding('utf8')
    stream?.on('data', (chunk: string) => {
      const lines = (pending + chunk).split(/\r?\n/)
      pending = lines.pop() ?? ''
      for (const line of lines) onLine(line)
    })
    stream?.on('end', () => {
      if (pending) onLine(pending)
    })
  }
}
