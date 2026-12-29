import { DshError } from './errors.ts'

/** Resolved connection details for one DSH Host. The token is never part of `baseUrl` or logs. */
export interface DshTarget {
  /** Directory URL (with trailing slash) below which `/connect` and `/api` live. */
  baseUrl: string
  /** Authenticated WebSocket mux URL. */
  muxUrl: string
  /** Launch token, when one was supplied. */
  token?: string
  /** Redacted base URL suitable for display. */
  displayUrl: string
}

/**
 * Parse the URL printed by `dsh web` (which carries `?token=…`) or a plain base URL
 * paired with an explicit token. The launch token is stripped from every URL we keep.
 */
export function parseDshTarget(input: string, options: { token?: string } = {}): DshTarget {
  const raw = input.trim()
  if (!raw) throw new DshError('A DSH URL is required.', 'DSH_CONFIG')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    // No `cause`: the parser's error repeats the input, token included.
    throw new DshError(`Not a valid DSH URL: ${JSON.stringify(redactTokens(input))}`, 'DSH_CONFIG')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DshError(`DSH URL must use http:// or https:// (received ${url.protocol})`, 'DSH_CONFIG')
  }
  const token = url.searchParams.get('token') ?? options.token?.trim() ?? ''
  url.search = ''
  url.hash = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  const baseUrl = url.toString()
  const mux = new URL('api/remote.mux', baseUrl)
  mux.protocol = mux.protocol === 'https:' ? 'wss:' : 'ws:'
  const displayUrl = new URL(baseUrl)
  return {
    baseUrl,
    muxUrl: mux.toString(),
    ...(token ? { token } : {}),
    displayUrl: displayUrl.toString(),
  }
}

function requireToken(target: DshTarget): string {
  if (target.token) return target.token
  throw new DshError(
    'No DSH launch token was supplied. Pass the full URL printed by `dsh web` (it includes ?token=…), or pass --token.',
    'DSH_CONFIG',
  )
}

/** Build the token exchange URL. It must never be logged or persisted. */
export function buildConnectUrl(target: DshTarget, interactions: 'answer' | 'none' = 'answer'): string {
  const url = new URL('connect', target.baseUrl)
  url.searchParams.set('token', requireToken(target))
  url.searchParams.set('interactions', interactions)
  return url.toString()
}

/** The URL `dsh web` printed, token included. Hand it over only when the user asks for it. */
export function launchUrlOf(target: DshTarget): string {
  const url = new URL(target.baseUrl)
  url.searchParams.set('token', requireToken(target))
  return url.toString()
}

export function apiUrl(target: DshTarget, endpoint: string): string {
  return new URL(`api/${endpoint}`, target.baseUrl).toString()
}

/** Replace a token-looking query parameter so errors and debug output stay safe. */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.searchParams.has('token')) url.searchParams.set('token', '<redacted>')
    return url.toString()
  } catch {
    return redactTokens(value)
  }
}

/** Remove launch tokens from free text, such as another program's output, and leave the rest untouched. */
export function redactTokens(text: string): string {
  return text.replace(/token=[^&\s]+/g, 'token=<redacted>')
}
