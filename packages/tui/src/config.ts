import { resolve } from 'node:path'

export class CliConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliConfigError'
  }
}

export interface CliOptions {
  url?: string
  token?: string
  /** Internal: read the launch URL from a short-lived handoff file (used by `rex`). */
  urlFile?: string
  sessionRef?: string
  /** Port for a DSH this mirror starts itself. */
  port?: string
  /** Let a DSH this mirror starts also open its browser UI. */
  openBrowser: boolean
  /** Internal: keep the terminal open on failure so its message can be read (used by `rex`). */
  holdOnError: boolean
  readOnly: boolean
  theme?: string
  showReasoning: boolean
  verboseTools: boolean
  showSubagents: boolean
  cwd: string
  help: boolean
  version: boolean
  rex: boolean
}

export const DEFAULT_CWD = process.cwd()

const VALUE_FLAGS: Record<string, keyof CliOptions> = {
  '--url': 'url',
  '-u': 'url',
  '--token': 'token',
  '--session': 'sessionRef',
  '-s': 'sessionRef',
  '--theme': 'theme',
  '--cwd': 'cwd',
  '--url-file': 'urlFile',
  '--port': 'port',
}

const BOOLEAN_FLAGS: Record<string, { key: keyof CliOptions; value: boolean }> = {
  '--read-only': { key: 'readOnly', value: true },
  '-r': { key: 'readOnly', value: true },
  '--reasoning': { key: 'showReasoning', value: true },
  '--no-reasoning': { key: 'showReasoning', value: false },
  '--verbose-tools': { key: 'verboseTools', value: true },
  '--show-subagents': { key: 'showSubagents', value: true },
  '--open': { key: 'openBrowser', value: true },
  '--hold-on-error': { key: 'holdOnError', value: true },
  '--help': { key: 'help', value: true },
  '-h': { key: 'help', value: true },
  '--version': { key: 'version', value: true },
  '-v': { key: 'version', value: true },
  '-V': { key: 'version', value: true },
}

/** Parse argv without mutating it. Accepts `dsh-mirror rex …` as an optional subcommand. */
export function parseCliArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): CliOptions {
  const options: CliOptions = {
    openBrowser: false,
    holdOnError: false,
    readOnly: false,
    showReasoning: true,
    verboseTools: false,
    showSubagents: false,
    cwd: env.PWD || DEFAULT_CWD,
    help: false,
    version: false,
    rex: false,
  }
  const args = [...argv]
  const first = args[0]
  if (first === 'rex') {
    options.rex = true
    args.shift()
  } else if (first === 'help') {
    options.help = true
    args.shift()
  }

  let positionalOnly = false
  for (let index = 0; index < args.length; index += 1) {
    const raw = args[index] as string
    if (positionalOnly) throw new CliConfigError(`Unexpected argument: ${raw}`)
    if (raw === '--') {
      positionalOnly = true
      continue
    }
    const equals = raw.startsWith('--') ? raw.indexOf('=') : -1
    const flag = equals > 0 ? raw.slice(0, equals) : raw
    const inlineValue = equals > 0 ? raw.slice(equals + 1) : undefined

    const valueKey = VALUE_FLAGS[flag]
    if (valueKey !== undefined) {
      const value = inlineValue ?? args[++index]
      if (value === undefined || (inlineValue === undefined && value.startsWith('-') && flag !== '--token')) {
        throw new CliConfigError(`${flag} needs a value.`)
      }
      if (!value.trim()) throw new CliConfigError(`${flag} cannot be empty.`)
      ;(options as unknown as Record<string, unknown>)[valueKey] = value.trim()
      continue
    }
    const boolean = BOOLEAN_FLAGS[flag]
    if (boolean !== undefined) {
      if (inlineValue !== undefined) throw new CliConfigError(`${flag} does not take a value.`)
      ;(options as unknown as Record<string, unknown>)[boolean.key] = boolean.value
      continue
    }
    if (raw.startsWith('-')) throw new CliConfigError(`Unknown option: ${raw}`)
    throw new CliConfigError(`Unexpected argument: ${raw}`)
  }

  if (options.url === undefined) {
    options.url = env.DSH_MIRROR_URL ?? env.DSH_URL ?? env.DSH_WEB_URL
  }
  if (options.token === undefined) {
    options.token = env.DSH_MIRROR_TOKEN
  }
  if (options.theme === undefined) {
    options.theme = env.DSH_MIRROR_THEME
  }
  if (options.theme !== undefined && !['dark', 'light', 'auto'].includes(options.theme)) {
    throw new CliConfigError('--theme must be one of: dark, light, auto.')
  }
  if (options.port !== undefined && !(/^\d{1,5}$/.test(options.port) && Number(options.port) <= 65_535)) {
    throw new CliConfigError('--port must be a number from 0 to 65535 (0 picks a free port).')
  }
  if ((options.url ?? options.urlFile) !== undefined && (options.port !== undefined || options.openBrowser)) {
    throw new CliConfigError(
      '--port and --open are for a DSH that dsh-mirror starts itself. Remove --url, or unset DSH_MIRROR_URL.',
    )
  }
  options.cwd = resolve(options.cwd)
  return options
}

const OPTION_LINES = [
  'DSH target (without --url, DSH is started for you and stopped when you quit):',
  '  -u, --url <url>          Follow a running DSH (its `dsh web:` line, with ?token=…)',
  '      --token <token>      Launch token when the URL does not carry one',
  '      --port <port>        Port for the DSH it starts; 0 picks a free one',
  '      --open               Also open the browser UI of the DSH it starts',
  '',
  'View:',
  '  -s, --session <ref>      Session id, prefix, or title fragment to follow',
  '  -r, --read-only          Disable prompt and cancel actions',
  '      --cwd <path>         Prefer sessions from this directory (default: current)',
  '      --theme <mode>       dark, light, or auto',
  '      --no-reasoning       Start with assistant reasoning hidden',
  '      --verbose-tools      Start with full tool arguments and output',
  '      --show-subagents     Include subagent sessions in the sidebar',
  '  -h, --help               Show this help',
  '  -v, --version            Print the version',
  '',
  'Environment:',
  '  DSH_MIRROR_URL, DSH_URL, DSH_WEB_URL   Launch URL fallback order',
  '  DSH_MIRROR_TOKEN                       Token when the URL has none',
  '  DSH_MIRROR_THEME                       dark | light | auto',
]

export function usage(rex = false): string {
  if (rex) {
    return [
      'Usage: dsh-mirror rex [options]',
      '',
      'Open the DSH mirror in a new Rex window. Rex must be installed and its CLI',
      'must reach a running Rex server. A launch URL is passed through a private',
      'short-lived handoff file, not the pane command. The mirror can also be',
      'launched directly in any Rex pane; see integrations/rex/README.md.',
      '',
      ...OPTION_LINES,
    ].join('\n')
  }
  return [
    'Usage: dsh-mirror [options]',
    '       dsh-mirror rex [options]',
    '',
    'A pure-proxy terminal mirror for DeepSeek Harness sessions. DSH stays the',
    'only agent: the mirror follows a session live and forwards prompts through',
    'DSH’s normal API. Nothing is written to disk and DSH is never modified.',
    '',
    ...OPTION_LINES,
    '',
    'Keys:',
    '  enter send · shift+enter newline · ctrl+p commands · ctrl+b sessions',
    '  ctrl+o older · ctrl+r refresh · ctrl+t reasoning · ctrl+e tools',
    '  ctrl+g latest · pgup/pgdn scroll · ctrl+c cancel/quit twice',
    '',
    'Examples:',
    '  dsh-mirror                                          Start DSH and follow it',
    '  dsh-mirror --url "http://127.0.0.1:3080/?token=…"   Follow a running DSH',
    '  dsh-mirror rex --read-only                          Watch from a new Rex window',
  ].join('\n')
}

/** Reconstruct the flags that launch a mirror pane without exposing the launch URL. */
export function mirrorCommandArgs(options: CliOptions, overrides: { urlFile?: string } = {}): string[] {
  const args: string[] = []
  if (overrides.urlFile) args.push('--url-file', overrides.urlFile)
  else if (options.url) args.push('--url', options.url)
  if (options.token && !overrides.urlFile) args.push('--token', options.token)
  if (options.port !== undefined) args.push('--port', options.port)
  if (options.openBrowser) args.push('--open')
  if (options.sessionRef) args.push('--session', options.sessionRef)
  if (options.readOnly) args.push('--read-only')
  if (options.cwd) args.push('--cwd', options.cwd)
  if (options.theme) args.push('--theme', options.theme)
  if (!options.showReasoning) args.push('--no-reasoning')
  if (options.verboseTools) args.push('--verbose-tools')
  if (options.showSubagents) args.push('--show-subagents')
  if (options.holdOnError) args.push('--hold-on-error')
  return args
}
