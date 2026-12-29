import { afterEach, describe, expect, test } from 'bun:test'
import { homedir } from 'node:os'
import {
  describeStartFailure,
  dshCommand,
  DshHostProcess,
  nextHostState,
  parseLaunchLine,
  type DshHostOptions,
  type HostEvent,
  type HostState,
} from '../src/host.ts'

const URL_LINE = 'dsh web: http://127.0.0.1:4321/?token=secret'

describe('nextHostState', () => {
  const table: Array<[HostState, HostEvent, HostState]> = [
    ['starting', 'announced', 'ready'],
    ['starting', 'stop', 'stopping'],
    ['starting', 'exited', 'crashed'],
    ['ready', 'announced', 'ready'],
    ['ready', 'stop', 'stopping'],
    ['ready', 'exited', 'crashed'],
    ['stopping', 'announced', 'stopping'],
    ['stopping', 'stop', 'stopping'],
    ['stopping', 'exited', 'stopped'],
    ['stopped', 'announced', 'stopped'],
    ['stopped', 'stop', 'stopped'],
    ['stopped', 'exited', 'stopped'],
    ['crashed', 'announced', 'crashed'],
    ['crashed', 'stop', 'crashed'],
    ['crashed', 'exited', 'crashed'],
  ]
  test.each(table)('%s + %s → %s', (from, event, to) => {
    expect(nextHostState(from, event)).toBe(to)
  })
})

describe('parseLaunchLine', () => {
  test('accepts only the line that carries the token', () => {
    expect(parseLaunchLine(URL_LINE)).toBe('http://127.0.0.1:4321/?token=secret')
    expect(parseLaunchLine('dsh web: https://dsh.example.test/ui/?token=t')).toBe(
      'https://dsh.example.test/ui/?token=t',
    )
    expect(parseLaunchLine('dsh web: opening the default browser; pass --no-open to disable')).toBeNull()
    expect(parseLaunchLine('dsh web: http://127.0.0.1:4321/')).toBeNull()
    expect(parseLaunchLine('see http://127.0.0.1:4321/?token=secret')).toBeNull()
  })
})

describe('dshCommand', () => {
  test('runs npx outside the workspace, so a checkout cannot replace DSH', () => {
    const command = dshCommand({ cwd: '/work/untrusted' })
    expect(command.program).toBe('npx')
    expect(command.cwd).toBe(homedir())
    expect(command.args).toContain('--package=@deepseek-ai/dsh')
    expect(command.args.slice(-3)).toEqual(['/work/untrusted', 'web', '--no-open'])
  })

  test('opens a browser or picks a port only when asked', () => {
    expect(dshCommand({ cwd: '/', openBrowser: true, port: '0' }).args.slice(-3)).toEqual(['web', '--port', '0'])
  })
})

describe('describeStartFailure', () => {
  test('explains a port conflict with both ways forward', () => {
    const message = describeStartFailure(
      ['dsh: startup failed', '    Error: listen EADDRINUSE: address already in use 127.0.0.1:3080', '    at node:net'],
      'exit code 1',
    )
    expect(message).toContain('Port 3080 is already in use')
    expect(message).toContain('--url')
    expect(message).toContain('--port 0')
    expect(message).not.toContain('node:net')
  })

  test('otherwise shows what DSH said', () => {
    expect(describeStartFailure(['', 'dsh: bad profile'], 'exit code 1')).toBe(
      'DSH could not start (exit code 1).\n  dsh: bad profile',
    )
  })
})

describe('DshHostProcess', () => {
  let host: DshHostProcess | null = null

  /** Stands in for DSH. The extra CLI arguments land in argv, where the script ignores them. */
  function fakeDsh(script: string, options: Partial<DshHostOptions> = {}): DshHostProcess {
    host = new DshHostProcess({ cwd: process.cwd(), command: [process.execPath, '-e', script], ...options })
    return host
  }

  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  afterEach(async () => {
    await host?.stop()
    host = null
  })

  const serve = `console.log(${JSON.stringify(URL_LINE)}); setInterval(() => {}, 1000)`

  test('resolves with the launch URL and stops cleanly', async () => {
    const dsh = fakeDsh(serve)
    expect(dsh.state).toBe('starting')
    expect(await dsh.start()).toBe('http://127.0.0.1:4321/?token=secret')
    expect(dsh.state).toBe('ready')
    let crashed = false
    dsh.onCrash(() => (crashed = true))
    await Promise.all([dsh.stop(), dsh.stop()])
    expect(dsh.state).toBe('stopped')
    expect(crashed).toBe(false)
  })

  test('reports why DSH failed to start, without its token', async () => {
    const dsh = fakeDsh(`console.error('broken http://h/?token=secret'); process.exit(3)`)
    const error = await dsh.start().catch((reason: Error) => reason)
    expect(String(error)).toContain('exit code 3')
    expect(String(error)).toContain('broken http://h/?token=<redacted>')
    expect(dsh.state).toBe('crashed')
  })

  test('explains a missing program', async () => {
    const dsh = fakeDsh('', { command: ['dsh-mirror-no-such-program'] })
    await expect(dsh.start()).rejects.toThrow('Could not run `dsh-mirror-no-such-program`')
  })

  test('gives up and cleans up when DSH never prints its address', async () => {
    const dsh = fakeDsh('setInterval(() => {}, 1000)', { startTimeoutMs: 200 })
    await expect(dsh.start()).rejects.toThrow('did not print its address')
    await dsh.stop()
    expect(dsh.state).toBe('stopped')
  })

  test('can be stopped while it is still starting', async () => {
    const dsh = fakeDsh('setInterval(() => {}, 1000)')
    const started = dsh.start().catch((reason: Error) => reason.message)
    await dsh.stop()
    expect(await started).toContain('stopped before it was ready')
    expect(dsh.state).toBe('stopped')
  })

  test('reports a crash after startup', async () => {
    const dsh = fakeDsh(`console.log(${JSON.stringify(URL_LINE)}); setTimeout(() => process.exit(7), 50)`)
    const crash = new Promise<string>((resolve) => dsh.onCrash(resolve))
    await dsh.start()
    expect(await crash).toContain('exit code 7')
    expect(dsh.state).toBe('crashed')
  })

  test('force-kills a DSH and its children that ignore the stop request', async () => {
    const child = `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)`
    const dsh = fakeDsh(
      `process.on('SIGTERM', () => {});
       const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}]);
       console.log('dsh web: http://127.0.0.1/?token=' + child.pid);
       setInterval(() => {}, 1000)`,
      { stopGraceMs: 200 },
    )
    // The fake reports its child's process id as the token.
    const childPid = Number(new URL(await dsh.start()).searchParams.get('token'))
    expect(isAlive(childPid)).toBe(true)
    await dsh.stop()
    await Bun.sleep(50)
    expect(isAlive(childPid)).toBe(false)
  })
})
