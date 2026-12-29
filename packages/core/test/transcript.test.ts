import { describe, expect, test } from 'bun:test'
import {
  SessionModel,
  contentToText,
  formatClock,
  parseGoal,
  readProjectionMetadata,
  sessionAddressOf,
  summarizeToolArguments,
  type AssistantStreamFrame,
  type JsonValue,
  type SessionEventEntry,
  type SessionFollowSnapshot,
  type SessionWireEvent,
} from '../src/index.ts'

function event(seq: number, type: string, data: JsonValue, time = 1_800_000_000_000 + seq): SessionWireEvent {
  return { type, seq, time, data, surfaceOp: 'append' }
}

function record(seq: number, type: string, data: JsonValue, time?: number): SessionEventEntry {
  return { type: 'event', event: event(seq, type, data, time) }
}

function snapshot(records: SessionEventEntry[], hasMore = false): SessionFollowSnapshot {
  return {
    type: 'snapshot',
    header: { version: 4, id: 'session-test', createdAt: 1, cwd: '/tmp/project', isSeeded: false, agentPreset: 'ptc' },
    cursor: records[records.length - 1]?.event.seq ?? 0,
    records,
    hasMore,
    projections: {
      asOfSeq: records[records.length - 1]?.event.seq ?? 0,
      values: {
        title: 'Projected title',
        todos: [
          { content: 'First', status: 'in_progress' },
          { content: 'Second', status: 'completed' },
        ],
        goal: { goal: { objective: 'Ship the mirror', phase: 'active', maxGoalRounds: 10 }, roundsStarted: 2 },
        modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'max' } },
        tokenUsage: { uncachedInputTokens: 100, outputTokens: 25, cacheReadTokens: 900, cacheWriteTokens: 0 },
        contextPressure: { pressureTokens: 1000, projectedTokens: 1200, contextWindow: 10_000 },
      },
    },
    assistantStream: { revision: 0 },
  }
}

describe('value helpers', () => {
  test('contentToText joins text blocks and marks attachments', () => {
    expect(
      contentToText([
        { type: 'text', text: 'one' },
        { type: 'image', mediaType: 'image/png' },
        { type: 'file', name: 'notes.md' },
        { type: 'text', text: 'two' },
      ]),
    ).toEqual({ text: 'one\n\n[image]\n\n[file: notes.md]\n\ntwo', attachments: 2 })
    expect(contentToText('plain')).toEqual({ text: 'plain', attachments: 0 })
    expect(contentToText(undefined)).toEqual({ text: '', attachments: 0 })
  })

  test('readProjectionMetadata tolerates missing and unknown values', () => {
    expect(readProjectionMetadata(undefined)).toEqual({})
    const meta = readProjectionMetadata({
      title: '  Hello  ',
      todos: [{ content: 'A', status: 'pending' }],
      goal: { goal: { objective: 'Do it', phase: 'active' } },
      modelSelection: { next: { provider: 'p', model: 'm' } },
      tokenUsage: { outputTokens: 12 },
      contextPressure: { contextWindow: 100 },
      unknown: true,
    })
    expect(meta.title).toBe('Hello')
    expect(meta.todos).toEqual([{ content: 'A', status: 'pending' }])
    expect(meta.goal?.objective).toBe('Do it')
    expect(meta.model).toEqual({ provider: 'p', model: 'm' })
    expect(meta.tokenUsage).toEqual({ outputTokens: 12 })
    expect(meta.contextPressure).toEqual({ contextWindow: 100 })
  })

  test('parseGoal accepts flat and nested forms', () => {
    expect(parseGoal({ objective: 'flat', phase: 'paused' })).toMatchObject({ objective: 'flat', phase: 'paused' })
    expect(parseGoal({ goal: { objective: 'nested', maxGoalRounds: 3 }, roundsStarted: 1 })).toEqual({
      objective: 'nested',
      phase: 'active',
      roundsStarted: 1,
      maxGoalRounds: 3,
    })
    expect(parseGoal(null)).toBeUndefined()
  })

  test('summarizeToolArguments picks useful fields', () => {
    expect(summarizeToolArguments('bash', '{"command":"bun test","description":"Run tests"}')).toBe('Run tests')
    expect(summarizeToolArguments('read', '{"path":"/tmp/a.ts"}')).toBe('/tmp/a.ts')
    expect(summarizeToolArguments('custom', '{"alpha":1,"beta":"two"}')).toBe('alpha=1 beta=two')
    expect(summarizeToolArguments('raw', 'not json')).toBe('not json')
    expect(summarizeToolArguments('x', '{"code":"' + 'a'.repeat(200) + '"}', 20)).toHaveLength(20)
  })

  test('sessionAddressOf distinguishes ordinary and subagent sessions', () => {
    expect(sessionAddressOf({ sessionId: 's1' })).toEqual({ kind: 'session', sessionId: 's1' })
    expect(sessionAddressOf({ sessionId: 'child', parentSessionId: 'parent', origin: 'subagent' })).toEqual({
      kind: 'subagent',
      parentSessionId: 'parent',
      childSessionId: 'child',
      mode: 'unknown',
    })
  })

  test('formatClock returns a non-empty time for a valid timestamp', () => {
    expect(formatClock(Date.now()).length).toBeGreaterThan(0)
  })
})

describe('SessionModel snapshots and records', () => {
  const records = [
    record(0, 'turn/start', { turn: 1 }),
    record(1, 'user/message', {
      content: [{ type: 'text', text: '<system-reminder>hidden</system-reminder>' }],
      source: { kind: 'runtime-context' },
      role: 'user',
      id: 'ctx',
    }),
    record(2, 'user/message', {
      content: [{ type: 'text', text: 'Hello there' }],
      source: { kind: 'user', rpcId: 'r1' },
      role: 'user',
      id: 'u1',
    }),
    record(3, 'assistant/message', {
      turn: 1,
      step: 1,
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Let me think.' },
          { type: 'text', text: 'Hello **world**.' },
          { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{}' },
        ],
        source: { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' },
      },
    }),
    record(4, 'tool/call', { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{"path":"README.md"}' }),
    record(5, 'tool/result', {
      turn: 1,
      step: 1,
      message: { role: 'tool', toolCallId: 'call-1', isError: false, content: [{ type: 'text', text: '# Hi' }] },
    }),
    record(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]

  test('builds a transcript and metadata from a snapshot', () => {
    const model = new SessionModel({
      sessionId: 'session-test',
      address: { kind: 'session', sessionId: 'session-test' },
    })
    model.loadSnapshot(snapshot(records, true))
    const view = model.getSnapshot()
    expect(view.loaded).toBe(true)
    expect(view.title).toBe('Projected title')
    expect(view.hasMore).toBe(true)
    expect(view.firstSeq).toBe(0)
    expect(view.running).toBe(false)
    expect(view.agentPreset).toBe('ptc')
    expect(view.cwd).toBe('/tmp/project')
    expect(view.todos).toHaveLength(2)
    expect(view.goal?.objective).toBe('Ship the mirror')
    expect(view.model?.model).toBe('deepseek-flash')
    expect(view.tokenUsage?.outputTokens).toBe(25)
    expect(view.contextPressure?.contextWindow).toBe(10_000)
    expect(view.items.map((item) => item.kind)).toEqual(['user', 'assistant', 'tool'])
    const assistant = view.items[1]
    if (assistant?.kind !== 'assistant') throw new Error('expected assistant')
    expect(assistant.text).toBe('Hello **world**.')
    expect(assistant.reasoning).toBe('Let me think.')
    expect(assistant.provider).toBe('deepseek-account')
    const tool = view.items[2]
    if (tool?.kind !== 'tool') throw new Error('expected tool')
    expect(tool.name).toBe('read')
    expect(tool.status).toBe('success')
    expect(tool.resultText).toBe('# Hi')
    expect(tool.endedAt).toBe(1_800_000_000_005)
  })

  test('deduplicates live events and tracks running state', () => {
    const model = new SessionModel({
      sessionId: 'session-test',
      address: { kind: 'session', sessionId: 'session-test' },
    })
    model.loadSnapshot(snapshot(records))
    model.applyRecord(record(7, 'turn/start', { turn: 2 }))
    expect(model.getSnapshot().running).toBe(true)
    model.applyRecord(record(7, 'turn/start', { turn: 2 }))
    expect(model.getSnapshot().items).toHaveLength(3)
    model.applyRecord(record(8, 'turn/end', { turn: 2, reason: { kind: 'error', error: { message: 'boom' } } }))
    expect(model.getSnapshot().running).toBe(false)
    const last = model.getSnapshot().items.at(-1)
    expect(last).toMatchObject({ kind: 'notice', tone: 'error', title: 'Turn failed', text: 'boom' })
  })

  test('maps non-completed turn endings to notices', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot([]))
    model.applyRecord(record(1, 'turn/start', { turn: 1 }))
    model.applyRecord(record(2, 'turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } }))
    expect(model.getSnapshot().items.at(-1)).toMatchObject({ kind: 'notice', tone: 'warning', title: 'Turn cancelled' })
    model.applyRecord(record(3, 'turn/end', { turn: 2, reason: { kind: 'max-tokens' } }))
    expect(model.getSnapshot().items.at(-1)).toMatchObject({ title: 'Output limit reached' })
    model.applyRecord(record(4, 'turn/end', { turn: 3, reason: { kind: 'completed' } }))
    expect(model.getSnapshot().items).toHaveLength(2)
  })

  test('keeps a pending prompt until its durable user/message arrives', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot(records.slice(0, 3)))
    model.addPendingPrompt('queued prompt', 'req-42', 1234)
    let view = model.getSnapshot()
    expect(view.pendingPrompts).toEqual([{ requestId: 'req-42', text: 'queued prompt', time: 1234, accepted: false }])
    expect(view.items.at(-1)).toMatchObject({ kind: 'user', pending: true, accepted: false, seq: null })
    model.markPromptAccepted('req-42')
    expect(model.getSnapshot().items.at(-1)).toMatchObject({ accepted: true })
    model.applyRecord(
      record(10, 'user/message', {
        content: [{ type: 'text', text: 'queued prompt' }],
        source: { kind: 'user', rpcId: 'req-42' },
        role: 'user',
        id: 'u2',
      }),
    )
    view = model.getSnapshot()
    expect(view.pendingPrompts).toHaveLength(0)
    expect(view.items.at(-1)).toMatchObject({ kind: 'user', text: 'queued prompt', seq: 10 })
    expect((view.items.at(-1) as { pending?: boolean }).pending).toBeUndefined()
    expect(view.items.filter((item) => item.kind === 'user')).toHaveLength(2)
  })

  test('dropPendingPrompt removes an unaccepted optimistic message', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.addPendingPrompt('nope', 'req-1')
    model.removePendingPrompt('req-1')
    expect(model.getSnapshot().pendingPrompts).toHaveLength(0)
    expect(model.getSnapshot().items).toHaveLength(0)
  })

  test('renders goal and agent messages as user items and other source kinds as notices', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot([]))
    model.applyRecord(
      record(1, 'user/message', {
        content: [{ type: 'text', text: 'Objective' }],
        source: { kind: 'goal' },
        role: 'user',
        id: 'g',
      }),
    )
    model.applyRecord(
      record(2, 'user/message', {
        content: [{ type: 'text', text: 'Agent note' }],
        source: { kind: 'agent-message' },
        role: 'user',
        id: 'a',
      }),
    )
    model.applyRecord(
      record(3, 'user/message', {
        content: [{ type: 'text', text: 'Policy changed.' }],
        source: { kind: 'user-approval' },
        role: 'user',
        id: 'n',
      }),
    )
    model.applyRecord(
      record(4, 'user/message', {
        content: [{ type: 'text', text: '<context>' }],
        source: { kind: 'time-context' },
        role: 'user',
        id: 't',
      }),
    )
    const items = model.getSnapshot().items
    expect(items[0]).toMatchObject({ kind: 'user', sourceKind: 'goal', text: 'Objective' })
    expect(items[1]).toMatchObject({ kind: 'user', sourceKind: 'agent-message', text: 'Agent note' })
    expect(items[2]).toMatchObject({ kind: 'notice', title: 'User approval', text: 'Policy changed.' })
    expect(items).toHaveLength(3)
  })

  test('updates a tool item in place when its result arrives, including errors', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(
      snapshot([record(1, 'tool/call', { callId: 'c1', name: 'bash', arguments: '{"command":"false"}' })]),
    )
    expect(model.getSnapshot().items[0]).toMatchObject({ kind: 'tool', status: 'running' })
    model.applyRecord(
      record(2, 'tool/result', {
        error: { name: 'Fail', message: 'nope' },
        message: { toolCallId: 'c1', isError: true, content: [{ type: 'text', text: 'nope' }] },
      }),
    )
    expect(model.getSnapshot().items).toHaveLength(1)
    expect(model.getSnapshot().items[0]).toMatchObject({ kind: 'tool', status: 'error', resultText: 'nope' })
    model.applyRecord(
      record(3, 'tool/result', { message: { toolCallId: 'orphan', content: [{ type: 'text', text: 'late' }] } }),
    )
    expect(model.getSnapshot().items[1]).toMatchObject({
      kind: 'tool',
      name: 'tool',
      status: 'success',
      resultText: 'late',
    })
  })

  test('applies titles, todos, commands, and passive state', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot([]))
    model.applyRecord(record(1, 'session/title', { title: 'New title' }))
    model.applyRecord(record(2, 'todo/write', { todos: [{ content: 'Do a thing', status: 'completed' }] }))
    model.applyRecord(record(3, 'command/run', { commandId: 'c1', name: 'goal', args: 'x' }))
    model.applyRecord(record(4, 'command/done', { commandId: 'c1', kind: 'success', text: 'Goal created' }))
    model.applyPassiveState({ cursor: 4, active: true, running: true, queue: null, pendingInput: [] })
    const view = model.getSnapshot()
    expect(view.title).toBe('New title')
    expect(view.todos).toEqual([{ content: 'Do a thing', status: 'completed' }])
    expect(view.items.at(-1)).toMatchObject({ kind: 'notice', title: '/goal', text: 'Goal created' })
    expect(view.running).toBe(true)
  })

  test('prepends older history once and updates hasMore', () => {
    const olderRecords = [
      record(0, 'turn/start', { turn: 1 }),
      record(1, 'user/message', {
        content: [{ type: 'text', text: 'Older' }],
        source: { kind: 'user', rpcId: 'old' },
        role: 'user',
        id: 'old-u',
      }),
      record(2, 'assistant/message', {
        turn: 1,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Older reply' }] },
      }),
      record(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ]
    const current = [
      record(4, 'turn/start', { turn: 2 }),
      record(5, 'user/message', {
        content: [{ type: 'text', text: 'Newer' }],
        source: { kind: 'user', rpcId: 'new' },
        role: 'user',
        id: 'new-u',
      }),
    ]
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot(current, true))
    expect(model.getSnapshot().firstSeq).toBe(4)
    expect(model.prependRecords(olderRecords, false)).toBe(2)
    let view = model.getSnapshot()
    expect(view.firstSeq).toBe(0)
    expect(view.hasMore).toBe(false)
    expect(view.items.map((item) => (item.kind === 'user' || item.kind === 'assistant' ? item.text : ''))).toEqual([
      'Older',
      'Older reply',
      'Newer',
    ])
    expect(model.prependRecords(olderRecords, false)).toBe(0)
    view = model.getSnapshot()
    expect(view.items).toHaveLength(3)
  })
})

describe('assistant stream frames', () => {
  const frame = (value: AssistantStreamFrame) => ({ type: 'assistant-stream' as const, frame: value })

  test('assembles reasoning and text blocks, then clears them when the durable message lands', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot([]))
    model.applyFrame(frame({ type: 'start', attemptId: 'a1', revision: 1, turn: 1, step: 1 }))
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 2,
        index: 0,
        time: 1,
        chunk: { type: 'block-start', index: 0, blockType: 'reasoning' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 3,
        index: 1,
        time: 2,
        chunk: { type: 'reasoning-delta', index: 0, text: 'Think ' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 4,
        index: 2,
        time: 3,
        chunk: { type: 'reasoning-delta', index: 0, text: 'hard' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 5,
        index: 3,
        time: 4,
        chunk: { type: 'block-start', index: 1, blockType: 'text' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 6,
        index: 4,
        time: 5,
        chunk: { type: 'text-delta', index: 1, text: 'Hel' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 7,
        index: 5,
        time: 6,
        chunk: { type: 'text-delta', index: 1, text: 'lo' },
      }),
    )
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 8,
        index: 6,
        time: 7,
        chunk: { type: 'tool-call-delta', index: 2, name: 'read', argumentsDelta: '{"path":' },
      }),
    )
    let streaming = model.getSnapshot().streaming
    expect(streaming?.blocks.find((block) => block.index === 0)).toMatchObject({
      type: 'reasoning',
      text: 'Think hard',
    })
    expect(streaming?.blocks.find((block) => block.index === 1)).toMatchObject({ type: 'text', text: 'Hello' })
    expect(streaming?.blocks.find((block) => block.index === 2)).toMatchObject({ type: 'tool-call', name: 'read' })
    // block-end replaces the accumulated text with the authoritative complete block
    model.applyFrame(
      frame({
        type: 'chunk',
        attemptId: 'a1',
        revision: 9,
        index: 7,
        time: 8,
        chunk: { type: 'block-end', index: 1, block: { type: 'text', text: 'Hello!' } },
      }),
    )
    streaming = model.getSnapshot().streaming
    expect(streaming?.blocks.find((block) => block.index === 1)?.text).toBe('Hello!')
    model.applyFrame(
      record(1, 'assistant/message', {
        turn: 1,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] },
      }),
    )
    expect(model.getSnapshot().streaming).toBeNull()
    expect(model.getSnapshot().items.at(-1)).toMatchObject({ kind: 'assistant', text: 'Hello!' })
  })

  test('clears streaming on a terminal frame or abandoned attempt', () => {
    const model = new SessionModel({ sessionId: 's', address: { kind: 'session', sessionId: 's' } })
    model.loadSnapshot(snapshot([]))
    model.applyAssistantFrame({ type: 'start', attemptId: 'a1', revision: 1, turn: 1, step: 1 })
    expect(model.getSnapshot().streaming?.attemptId).toBe('a1')
    model.applyAssistantFrame({ type: 'end', attemptId: 'a1', revision: 2, index: 0, outcome: { kind: 'abandoned' } })
    expect(model.getSnapshot().streaming).toBeNull()
    model.applyAssistantFrame({ type: 'start', attemptId: 'a2', revision: 1, turn: 1, step: 1 })
    model.applyAssistantFrame({
      type: 'end',
      attemptId: 'different',
      revision: 2,
      index: 0,
      outcome: { kind: 'abandoned' },
    })
    expect(model.getSnapshot().streaming?.attemptId).toBe('a2')
  })
})
