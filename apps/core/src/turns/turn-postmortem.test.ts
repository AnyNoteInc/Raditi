import { describe, expect, it } from 'vitest'

import { postmortemArgs, postmortemText, type PostmortemFacts } from './turn-postmortem.ts'

const taskId = '01a22142-4ecb-7dfb-8720-2d3721bf10b3'
const turnId = '00000000-0000-4000-8000-000000000009'
const at = (hms: string) => new Date(`2026-11-28T${hms}.000Z`)

const facts: PostmortemFacts = {
  task: { id: taskId, status: 'done', attempt: 1, createdAt: at('08:25:20') },
  turns: [
    {
      id: turnId,
      turnNo: 1,
      status: 'completed',
      driver: 'opencode',
      startedAt: at('08:25:23'),
      finishedAt: at('08:42:48'),
      failureReason: null,
    },
  ],
  events: [
    {
      id: 1n,
      turnId,
      type: 'turn.lifecycle',
      createdAt: at('08:25:49'),
      payload: { phase: 'running', epoch: 1 },
    },
    {
      id: 2n,
      turnId,
      type: 'turn.output',
      createdAt: at('08:33:48'),
      payload: {
        events: [
          { type: 'reasoning', text: 'Wikipedia answers 429, let me try the browser' },
          {
            type: 'tool_call',
            tool: 'webfetch',
            ok: false,
            code: 'http_429',
            durationMs: 1200,
            host: 'ru.wikipedia.org',
          },
          { type: 'command', command: 'sleep 30', exitCode: 0 },
          { type: 'usage', usage: {} },
        ],
      },
    },
    { id: 3n, turnId, type: 'feed.result', createdAt: at('08:42:30'), payload: {} },
    {
      id: 4n,
      turnId,
      type: 'turn.lifecycle',
      createdAt: at('08:42:48'),
      payload: { phase: 'completed' },
    },
  ],
  usage: [
    {
      turnId,
      occurredAt: at('08:29:17'),
      inputUncached: 28_829,
      cacheRead: 0,
      output: 12_351,
      reasoning: 11_621,
      costRub: '6.8100000000',
      estimated: false,
    },
    {
      turnId,
      occurredAt: at('08:36:40'),
      inputUncached: 1_000,
      cacheRead: 212_543,
      output: 16,
      reasoning: 0,
      costRub: '5.2200000000',
      estimated: false,
    },
  ],
  calls: [
    {
      turnNo: 1,
      startedAt: at('08:29:10'),
      finishedAt: at('08:29:17'),
      route: 'chat',
      state: 'completed',
      upstreamStatus: 200,
      signal: null,
      signalCode: null,
    },
    {
      turnNo: 1,
      startedAt: at('08:34:00'),
      finishedAt: at('08:34:05'),
      route: 'chat',
      state: 'failed',
      upstreamStatus: 429,
      signal: 'transient',
      signalCode: 'zai_http_429',
    },
  ],
  searches: [{ turnNo: 1, createdAt: at('08:29:33'), status: 'refused_turn', latencyMs: 0 }],
  refusals: [
    {
      turnNo: 1,
      createdAt: at('08:29:17'),
      kind: 'create',
      result: 'refused',
      refusal: 'skeleton',
    },
  ],
}

describe('postmortemArgs', () => {
  it('reads a task id, a turn and the switches', () => {
    expect(postmortemArgs(['--', taskId, '--turn', '2', '--text'])).toEqual({
      taskId,
      turn: 2,
      text: true,
      json: false,
    })
    expect(postmortemArgs(['--task', taskId, '--json', '--text'])).toMatchObject({
      taskId,
      json: true,
    })
    // The facts hold the turn's texts whole: only with --text.
    expect(() => postmortemArgs(['--task', taskId, '--json'])).toThrow('--text')
    expect(postmortemArgs(['--help'])).toBeNull()
  })

  it('refuses no id, a bad id and an unknown key', () => {
    expect(() => postmortemArgs([])).toThrow(/uuid/)
    expect(() => postmortemArgs(['not-a-uuid'])).toThrow(/uuid/)
    expect(() => postmortemArgs([taskId, '--snapshot'])).toThrow(/--snapshot/)
  })
})

describe('postmortemText', () => {
  it('prints one timeline in UTC with the sums of the turn', () => {
    const lines = postmortemText(facts, { taskId, text: false, json: false })
    expect(lines[0]).toContain(`Задача ${taskId}: done`)
    expect(lines).toContain(
      `── Ход 1 (${turnId}): completed, opencode, 08:25:23 → 08:42:48 (17 мин 25 с)`,
    )
    const timeline = lines.filter((line) => line.startsWith('['))
    expect(timeline).toEqual([
      '[08:25:49] phase   running',
      '[08:29:17] model   #1 ctx 28 829 (кэш 0) → вывод 12 351 (мысли 11 621) 6.81 ₽',
      '[08:29:17] artifact create refused refusal=skeleton',
      '[08:29:33] search  refused_turn 0 мс',
      '[08:33:48] think   (45 зн.)',
      '[08:33:48] tool    webfetch ok=false code=http_429 1.2 с host=ru.wikipedia.org',
      '[08:33:48] command exit=0 (8 зн.)',
      '[08:34:00] gateway chat failed upstream=429 signal=transient code=zai_http_429 (5 с)',
      '[08:36:40] model   #2 ctx 213 543 (кэш 212 543) → вывод 16 (мысли 0) 5.22 ₽',
      '[08:42:30] row     feed.result',
      '[08:42:48] phase   completed',
    ])
    expect(lines).toContain(
      '   итог: шагов 2, max_ctx 213 543, вывод 12 367 (мысли 11 621), 12.03 ₽',
    )
    expect(lines).toContain(
      '   инструменты: 1, плохих 1, самая длинная серия 1; исследование 1 из 1 неудачно (100%)',
    )
    expect(lines).toContain('   коды: http_429×1')
    expect(lines).toContain('   turn.audit: нет')
  })

  it('shows the start of texts only when asked', () => {
    const lines = postmortemText(facts, { taskId, text: true, json: false })
    expect(lines).toContain('[08:33:48] think   Wikipedia answers 429, let me try the browser')
    expect(lines).toContain('[08:33:48] command exit=0 sleep 30')
  })

  it('keeps to the turn asked for and names a missing task', () => {
    expect(postmortemText(facts, { taskId, turn: 2, text: false, json: false })).toContain(
      'Ходов нет.',
    )
    expect(postmortemText({ ...facts, task: null }, { taskId, text: false, json: false })).toEqual([
      `Задача ${taskId} не найдена.`,
    ])
  })
})
