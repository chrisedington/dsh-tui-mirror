import { describe, expect, test } from 'bun:test'
import {
  apiUrl,
  buildConnectUrl,
  DshError,
  launchUrlOf,
  parseDshTarget,
  redactTokens,
  redactUrl,
} from '../src/index.ts'

describe('parseDshTarget', () => {
  test('extracts and removes the launch token and keeps a directory base', () => {
    const target = parseDshTarget('http://127.0.0.1:3080/?token=secret&ignored=1#frag')
    expect(target.token).toBe('secret')
    expect(target.baseUrl).toBe('http://127.0.0.1:3080/')
    expect(target.displayUrl).toBe('http://127.0.0.1:3080/')
    expect(target.muxUrl).toBe('ws://127.0.0.1:3080/api/remote.mux')
    expect(target.displayUrl).not.toContain('secret')
    expect(apiUrl(target, 'session/list')).toBe('http://127.0.0.1:3080/api/session/list')
  })

  test('supports public URL prefixes and TLS', () => {
    const target = parseDshTarget('https://dsh.example.test/ui?token=tok')
    expect(target.baseUrl).toBe('https://dsh.example.test/ui/')
    expect(target.muxUrl).toBe('wss://dsh.example.test/ui/api/remote.mux')
    expect(apiUrl(target, 'session/prompt')).toBe('https://dsh.example.test/ui/api/session/prompt')
    expect(buildConnectUrl(target)).toBe('https://dsh.example.test/ui/connect?token=tok&interactions=answer')
  })

  test('accepts an explicit token when the URL does not have one', () => {
    const target = parseDshTarget('http://localhost:4000', { token: '  abc  ' })
    expect(target.token).toBe('abc')
    expect(target.baseUrl).toBe('http://localhost:4000/')
  })

  test('requires a token to build the connect URL', () => {
    const target = parseDshTarget('http://localhost:4000')
    expect(target.token).toBeUndefined()
    expect(() => buildConnectUrl(target)).toThrow(DshError)
    try {
      buildConnectUrl(target)
    } catch (error) {
      expect((error as DshError).code).toBe('DSH_CONFIG')
    }
  })

  test('rejects invalid and non-HTTP URLs', () => {
    expect(() => parseDshTarget('')).toThrow(DshError)
    expect(() => parseDshTarget('not a url')).toThrow(DshError)
    expect(() => parseDshTarget('file:///tmp/dsh')).toThrow(DshError)
  })

  test("does not repeat a mistyped URL's token", () => {
    const error = (() => {
      try {
        return parseDshTarget('127.0.0.1:3080/?token=secret')
      } catch (reason) {
        return reason as DshError
      }
    })()
    expect(error).toBeInstanceOf(DshError)
    expect(Bun.inspect(error)).not.toContain('secret')
  })

  test('redacts tokens in arbitrary URLs', () => {
    expect(redactUrl('http://localhost:3080/?token=secret&x=1')).toBe('http://localhost:3080/?token=%3Credacted%3E&x=1')
    expect(redactUrl('token=secret other')).toBe('token=<redacted> other')
  })

  test('redacts tokens in free text without reformatting it', () => {
    expect(redactTokens('Error: dsh web: http://h/?token=secret  failed')).toBe(
      'Error: dsh web: http://h/?token=<redacted>  failed',
    )
  })

  test('rebuilds the launch URL for a browser or a second mirror', () => {
    const url = 'https://dsh.example.test/ui/?token=tok'
    expect(launchUrlOf(parseDshTarget(url))).toBe(url)
    expect(() => launchUrlOf(parseDshTarget('http://localhost:4000'))).toThrow(DshError)
  })
})
