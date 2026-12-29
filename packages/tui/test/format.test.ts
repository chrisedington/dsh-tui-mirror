import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import {
  basename,
  clipLines,
  displaySessionTitle,
  formatContext,
  formatDuration,
  formatTokens,
  formatUsage,
  modelLabel,
  plural,
  relativeTime,
  shortenHome,
  shortSessionId,
  sourceLabel,
  truncate,
} from '../src/format.ts'

test('short ids and paths', () => {
  expect(shortSessionId('session-aa60657b-1234')).toBe('aa60657b')
  expect(basename('/Users/sam/Repositories/dsh-proxy/')).toBe('dsh-proxy')
  expect(basename('C:\\work\\mirror')).toBe('mirror')
  expect(basename(undefined)).toBe('')
  expect(shortenHome(join(homedir(), 'Repositories'))).toBe('~/Repositories')
  expect(shortenHome('/tmp/x')).toBe('/tmp/x')
})

test('truncate and clipLines keep output compact', () => {
  expect(truncate('one   two', 20)).toBe('one two')
  expect(truncate('abcdefghij', 5)).toBe('abcd…')
  expect(truncate('abc', 0)).toBe('')
  expect(clipLines('a\nb\nc\nd', 2)).toBe('a\nb\n…')
  expect(clipLines('abcdef', 5, 3)).toBe('abc\n…')
  expect(clipLines('a\nb', 5)).toBe('a\nb')
})

test('relativeTime boundaries', () => {
  const now = 1_800_000_000_000
  expect(relativeTime(now - 10_000, now)).toBe('now')
  expect(relativeTime(now - 120_000, now)).toBe('2m')
  expect(relativeTime(now - 7_200_000, now)).toBe('2h')
  expect(relativeTime(now - 3 * 86_400_000, now)).toBe('3d')
  expect(relativeTime(now - 14 * 86_400_000, now)).toBe('2w')
  expect(relativeTime(now - 70 * 86_400_000, now).length).toBeGreaterThan(0)
})

test('token, context, usage, model and duration formatting', () => {
  expect(formatTokens(undefined)).toBe('—')
  expect(formatTokens(900)).toBe('900')
  expect(formatTokens(1_500)).toBe('1.5k')
  expect(formatTokens(1_250_000)).toBe('1.3M')
  expect(formatContext(undefined)).toBe('')
  expect(formatContext({ pressureTokens: 500, contextWindow: 1000 })).toBe('500/1.0k (50%)')
  expect(formatContext({ projectedTokens: 2000, pressureTokens: 500 })).toBe('2.0k')
  expect(formatContext({ contextWindow: 1000 })).toBe('')
  expect(formatUsage({ outputTokens: 1200, cacheReadTokens: 3400 })).toBe('1.2k out · 3.4k cached')
  expect(formatUsage(undefined)).toBe('')
  expect(modelLabel({ provider: 'p', model: 'm', reasoningEffort: 'high' })).toBe('m:high')
  expect(modelLabel({ provider: 'p' })).toBe('p')
  expect(modelLabel(undefined)).toBe('')
  expect(formatDuration(250)).toBe('250ms')
  expect(formatDuration(1500)).toBe('1.5s')
  expect(formatDuration(42_000)).toBe('42s')
  expect(formatDuration(125_000)).toBe('2m 5s')
  expect(formatDuration(-1)).toBe('')
})

test('labels and session titles', () => {
  expect(sourceLabel('user')).toBe('YOU')
  expect(sourceLabel('goal')).toBe('GOAL')
  expect(sourceLabel('agent-message')).toBe('AGENT')
  expect(sourceLabel('user-approval')).toBe('USER APPROVAL')
  expect(plural(1, 'item')).toBe('1 item')
  expect(plural(2, 'item')).toBe('2 items')
  expect(displaySessionTitle({ sessionId: 'session-abc', title: 'List title' }, null)).toBe('List title')
  expect(
    displaySessionTitle({ sessionId: 'session-abc' }, {
      sessionId: 'session-abc',
      title: 'Live title',
      items: [],
    } as never),
  ).toBe('Live title')
  expect(
    displaySessionTitle({ sessionId: 'session-abc', origin: 'subagent' }, {
      sessionId: 'session-abc',
      title: '',
      items: [],
    } as never),
  ).toBe('Subagent abc')
  expect(
    displaySessionTitle({ sessionId: 'session-abc' }, {
      sessionId: 'session-abc',
      title: '',
      items: [{ kind: 'user', text: 'First prompt', sourceKind: 'user' }],
    } as never),
  ).toBe('First prompt')
})

test('session titles cannot carry terminal escape sequences', () => {
  const title = displaySessionTitle({ sessionId: 'session-1', title: 'a\u001b]0;owned\u0007b\u009bc\u007f' })
  expect(title).not.toMatch(/\p{Cc}/u)
  expect(title).toBe('a ]0;owned b c')
})
