#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { once } from 'node:events'
import { readFile, unlink } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { CliConfigError, parseCliArgs, usage, type CliOptions } from './config.ts'
import { VERSION } from './version.ts'
import type { DshHostProcess } from './host.ts'

/** OpenTUI's native renderer needs FFI, which Node has from this version. */
const MIN_NODE = [26, 4] as const
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** Report a failure and exit. In a pane that closes with its command, wait until it has been read. */
async function fail(message: string, options: { code?: number; hold?: boolean } = {}): Promise<never> {
  process.stderr.write(`dsh-mirror: ${message}\n`)
  if (options.hold && process.stdin.isTTY) {
    process.stderr.write('\nPress Enter to close.')
    process.stdin.setRawMode(false)
    process.stdin.resume()
    await once(process.stdin, 'data')
  }
  process.exit(options.code ?? 1)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function printHelp(options: CliOptions): void {
  process.stdout.write(`${usage(options.rex)}\n`)
}

function unsupportedRuntime(): string | null {
  if (process.versions.bun) return null
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
  if (major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])) return null
  return `Node ${MIN_NODE.join('.')} or newer is needed (this is ${process.versions.node}). Upgrade Node, or run it with Bun: bunx --bun dsh-tui-mirror`
}

/** Show that DSH is starting, and why it may take a while, until the returned function is called. */
function showStarting(): () => void {
  const stream = process.stderr
  if (!stream.isTTY) {
    stream.write('Starting DSH…\n')
    return () => undefined
  }
  const startedAt = Date.now()
  const draw = (): void => {
    const seconds = Math.round((Date.now() - startedAt) / 1000)
    const hint = seconds >= 5 ? ' The first run downloads it, which can take a minute.' : ''
    stream.write(`\r\x1b[2K◆ Starting DSH… ${seconds}s.${hint} Ctrl+C to stop`)
  }
  draw()
  const timer = setInterval(draw, 1000)
  return () => {
    clearInterval(timer)
    stream.write('\r\x1b[2K')
  }
}

interface OwnHost {
  host: DshHostProcess
  url: string
  /** Hand signal handling over to the caller, which must stop the host itself from then on. */
  releaseSignals: () => void
}

/** Start DSH for this mirror. Until the signals are released, an interrupt stops DSH and exits. */
async function startOwnHost(options: CliOptions): Promise<OwnHost> {
  const { DshHostProcess } = await import('./host.ts')
  const host = new DshHostProcess({ cwd: options.cwd, port: options.port, openBrowser: options.openBrowser })
  let interrupted = false
  const interrupt = (): void => {
    interrupted = true
    void host.stop().then(() => process.exit(130))
  }
  process.once('exit', () => host.terminateSync())
  for (const signal of SIGNALS) process.on(signal, interrupt)
  const clearProgress = showStarting()
  try {
    const url = await host.start()
    return {
      host,
      url,
      releaseSignals: () => {
        for (const signal of SIGNALS) process.off(signal, interrupt)
      },
    }
  } catch (error) {
    await host.stop()
    if (interrupted) process.exit(130)
    throw error
  } finally {
    clearProgress()
  }
}

async function runMirror(options: CliOptions): Promise<void> {
  const hold = options.holdOnError
  const unsupported = unsupportedRuntime()
  if (unsupported) await fail(unsupported, { hold })

  let own: OwnHost | null = null
  if (!options.url) {
    try {
      own = await startOwnHost(options)
      options.url = own.url
    } catch (error) {
      return fail(messageOf(error), { hold })
    }
  }

  const host = own?.host

  // Load the TUI stack only when actually launching the interactive mirror. This keeps
  // `--help`, `--version`, and the Rex launcher free of OpenTUI/native startup work.
  const [
    { createCliRenderer },
    { createRoot },
    { DshClient, launchUrlOf, parseDshTarget },
    { App },
    { MirrorController },
    { resolveTheme },
  ] = await Promise.all([
    import('@opentui/core'),
    import('@opentui/react'),
    import('@dsh-mirror/core'),
    import('./app.tsx'),
    import('./controller.ts'),
    import('./theme.ts'),
  ])
  let target: ReturnType<typeof parseDshTarget>
  let launchUrl: string
  try {
    target = parseDshTarget(options.url, options.token ? { token: options.token } : {})
    launchUrl = launchUrlOf(target)
  } catch (error) {
    return fail(messageOf(error), { code: 2, hold })
  }

  const client = new DshClient(target, {
    connectTimeoutMs: 10_000,
    requestTimeoutMs: 30_000,
  })
  const controller = new MirrorController(client, {
    readOnly: options.readOnly,
    sessionRef: options.sessionRef,
    cwd: options.cwd,
    showReasoning: options.showReasoning,
    verboseTools: options.verboseTools,
    showSubagents: options.showSubagents,
  })
  const theme = resolveTheme(options.theme)

  let renderer: Awaited<ReturnType<typeof createCliRenderer>>
  try {
    renderer = await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      openConsoleOnError: false,
      clearOnShutdown: true,
      backgroundColor: theme.bg,
      targetFps: 30,
    })
  } catch (error) {
    controller.stop()
    await host?.stop()
    return fail(`could not start the terminal renderer: ${messageOf(error)}`, { hold })
  }

  const root = createRoot(renderer)
  let exiting = false
  const shutdown = async (failure?: string): Promise<void> => {
    if (exiting) return
    exiting = true
    controller.stop()
    try {
      root.unmount()
    } catch {
      // The renderer may already be tearing down.
    }
    try {
      renderer.destroy()
    } catch {
      // Already destroyed.
    }
    // Let the renderer restore the terminal before anything else is printed.
    await delay(20)
    if (failure) await fail(failure, { hold })
    if (host) {
      if (process.stderr.isTTY) process.stderr.write('Stopping DSH…\n')
      await host.stop()
    }
    process.exit(0)
  }

  // The terminal may already be gone on SIGHUP; a failed write must not skip stopping DSH.
  process.stderr.on('error', () => undefined)
  own?.releaseSignals()
  for (const signal of SIGNALS) process.once(signal, () => void shutdown())
  host?.onCrash((message) => void shutdown(`${message} Your sessions are kept. Run dsh-mirror again to restart it.`))

  root.render(
    <App
      controller={controller}
      host={target.displayUrl}
      launchUrl={launchUrl}
      ownsHost={host !== undefined}
      theme={options.theme}
      onQuit={() => void shutdown()}
    />,
  )
  void controller.start()
}

async function main(): Promise<void> {
  let options: CliOptions
  try {
    options = parseCliArgs(process.argv.slice(2))
  } catch (error) {
    if (error instanceof CliConfigError) {
      process.stderr.write(`dsh-mirror: ${error.message}\n\n${usage()}\n`)
      process.exit(2)
    }
    throw error
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`)
    return
  }
  if (options.help) {
    printHelp(options)
    return
  }
  if (options.rex) {
    const { runRexCommand } = await import('./rex.ts')
    const code = await runRexCommand(options)
    process.exit(code)
  }
  if (options.urlFile && !options.url) {
    try {
      options.url = await resolveHandoffUrl(options.urlFile)
    } catch (error) {
      await fail(messageOf(error), { code: 2, hold: options.holdOnError })
    }
  }
  await runMirror(options)
}

/** Read and consume the short-lived URL handoff written by `dsh-mirror rex`. */
async function resolveHandoffUrl(path: string): Promise<string> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    try {
      const content = (await readFile(path, 'utf8')).trim()
      if (content) {
        await unlink(path).catch(() => undefined)
        return content
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      if (code !== 'ENOENT') throw error
    }
    await delay(50)
  }
  throw new CliConfigError('Timed out waiting for the Rex launcher to hand over the DSH URL.')
}

main().catch((error: unknown) => fail(messageOf(error)))
