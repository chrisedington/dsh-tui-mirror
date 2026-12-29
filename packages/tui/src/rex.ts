import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launchUrlOf, parseDshTarget } from '@dsh-mirror/core'
import { mirrorCommandArgs, type CliOptions } from './config.ts'

function run(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

interface Handoff {
  path: string
  publish: (url: string) => void
  /** Resolves true once the pane has read the URL. */
  claimed: () => Promise<boolean>
  cleanup: () => void
}

/** A private one-shot file that carries the launch URL to the pane, so Rex never saves it. */
function createHandoff(): Handoff {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mirror-'))
  const path = join(dir, 'launch-url')
  writeFileSync(path, '', { mode: 0o600 })
  return {
    path,
    publish: (url) => {
      // Atomic: the pane polls for a non-empty file, reads it, and removes it.
      const temp = `${path}.tmp`
      writeFileSync(temp, url, { mode: 0o600 })
      renameSync(temp, path)
    },
    claimed: async () => {
      for (let attempt = 0; attempt < 300; attempt += 1) {
        if (!existsSync(path)) return true
        await delay(50)
      }
      return false
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/**
 * Open a new Rex window running this mirror. Requires Rex to be installed and reachable.
 * Without a launch URL, the pane starts DSH itself. With one, the URL goes to the pane through
 * a 0700 directory / atomic file handoff, so neither the token nor the URL appears in the Rex
 * command line or pane environment.
 */
export async function runRexCommand(options: CliOptions): Promise<number> {
  const version = await run('rex', ['--help'], 3000).catch(() => null)
  if (!version || version.code === 127) {
    process.stderr.write(
      'dsh-mirror rex: the `rex` CLI was not found on PATH. Install Rex, or run `dsh-mirror` directly in a Rex pane.\n',
    )
    return 127
  }

  const self = process.argv[1]
  if (!self || !existsSync(self)) {
    process.stderr.write(
      "dsh-mirror rex: could not determine this CLI's entry file. Run the installed `dsh-mirror` command instead.\n",
    )
    return 1
  }

  let launchUrl: string | undefined
  if (options.url) {
    try {
      // Folds a separate --token into the URL, because the pane only receives the URL.
      launchUrl = launchUrlOf(parseDshTarget(options.url, { token: options.token }))
    } catch (error) {
      process.stderr.write(`dsh-mirror rex: ${error instanceof Error ? error.message : String(error)}\n`)
      return 2
    }
  }

  const handoff = launchUrl ? createHandoff() : null
  const paneCommand = [
    process.execPath,
    ...process.execArgv,
    self,
    ...mirrorCommandArgs({ ...options, holdOnError: true }, { urlFile: handoff?.path }),
  ]
  const rexArgs = ['window', 'new', 'DSH Mirror', '-c', options.cwd, '--focus', '--json', '--', ...paneCommand]
  const created = await run('rex', rexArgs, 15_000)
  if (created.code !== 0) {
    handoff?.cleanup()
    const detail = (created.stderr || created.stdout).trim()
    process.stderr.write(
      `dsh-mirror rex: Rex could not create the window${created.timedOut ? ' (timed out)' : ''}.\n${detail ? `${detail}\n` : ''}`,
    )
    return created.code || 1
  }

  let claimed = true
  if (handoff && launchUrl) {
    handoff.publish(launchUrl)
    claimed = await handoff.claimed()
    if (!claimed) {
      process.stderr.write(
        'dsh-mirror rex: the Rex window opened but did not pick up the launch URL within 15s. The handoff file was removed; close the window and check that `dsh-mirror` is on PATH.\n',
      )
    }
    handoff.cleanup()
  }

  let summary = ''
  try {
    const parsed = JSON.parse(created.stdout) as { window_id?: string; block_ids?: string[] }
    if (parsed.window_id) summary = ` Window ${parsed.window_id}`
    if (parsed.block_ids?.[0]) summary += ` · pane ${parsed.block_ids[0]}`
  } catch {
    // Human-readable output is optional beyond our own summary.
  }

  process.stdout.write(`Opened DSH Mirror in a new Rex window.${summary}\n`)
  return claimed ? 0 : 1
}
