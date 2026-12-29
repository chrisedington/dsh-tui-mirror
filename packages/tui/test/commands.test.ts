import { describe, expect, test } from 'bun:test'
import type { SessionListItem } from '@dsh-mirror/core'
import { filterCommands, filterSessions, resultWindow, type PaletteCommand } from '../src/commands.ts'

const command = (overrides: Partial<PaletteCommand> & { id: string }): PaletteCommand => ({
  label: overrides.id,
  description: '',
  enabled: true,
  run: () => undefined,
  ...overrides,
})

describe('filterCommands', () => {
  const commands = [
    command({ id: 'switch', label: 'Switch session…', description: 'Search DSH sessions', keywords: 'open picker' }),
    command({ id: 'refresh', label: 'Refresh sessions', description: 'Reload the list', keywords: 'reload' }),
    command({ id: 'quit', label: 'Quit mirror', description: 'Close the terminal mirror', keywords: 'exit close' }),
  ]

  test('returns every command for an empty query', () => {
    expect(filterCommands(commands, '  ').map((item) => item.id)).toEqual(['switch', 'refresh', 'quit'])
  })

  test('matches label, description, keywords, and multiple tokens', () => {
    expect(filterCommands(commands, 'exit').map((item) => item.id)).toEqual(['quit'])
    expect(filterCommands(commands, 'dsh picker').map((item) => item.id)).toEqual(['switch'])
    expect(filterCommands(commands, 'reload list').map((item) => item.id)).toEqual(['refresh'])
    expect(filterCommands(commands, 'nothing')).toEqual([])
  })
})

describe('resultWindow', () => {
  const items = Array.from({ length: 10 }, (_, index) => index)

  test('centers and clamps the selected item', () => {
    expect(resultWindow(items, 0, 3)).toEqual({ rows: [0, 1, 2], start: 0, selected: 0 })
    expect(resultWindow(items, 5, 3)).toEqual({ rows: [4, 5, 6], start: 4, selected: 5 })
    expect(resultWindow(items, 9, 3)).toEqual({ rows: [7, 8, 9], start: 7, selected: 9 })
    expect(resultWindow(items, 99, 3)).toEqual({ rows: [7, 8, 9], start: 7, selected: 9 })
    expect(resultWindow(items, -2, 3)).toEqual({ rows: [0, 1, 2], start: 0, selected: 0 })
  })

  test('handles empty lists and oversized windows', () => {
    expect(resultWindow([], 3, 5)).toEqual({ rows: [], start: 0, selected: 0 })
    expect(resultWindow(items.slice(0, 2), 1, 10)).toEqual({ rows: [0, 1], start: 0, selected: 1 })
  })
})

describe('filterSessions', () => {
  const sessions: SessionListItem[] = [
    {
      sessionId: 'session-aaaa1111',
      updatedAt: 3,
      running: false,
      agentAvailable: false,
      blank: false,
      cwd: '/work/alpha',
      title: 'Release readiness',
    },
    {
      sessionId: 'session-bbbb2222',
      updatedAt: 2,
      running: true,
      agentAvailable: true,
      blank: false,
      cwd: '/work/beta',
      title: 'Refactor auth',
    },
    {
      sessionId: 'session-child-1',
      updatedAt: 1,
      running: false,
      agentAvailable: false,
      blank: false,
      cwd: '/work/alpha',
      origin: 'subagent',
      parentSessionId: 'session-aaaa1111',
    },
  ]

  test('filters by title, cwd, id, and origin', () => {
    expect(filterSessions(sessions, 'auth', null, null).map((item) => item.sessionId)).toEqual(['session-bbbb2222'])
    expect(filterSessions(sessions, 'work/alpha', null, null)).toHaveLength(2)
    expect(filterSessions(sessions, 'subagent', null, null).map((item) => item.sessionId)).toEqual(['session-child-1'])
    expect(filterSessions(sessions, 'bbbb', null, null)).toHaveLength(1)
    expect(filterSessions(sessions, '', null, null)).toHaveLength(3)
  })

  test('uses the live snapshot title for the active session', () => {
    const snapshot = { sessionId: 'session-aaaa1111', title: 'Unicorn title', items: [] } as unknown as Parameters<
      typeof filterSessions
    >[3]
    expect(filterSessions(sessions, 'unicorn', 'session-aaaa1111', snapshot).map((item) => item.sessionId)).toEqual([
      'session-aaaa1111',
    ])
  })
})
