import { describe, expect, test } from 'bun:test'
import { CliConfigError, mirrorCommandArgs, parseCliArgs, usage } from '../src/config.ts'

const env = { PWD: '/tmp/work', DSH_MIRROR_URL: 'http://127.0.0.1:3080/?token=env-token', DSH_MIRROR_THEME: 'auto' }

describe('parseCliArgs', () => {
  test('uses environment fallbacks and defaults', () => {
    const options = parseCliArgs([], env)
    expect(options).toMatchObject({
      url: 'http://127.0.0.1:3080/?token=env-token',
      theme: 'auto',
      readOnly: false,
      showReasoning: true,
      verboseTools: false,
      showSubagents: false,
      rex: false,
      help: false,
      version: false,
      cwd: '/tmp/work',
    })
  })

  test('prefers DSH_MIRROR_URL over DSH_URL and DSH_WEB_URL', () => {
    const options = parseCliArgs([], {
      DSH_WEB_URL: 'http://web',
      DSH_URL: 'http://url',
      DSH_MIRROR_URL: 'http://mirror',
    })
    expect(options.url).toBe('http://mirror')
    expect(parseCliArgs([], { DSH_URL: 'http://url' }).url).toBe('http://url')
    expect(parseCliArgs([], { DSH_WEB_URL: 'http://web' }).url).toBe('http://web')
  })

  test('parses flags, inline values, and the rex subcommand', () => {
    const options = parseCliArgs(
      [
        'rex',
        '--url=http://host:1/?token=t',
        '--session',
        'abc',
        '--read-only',
        '--no-reasoning',
        '--verbose-tools',
        '--show-subagents',
        '--theme',
        'light',
        '--cwd',
        '/tmp/work/sub',
        '--token',
        'tok',
      ],
      env,
    )
    expect(options).toEqual({
      rex: true,
      url: 'http://host:1/?token=t',
      token: 'tok',
      sessionRef: 'abc',
      readOnly: true,
      showReasoning: false,
      verboseTools: true,
      showSubagents: true,
      theme: 'light',
      cwd: '/tmp/work/sub',
      openBrowser: false,
      holdOnError: false,
      help: false,
      version: false,
    })
  })

  test('parses help, version, and short aliases', () => {
    expect(parseCliArgs(['--help'], {}).help).toBe(true)
    expect(parseCliArgs(['help'], {}).help).toBe(true)
    expect(parseCliArgs(['-v'], {}).version).toBe(true)
    const options = parseCliArgs(['-u', 'http://host:1', '-s', 'ref', '-r'], {})
    expect(options).toMatchObject({ url: 'http://host:1', sessionRef: 'ref', readOnly: true })
    expect(parseCliArgs(['--url', 'http://host:1', '--reasoning'], {}).showReasoning).toBe(true)
  })

  test('stores a url-file for the Rex handoff', () => {
    const options = parseCliArgs(['--url-file', '/tmp/handoff'], {})
    expect(options.urlFile).toBe('/tmp/handoff')
    expect(options.url).toBeUndefined()
  })

  test('accepts --port and --open only for a DSH the mirror starts itself', () => {
    expect(parseCliArgs(['--port', '0', '--open'], {})).toMatchObject({ port: '0', openBrowser: true })
    expect(parseCliArgs([], {}).url).toBeUndefined()
    for (const port of ['nope', '-1', '65536', '1.5']) {
      expect(() => parseCliArgs([`--port=${port}`], {})).toThrow(CliConfigError)
    }
    expect(() => parseCliArgs(['--url', 'http://host:1', '--port', '0'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--open'], env)).toThrow('DSH_MIRROR_URL')
  })

  test('rejects malformed arguments', () => {
    expect(() => parseCliArgs(['--wat'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['stray'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--url'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--url', ''], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--read-only=yes'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--theme', 'neon'], {})).toThrow(CliConfigError)
    expect(() => parseCliArgs(['--url', 'x', '--', 'more'], {})).toThrow(CliConfigError)
  })
})

describe('mirrorCommandArgs', () => {
  const options = parseCliArgs(
    [
      '--url',
      'http://host:1/?token=secret',
      '--session',
      'abc',
      '--read-only',
      '--no-reasoning',
      '--verbose-tools',
      '--show-subagents',
      '--theme',
      'light',
      '--cwd',
      '/tmp/work',
    ],
    {},
  )

  test('reconstructs mirror flags', () => {
    expect(mirrorCommandArgs(options)).toEqual([
      '--session',
      'abc',
      '--read-only',
      '--cwd',
      '/tmp/work',
      '--theme',
      'light',
      '--no-reasoning',
      '--verbose-tools',
      '--show-subagents',
    ])
  })

  test('passes the self-start options on to a pane', () => {
    const args = mirrorCommandArgs({ ...parseCliArgs(['--port', '0', '--open'], {}), holdOnError: true })
    expect(args).toEqual(expect.arrayContaining(['--port', '0', '--open', '--hold-on-error']))
    expect(args).not.toContain('--url')
  })

  test('never includes the launch URL or token', () => {
    const args = mirrorCommandArgs(options, { urlFile: '/tmp/handoff' })
    expect(args.slice(0, 2)).toEqual(['--url-file', '/tmp/handoff'])
    const tokenOnly = parseCliArgs(['rex'], { DSH_MIRROR_TOKEN: 'secret' })
    for (const line of [args, mirrorCommandArgs(options), mirrorCommandArgs(tokenOnly)]) {
      expect(line.join(' ')).not.toContain('secret')
      expect(line).not.toContain('--url')
      expect(line).not.toContain('--token')
    }
  })
})

test('usage text documents the public surface', () => {
  const text = usage()
  expect(text).toContain('dsh-mirror rex')
  expect(text).toContain('DSH_MIRROR_URL')
  expect(text).toContain('DSH’s normal API')
  expect(text).toContain('--read-only')
  expect(usage(true)).toContain('new Rex window')
})
