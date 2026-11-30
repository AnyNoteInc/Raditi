import { readFileSync } from 'node:fs'

import {
  agentEventSchema,
  agentOutputLimits,
  COMMAND_OUTPUT_GAP,
  turnResultSchema,
  type AgentDriver,
  type AgentEvent,
} from '@repo/domain'
import { describe, expect, it } from 'vitest'

import {
  events as boundedEvents,
  escapeControlsInStrings,
  MAX_EVENTS_PER_LINE,
  MAX_JSONL_BYTES,
} from './jsonl.ts'
import { createOpencodeDriver } from './opencode.ts'
import { RESULT_SIZE_NOTE } from './output-schema.ts'

const opencode = createOpencodeDriver({ image: `raditi/sbx-wordpress@sha256:${'a'.repeat(64)}` })

const expectedResult = {
  summary: 'Обновлён заголовок',
  change_type: 'code',
  client_message: 'Заголовок обновлён. Вы можете применить изменение.',
  files_changed: ['index.html'],
  questions: [],
  needs_approval: false,
  risk: 'low',
}
const finalText = JSON.stringify(expectedResult)

function fixture(driver: AgentDriver): AgentEvent[] {
  return readFileSync(new URL(`./fixtures/${driver.id}.jsonl`, import.meta.url), 'utf8')
    .trimEnd()
    .split('\n')
    .flatMap((line) => driver.parseEvent(line))
}
const parse = (driver: AgentDriver, value: unknown) => driver.parseEvent(JSON.stringify(value))

describe('pinned upstream JSONL fixture', () => {
  it('adds OpenCode reasoning once and does not complete after a tool-calls step', () => {
    expect(fixture(opencode)).toEqual([
      { type: 'started', nativeSessionId: 'ses_test' },
      { type: 'reasoning', text: 'Сначала посмотрю, где лежит главная страница.' },
      {
        type: 'todo_list',
        items: [
          { text: 'Найти главную страницу', status: 'completed' },
          { text: 'Обновить заголовок', status: 'in_progress' },
          { text: 'Проверить страницу', status: 'pending' },
        ],
      },
      { type: 'tool_call', tool: 'bash', ok: true, durationMs: 1 },
      {
        type: 'command',
        command: 'pwd',
        exitCode: 0,
        output: '/workspace/repo\n',
        outputCut: false,
      },
      { type: 'tool_call', tool: 'write', ok: true, durationMs: 0 },
      { type: 'file_change', path: 'index.html', change: 'update' },
      { type: 'tool_call', tool: 'site_info', ok: true, durationMs: 0 },
      {
        type: 'usage',
        usage: { inputUncached: 50, cacheRead: 40, cacheWrite: 10, output: 20, reasoning: 5 },
      },
      { type: 'started', nativeSessionId: 'ses_test' },
      { type: 'message', text: finalText },
      {
        type: 'usage',
        usage: { inputUncached: 20, cacheRead: 10, cacheWrite: 0, output: 10, reasoning: 2 },
      },
      { type: 'completed' },
    ])
  })

  // Two payloads go on by design: what a command printed (owner's request of 09.11.2026) and the
  // items of the agent's to-do list, its words to the client (docs/plan/89-agent-todos.md, ТД2) —
  // without their priority and the tool's answer to the model.
  it('emits only domain events, keeps payloads private but what a command printed and the to-do items, and extracts the final result', () => {
    const result = fixture(opencode)
    for (const event of result) expect(agentEventSchema.safeParse(event).success).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(
      /private tool response|private tool input|cost|tool_calls|priority|todowrite|2 todos/,
    )
    expect(opencode.extractResult(result, null)).toEqual(expectedResult)
  })
})

describe("what a command printed (owner's request of 09.11.2026)", () => {
  const bash = (state: Record<string, unknown>) => ({
    type: 'tool_use',
    sessionID: 'ses_test',
    part: { type: 'tool', tool: 'bash', state: { input: { command: 'ls' }, ...state } },
  })

  it('carries the output, and its start and end when it is long', () => {
    const long = `${'a'.repeat(5000)}КОНЕЦ`
    const [, command] = parse(
      opencode,
      bash({ status: 'completed', output: long, metadata: { exit: 0 } }),
    )
    expect(command).toMatchObject({ type: 'command', outputCut: true })
    const output = (command as { output: string }).output
    expect(output.length).toBeLessThanOrEqual(4000)
    expect(output.startsWith('aaa')).toBe(true)
    expect(output.endsWith('КОНЕЦ')).toBe(true)
    expect(output).toContain('\n…\n')
    expect(agentEventSchema.safeParse(command).success).toBe(true)
  })

  it('says the output was cut when OpenCode cut it, and has none when there is none', () => {
    expect(
      parse(
        opencode,
        bash({ status: 'error', output: 'x', metadata: { exit: 1, truncated: true } }),
      )[1],
    ).toEqual({ type: 'command', command: 'ls', exitCode: 1, output: 'x', outputCut: true })
    expect(parse(opencode, bash({ status: 'completed', metadata: { exit: 0 } }))[1]).toEqual({
      type: 'command',
      command: 'ls',
      exitCode: 0,
    })
  })
})

describe("the model's reasoning (docs/plan/61-chats-first.md, К32)", () => {
  const row = (text: unknown, type = 'reasoning') => ({
    type,
    sessionID: 'ses_test',
    part: { type, text, time: { start: 1, end: 2 } },
  })

  it('reads a row of its own, and never takes a result from it', () => {
    expect(parse(opencode, row('Подумаю.'))).toEqual([{ type: 'reasoning', text: 'Подумаю.' }])
    const thought = parse(opencode, row(JSON.stringify({ ...expectedResult, summary: 'Мысль' })))
    expect(thought).toMatchObject([{ type: 'reasoning' }])
    const started = { type: 'started', nativeSessionId: 'ses_test' } as const
    const completed = { type: 'completed' } as const
    expect(opencode.extractResult([started, ...thought, completed], null)).toBeNull()
    const said = { type: 'message', text: finalText } as const
    expect(opencode.extractResult([started, said, ...thought, completed], null)).toEqual(
      expectedResult,
    )
  })

  // The end of a thought is where the model decides what to do next (plan 101, Б8).
  it('clips a long thought to the limit of a message, keeping its head and its end', () => {
    const limit = agentOutputLimits.messageText
    const value = `НАЧАЛО${'я'.repeat(limit)}КОНЕЦ`
    const [event] = parse(opencode, row(value))
    expect(event?.type).toBe('reasoning')
    const { text } = event as { text: string }
    expect(text).toHaveLength(limit)
    const [head, tail] = text.split(COMMAND_OUTPUT_GAP) as [string, string]
    expect(head.startsWith('НАЧАЛО')).toBe(true)
    expect(tail.endsWith('КОНЕЦ')).toBe(true)
    expect(head.length).toBe(Math.ceil((limit - COMMAND_OUTPUT_GAP.length) * 0.75))
    expect(text).not.toContain('[Вывод обрезан]')
  })

  it('never splits a pair at either side of the gap of a thought', () => {
    const limit = agentOutputLimits.messageText
    const keep = limit - COMMAND_OUTPUT_GAP.length
    const headRoom = Math.ceil(keep * 0.75)
    const tailRoom = keep - headRoom
    // A pair across both cuts: the head ends and the tail starts in the middle of one.
    const value = `${'a'.repeat(headRoom - 1)}😀${'b'.repeat(500)}😀${'c'.repeat(tailRoom - 1)}`
    const [event] = parse(opencode, row(value))
    const { text } = event as { text: string }
    expect(text.isWellFormed()).toBe(true)
    expect(text).toBe(`${'a'.repeat(headRoom - 1)}${COMMAND_OUTPUT_GAP}${'c'.repeat(tailRoom - 1)}`)
  })

  it('keeps a text of exactly the limit whole', () => {
    const text = 'я'.repeat(agentOutputLimits.messageText)
    expect(parse(opencode, row(text))).toEqual([{ type: 'reasoning', text }])
  })

  describe('text jsonb would refuse: the row must not cost the turn', () => {
    const limit = agentOutputLimits.messageText - '\n[Вывод обрезан]'.length
    const textRow = (value: string) => ({ type: 'text', part: { type: 'text', text: value } })
    const shown = (row: unknown) => (parse(opencode, row)[0] as { text: string }).text

    it('keeps a message whole at a pair the limit falls in', () => {
      const rowOf = textRow
      const value = `${'a'.repeat(limit - 1)}😀${'b'.repeat(100)}`
      const clipped = shown(rowOf(value))
      expect(clipped.isWellFormed()).toBe(true)
      expect(clipped).toBe(`${'a'.repeat(limit - 1)}\n[Вывод обрезан]`)
      // The same text one unit earlier: the pair fits, and stays.
      const fits = `${'a'.repeat(limit - 2)}😀${'b'.repeat(100)}`
      expect(shown(rowOf(fits))).toBe(`${'a'.repeat(limit - 2)}😀\n[Вывод обрезан]`)
    })

    it.each([
      ['reasoning', row],
      ['a message', textRow],
    ])('drops U+0000 and half of a pair from %s, wherever they stand', (_, rowOf) => {
      expect(shown(rowOf('до\u0000после'))).toBe('допосле')
      const lone = shown(rowOf('до\ud83dпосле'))
      expect(lone.isWellFormed()).toBe(true)
      expect(lone).toBe('до\ufffdпосле')
    })

    it('counts the limit after U+0000 is gone: a text that comes down to it is not clipped', () => {
      const value = 'я'.repeat(agentOutputLimits.messageText)
      expect(shown(row(`${value}\u0000`))).toBe(value)
    })

    it('reads nothing from reasoning that is U+0000 alone', () => {
      expect(parse(opencode, row('\u0000\u0000'))).toEqual([])
    })

    it('holds for the shorter texts of a turn too', () => {
      const command = `${'a'.repeat(agentOutputLimits.command - 1)}😀`
      const events = parse(opencode, {
        type: 'tool_use',
        part: {
          type: 'tool',
          tool: 'bash',
          state: { status: 'completed', input: { command }, output: '' },
        },
      })
      const ran = events.find((event) => event.type === 'command')
      expect(ran?.command).toBe('a'.repeat(agentOutputLimits.command - 1))
    })
  })

  it('reads nothing from a row that is empty, of another shape or of a mixed type', () => {
    for (const value of ['', '  \n', 7, null, undefined, ['слова']])
      expect(parse(opencode, row(value))).toEqual([])
    expect(parse(opencode, { type: 'reasoning', part: { type: 'text', text: 'нет' } })).toEqual([])
    expect(parse(opencode, { type: 'reasoning', text: 'нет' })).toEqual([])
  })
})

describe("the wrapper's drafts in pieces (plan 101, Б8)", () => {
  const row = (fields: Record<string, unknown>) =>
    opencode.parseEvent(JSON.stringify({ type: 'raditi_draft', ...fields }))

  it('reads a piece with its offset, and a whole draft without one', () => {
    expect(row({ kind: 'text', from: 0, text: 'Открываю ' })).toEqual([
      { type: 'draft', kind: 'text', from: 0, text: 'Открываю ' },
    ])
    expect(row({ kind: 'reasoning', from: 9, text: '  ' })).toEqual([
      { type: 'draft', kind: 'reasoning', from: 9, text: '  ' },
    ])
    expect(row({ kind: 'text', text: 'Открываю сайт' })).toEqual([
      { type: 'draft', kind: 'text', text: 'Открываю сайт' },
    ])
  })

  it('drops a piece with a bad offset, a blank start, or one ending past a message', () => {
    const limit = agentOutputLimits.messageText
    for (const fields of [
      { kind: 'text', from: -1, text: 'x' },
      { kind: 'text', from: 1.5, text: 'x' },
      { kind: 'text', from: '3', text: 'x' },
      { kind: 'text', from: null, text: 'x' },
      { kind: 'text', from: 0, text: '   ' },
      { kind: 'text', from: 4, text: '' },
      { kind: 'text', from: limit - 1, text: 'xy' },
      { kind: 'text', text: '  ' },
    ])
      expect(row(fields)).toEqual([])
    expect(row({ kind: 'text', from: limit - 2, text: 'xy' })).toHaveLength(1)
  })
})

describe('untrusted stdout boundary', () => {
  const driver = opencode

  it.each(['', 'not json', '{', '[]', 'null', '42', '"text"', '{}', '{"type":"future.event"}'])(
    'ignores unknown or malformed line %s',
    (line) => {
      expect(driver.parseEvent(line)).toEqual([])
    },
  )

  it('ignores prototype keys, excessive depth, non-finite numbers and oversized UTF-8 input', () => {
    const lines = [
      '{"__proto__":{"polluted":true}}',
      '{"constructor":{"prototype":{"polluted":true}}}',
      '{"nested":' + '['.repeat(40) + '0' + ']'.repeat(40) + '}',
      '{"value":1e999}',
      '{"text":"' + 'я'.repeat(MAX_JSONL_BYTES / 2) + '"}',
      ' '.repeat(MAX_JSONL_BYTES + 1),
    ]
    for (const line of lines) expect(driver.parseEvent(line)).toEqual([])
    expect({}).not.toHaveProperty('polluted')
  })

  it('does not throw for random JSON values and invalid known event fields', () => {
    for (const value of [
      false,
      [],
      { type: 1 },
      { type: 'text', part: [] },
      { type: 'text', part: { type: 'text', text: {} } },
      { type: 'tool_use', part: { type: 'tool', tool: 'bash', state: [null, 1] } },
      { type: 'step_finish', part: { type: 'step-finish', reason: 'stop', tokens: [null, 1] } },
      { type: 'error', error: [] },
    ]) {
      expect(() => parse(driver, value)).not.toThrow()
    }
  })

  // What a finished turn's output looks like around its messages. OpenCode prints no
  // end-of-turn row, so its driver also requires the output to end with an answer step.
  const turn = (...messages: string[]): AgentEvent[] => [
    { type: 'started', nativeSessionId: 'ses_test' },
    ...messages.map((text): AgentEvent => ({ type: 'message', text })),
    { type: 'completed' },
  ]

  it('accepts only the current, valid final JSON object, optionally in one code fence', () => {
    expect(driver.extractResult(turn(''), finalText)).toEqual(expectedResult)
    expect(driver.extractResult(turn(''), `\`\`\`json\n${finalText}\n\`\`\``)).toEqual(
      expectedResult,
    )
    expect(driver.extractResult(turn(finalText), null)).toEqual(expectedResult)
    expect(driver.extractResult(turn(finalText), 'broken final')).toBeNull()
    expect(driver.extractResult(turn(finalText, 'broken final'), null)).toBeNull()
    expect(
      driver.extractResult([...turn(''), { type: 'failed', reason: 'failed' }], finalText),
    ).toBeNull()
    // A failure reported before a complete answer is a failure of the turn all the same.
    expect(
      driver.extractResult([{ type: 'failed', reason: 'failed' }, ...turn(finalText)], null),
    ).toBeNull()
    for (const value of [
      '[]',
      '{}',
      finalText + finalText,
      `prefix ${finalText}`,
      '{"__proto__":{}}',
      'x'.repeat(MAX_JSONL_BYTES + 1),
    ]) {
      expect(driver.extractResult(turn(''), value)).toBeNull()
    }
    expect(
      driver.extractResult(turn(''), JSON.stringify({ ...expectedResult, risk: 'impossible' })),
    ).toBeNull()
    expect(
      driver.extractResult(
        turn(''),
        JSON.stringify({ ...expectedResult, secret: 'must not pass' }),
      ),
    ).toBeNull()
  })

  // What GLM wrote in task 01a204e8 (22.11.2026): a multi-line client_message with real line
  // breaks inside the JSON string, which JSON.parse refuses.
  it('accepts a result whose strings hold raw line breaks and tabs, as the model meant them', () => {
    const result = {
      ...expectedResult,
      client_message: 'Здравствуйте!\n\nПОДПИСКА:\n\t• Lite, "кавычки" и \\ слеш\r\n',
    }
    const raw = JSON.stringify({ ...expectedResult, client_message: '@' }).replace(
      '"@"',
      () => '"Здравствуйте!\n\nПОДПИСКА:\n\t• Lite, \\"кавычки\\" и \\\\ слеш\r\n"',
    )
    expect(() => JSON.parse(raw) as unknown).toThrow()
    expect(driver.extractResult(turn(''), raw)).toEqual(result)
    expect(driver.extractResult(turn(raw), null)).toEqual(result)
    expect(driver.extractResult(turn(''), `\`\`\`json\n${raw}\n\`\`\``)).toEqual(result)
    // The repair turns no other text into a result, and the schema still decides.
    expect(driver.extractResult(turn(''), `prefix ${raw}`)).toBeNull()
    expect(driver.extractResult(turn(''), raw.replace('"low"', '"lo\nw"'))).toBeNull()
  })
})

describe('escapeControlsInStrings', () => {
  it('escapes control characters inside strings only, and keeps escapes as they are', () => {
    expect(escapeControlsInStrings('{\n  "a": "x\ny\tz\u0001",\n  "b": "\\"\n"\n}')).toBe(
      '{\n  "a": "x\\ny\\tz\\u0001",\n  "b": "\\"\\n"\n}',
    )
    expect(escapeControlsInStrings('{"a":"\\\\"}\n')).toBe('{"a":"\\\\"}\n')
  })
})

describe('OpenCode 1.18.34 turns recorded by the G1 spike', () => {
  const turns = JSON.parse(
    readFileSync(new URL('./fixtures/opencode-turns.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown[]>
  const eventsOf = (name: string) => turns[name]!.flatMap((row) => parse(opencode, row))
  const types = (name: string) => eventsOf(name).map((event) => event.type)
  const failures = (name: string) =>
    eventsOf(name).flatMap((event) => (event.type === 'failed' ? [event.reason] : []))
  const session = (id: number) => `ses_${String(id).padStart(26, '0')}`
  const step = (text?: string): AgentEvent[] => [
    { type: 'started', nativeSessionId: 'ses_test' },
    ...(text === undefined ? [] : [{ type: 'message', text } as const]),
    { type: 'completed' },
  ]

  it('does not take the stop of a context compaction for the end of the turn', () => {
    const events = eventsOf('compaction')
    expect(events.map((event) => event.type)).toEqual([
      'started',
      'tool_call',
      'command',
      'usage',
      // The compaction request: its summary, then the stop of that step.
      'started',
      'message',
      'usage',
      'completed',
      // The CLI's own «Continue if you have next steps…», outside any step.
      'message',
      'started',
      'message',
      'usage',
      'completed',
    ])
    expect(turnResultSchema.safeParse(opencode.extractResult(events, null)).success).toBe(true)
    // Cut after the compaction: neither its summary nor the CLI's own line is a result, and
    // once the CLI's line or a new step followed, no text of that output is.
    for (const cut of [8, 9, 10])
      expect(opencode.extractResult(events.slice(0, cut), null)).toBe(null)
    for (const cut of [9, 10])
      expect(opencode.extractResult(events.slice(0, cut), finalText)).toBeNull()
  })

  it('refuses a run that exits 0 without a final answer step', () => {
    // A rejected permission request ends the run after a tool-calls step, exit code 0.
    const rejected = eventsOf('permission-request-rejected')
    expect(rejected).toEqual([
      { type: 'started', nativeSessionId: session(422) },
      // A rejected permission is no failure the closed set of codes names.
      { type: 'tool_call', tool: 'bash', ok: false, durationMs: 118 },
      { type: 'command', command: 'echo denied-marker', exitCode: null },
      expect.objectContaining({ type: 'usage' }),
    ])
    expect(opencode.extractResult(rejected, null)).toBeNull()
    // An earlier answer does not count once another step followed it.
    expect(opencode.extractResult([...step(finalText), ...rejected], null)).toBeNull()
    expect(opencode.extractResult([...step(finalText), ...rejected], finalText)).toBeNull()
    // A stop step without its own text, an answer outside a step, no step at all.
    expect(opencode.extractResult([...step(finalText), ...step()], null)).toBeNull()
    expect(opencode.extractResult([...step(), { type: 'message', text: finalText }], null)).toBe(
      null,
    )
    expect(opencode.extractResult([{ type: 'message', text: finalText }], null)).toBeNull()
    expect(opencode.extractResult([], finalText)).toBeNull()
    expect(opencode.extractResult(step(finalText), null)).toEqual(expectedResult)
  })

  it('takes no result from a turn that went on to an answer step after an error', () => {
    // What the CLI printed after a refused request it read as a context overflow (measured on
    // 1.18.34): the error, a compaction step, and one more step with a complete answer; the
    // process exits with code 1.
    const overflow = eventsOf('context-overflow').filter((event) => event.type === 'failed')
    expect(overflow).not.toHaveLength(0)
    const events = [...overflow.slice(0, 1), ...step('Summary of the session.'), ...step(finalText)]
    expect(opencode.extractResult(events, null)).toBeNull()
    expect(opencode.extractResult(events, finalText)).toBeNull()
    // The same two steps without the error are a turn with its result.
    expect(opencode.extractResult(events.slice(1), null)).toEqual(expectedResult)
  })

  it('names the kind, the status and the gateway code of a refusal, never the address', () => {
    expect(failures('refusal-http-403')).toEqual([
      'APIError 403 raditi_budget: The budget of this turn is spent.',
    ])
    expect(failures('refusal-in-stream')).toEqual([
      'UnknownError raditi_budget: The budget of this turn is spent.',
    ])
    expect(types('refusal-after-tool')).toEqual([
      'started',
      'tool_call',
      'command',
      'usage',
      'started',
      'failed',
    ])
    expect(failures('retry-exhausted')).toEqual(['APIError 503 raditi_busy: The gateway is busy.'])
    expect(failures('context-overflow')).toEqual([
      'ContextOverflowError raditi_policy: The request has too many tokens for this turn.',
      'ContextOverflowError raditi_policy: The request has too many tokens for this turn.',
    ])
    for (const name of Object.keys(turns))
      expect(JSON.stringify(eventsOf(name))).not.toMatch(/sandbox-gw|responseBody|metadata/)
  })

  // OpenCode 2 continues an answer cut at its output limit and asks again after `error` and
  // `unknown`; a failure always ends with an `error` row (docs/plan/105-opencode-v2-spike.md,
  // point 8). A step that ends otherwise than with `stop` is no end and no failure by itself.
  it('takes only an error row for a failure, and a step without `stop` for no result', () => {
    expect(failures('finish-content-filter')).toEqual([
      "ContentFilterError: The response was blocked by the provider's content filter",
    ])
    expect(types('finish-length')).toEqual(['started', 'message', 'usage'])
    expect(failures('finish-unknown')).toEqual([])
    for (const name of ['finish-content-filter', 'finish-length', 'finish-unknown'])
      expect(opencode.extractResult(eventsOf(name), finalText)).toBeNull()
    for (const reason of ['error', 'length', 'unknown', 'content-filter', 'tool-calls', 'x\n'])
      expect(
        parse(opencode, { type: 'step_finish', part: { type: 'step-finish', reason } }),
      ).toEqual([])
    // The rows of OpenCode 2.4.2 for a refused request, for one it asks again, for a helper.
    expect(
      parse(opencode, {
        type: 'error',
        error: {
          type: 'provider.auth',
          message: 'The budget of this turn is spent.',
          status: 403,
          response: {
            body: '{"error":{"code":"raditi_budget","message":"The budget of this turn is spent."}}',
          },
        },
      }),
    ).toEqual([
      {
        type: 'failed',
        reason: 'provider.auth 403 raditi_budget: The budget of this turn is spent.',
      },
    ])
    expect(
      parse(opencode, { type: 'retry', attempt: 2, error: { type: 'provider.internal' } }),
    ).toEqual([])
    expect(
      parse(opencode, { type: 'background_wait', jobs: [{ id: 'j', kind: 'subagent' }] }),
    ).toEqual([])
  })

  // Rows of OpenCode 2.4.2 as the spike recorded them (docs/plan/105-opencode-v2-spike.md, point 2).
  it('reads the tools of OpenCode 2: shell, a bash call run as shell, write with its path', () => {
    const tool = (name: string, state: Record<string, unknown>) =>
      parse(opencode, { type: 'tool_use', part: { type: 'tool', tool: name, state } })
    const wrapped = (metadata: Record<string, unknown>, texts: string[]) => ({
      metadata,
      content: texts.map((text) => ({ type: 'text', text })),
      providerCall: { executed: false },
    })
    expect(
      tool('shell', {
        status: 'completed',
        input: { command: 'echo second-shell', description: 'x' },
        output: 'second-shell\n',
        metadata: wrapped({ status: 'completed', truncated: false, exit: 0 }, ['second-shell\n']),
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'shell', ok: true },
      {
        type: 'command',
        command: 'echo second-shell',
        exitCode: 0,
        output: 'second-shell\n',
        outputCut: false,
      },
    ])
    // The CLI ran `bash` as `shell` and put a note of its own in place of the output.
    const note =
      '<tool-repair>\nThere is no "bash" tool, so this ran as "shell". Call "shell" next time.\n</tool-repair>'
    expect(
      tool('bash', {
        status: 'completed',
        input: { command: 'id -u; exit 3' },
        output: note,
        metadata: wrapped({ status: 'completed', truncated: true, exit: 3 }, [
          note,
          '10001\n',
          'Exit code: 3',
        ]),
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'bash', ok: true },
      {
        type: 'command',
        command: 'id -u; exit 3',
        exitCode: 3,
        output: '10001\n\nExit code: 3',
        outputCut: true,
      },
    ])
    expect(
      tool('write', {
        status: 'completed',
        input: { content: 'new file\n', path: 'hello.txt' },
        output: 'Created file successfully: hello.txt',
        metadata: wrapped({ truncated: false }, ['Created file successfully: hello.txt']),
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'write', ok: true },
      { type: 'file_change', path: 'hello.txt', change: 'add' },
    ])
    expect(
      tool('write', {
        status: 'completed',
        input: { content: 'x', path: '/workspace/repo/old.txt' },
        output: 'Wrote file successfully: old.txt',
        metadata: wrapped({ truncated: false }, ['Wrote file successfully: old.txt']),
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'write', ok: true },
      { type: 'file_change', path: 'old.txt', change: 'update' },
    ])
    // A path outside the working copy, or one that climbs out of it, is no change of the site.
    for (const path of ['/etc/x', '../x', 'a/../../x'])
      expect(
        tool('write', {
          status: 'completed',
          input: { path },
          output: 'Created file successfully',
        }),
      ).toEqual([{ type: 'tool_call', tool: 'write', ok: true }])
    // A tool the CLI does not have: OpenCode 2 prints the call under its name, failed.
    expect(
      tool('no_such_tool', {
        status: 'error',
        input: { x: 1 },
        error: 'No tool named "no_such_tool"',
      }),
    ).toEqual([{ type: 'tool_call', tool: 'no_such_tool', ok: false }])
  })

  it('reports written and edited files of the working copy, and a tool the CLI did not have', () => {
    const tool = (name: string, state: Record<string, unknown>) =>
      parse(opencode, { type: 'tool_use', part: { type: 'tool', tool: name, state } })
    expect(
      tool('write', {
        status: 'completed',
        input: { filePath: '/workspace/repo/wp-content/new.php', content: 'private' },
        metadata: { filepath: '/workspace/repo/wp-content/new.php', exists: false },
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'write', ok: true },
      { type: 'file_change', path: 'wp-content/new.php', change: 'add' },
    ])
    expect(
      tool('edit', {
        status: 'completed',
        input: { filePath: '/workspace/repo/index.php', oldString: 'a', newString: 'b' },
        metadata: { diff: 'private diff', filediff: { file: '/workspace/repo/index.php' } },
      }),
    ).toEqual([
      { type: 'tool_call', tool: 'edit', ok: true },
      { type: 'file_change', path: 'index.php', change: 'update' },
    ])
    // A refused or failed write changed nothing; a file outside the working copy is not a change
    // of the site.
    expect(
      tool('write', { status: 'error', input: { filePath: '/workspace/repo/a.txt' }, error: 'x' }),
    ).toEqual([{ type: 'tool_call', tool: 'write', ok: false }])
    for (const filePath of [
      '/workspace/inbox/a.txt',
      '/etc/passwd',
      '/workspace/repo/../inbox/a.txt',
      '/workspace/repo/a\nb',
      '/workspace/repo/',
      42,
    ])
      expect(tool('write', { status: 'completed', input: { filePath }, metadata: {} })).toEqual([
        { type: 'tool_call', tool: 'write', ok: true },
      ])
    expect(
      tool('invalid', {
        status: 'completed',
        input: { tool: 'webfetch', error: "Model tried to call unavailable tool 'webfetch'." },
        output: 'The arguments provided to the tool are invalid',
      }),
    ).toEqual([{ type: 'tool_call', tool: 'webfetch', ok: false, code: 'unknown_tool' }])
    expect(tool('invalid', { status: 'completed', input: {} })).toEqual([
      { type: 'tool_call', tool: 'invalid', ok: false },
    ])
  })

  it('names a tool of the platform MCP server by its own name, as the other drivers do', () => {
    const tool = (name: string, state: Record<string, unknown> = { status: 'completed' }) =>
      parse(opencode, { type: 'tool_use', part: { type: 'tool', tool: name, state } })
    // The pinned CLI names a tool of an MCP server `<server>_<tool>`; the server is the driver's.
    expect(tool('raditi_wp_rest')).toEqual([{ type: 'tool_call', tool: 'wp_rest', ok: true }])
    expect(tool('raditi_wp_rest', { status: 'error', error: 'private' })).toEqual([
      { type: 'tool_call', tool: 'wp_rest', ok: false },
    ])
    // Once: what follows the prefix is the tool's name, whatever it looks like.
    expect(tool('raditi_raditi_x')).toEqual([{ type: 'tool_call', tool: 'raditi_x', ok: true }])
    // A tool of the CLI itself, and a name that only begins with the same letters.
    for (const name of ['bash', 'read', 'raditixyz', 'raditi', 'raditi_', 'Raditi_wp_rest'])
      expect(tool(name)).toEqual([{ type: 'tool_call', tool: name, ok: true }])
    expect(tool('xraditi_wp_rest')).toEqual([
      { type: 'tool_call', tool: 'xraditi_wp_rest', ok: true },
    ])
    // A platform tool called like a tool of the CLI is no command and no change of a file.
    expect(
      tool('raditi_bash', {
        status: 'completed',
        input: { command: 'pwd' },
        metadata: { exit: 0 },
      }),
    ).toEqual([{ type: 'tool_call', tool: 'bash', ok: true }])
    expect(
      tool('raditi_write', {
        status: 'completed',
        input: { filePath: '/workspace/repo/a.txt' },
        metadata: { exists: false },
      }),
    ).toEqual([{ type: 'tool_call', tool: 'write', ok: true }])
    // The name the model wrote for a call the CLI refused is read the same way.
    expect(
      tool('invalid', { status: 'completed', input: { tool: 'raditi_wp_rest', error: 'x' } }),
    ).toEqual([{ type: 'tool_call', tool: 'wp_rest', ok: false, code: 'mcp_invalid' }])
  })
})

describe('adversarial known events', () => {
  /** The rows of one answer step of the CLI, as the parser reads them. */
  const answer = (content: string): AgentEvent[] =>
    [
      { type: 'step_start', sessionID: 'ses_test' },
      { type: 'text', part: { type: 'text', text: content } },
      { type: 'step_finish', part: { type: 'step-finish', reason: 'stop' } },
    ].flatMap((row) => parse(opencode, row))

  it('bounds message text without copying opaque fields', () => {
    const long = 'x'.repeat(agentOutputLimits.messageText + 100)
    const result = parse(opencode, {
      type: 'text',
      part: { type: 'text', text: long, key: 'secret-marker' },
    })
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      type: 'message',
      text: expect.stringMatching(/\n\[Вывод обрезан\]$/),
    })
    expect(result[0]?.type === 'message' && result[0].text.length).toBe(
      agentOutputLimits.messageText,
    )
    expect(JSON.stringify(result)).not.toContain('secret-marker')
  })

  it('cannot turn a truncated final message into a successful JSON result', () => {
    const earlier = answer(finalText)
    expect(opencode.extractResult(earlier, null)).toEqual(expectedResult)

    for (const prefix of [finalText, `\`\`\`json\n${finalText}\n\`\`\``]) {
      const raw = prefix.padEnd(agentOutputLimits.messageText, ' ') + 'INVALID FINAL SUFFIX'
      const latest = answer(raw)
      expect(latest.map((event) => event.type)).toEqual(['started', 'message', 'completed'])
      expect(opencode.extractResult(latest, null)).toBeNull()
      expect(opencode.extractResult([...earlier, ...latest], null)).toBeNull()
      expect(opencode.extractResult(latest, raw)).toBeNull()
    }

    const exactLimit = finalText.padEnd(agentOutputLimits.messageText, ' ')
    expect(opencode.extractResult(answer(exactLimit), null)).toEqual(expectedResult)
  })

  it('carries a result of exactly the size the model is told, and nothing longer', () => {
    const withFiles = (count: number, last = '') => ({
      ...expectedResult,
      files_changed: [
        ...Array.from({ length: count }, (_, n) => `wp-content/plugins/shop/includes/f${n}.php`),
        ...(last ? [last] : []),
      ],
    })
    // The schema alone would admit 500 paths; one `message` event holds far fewer of them.
    let count = 0
    while (JSON.stringify(withFiles(count + 1)).length < agentOutputLimits.messageText) count++
    const room = agentOutputLimits.messageText - JSON.stringify(withFiles(count, 'x')).length
    const fits = withFiles(count, 'x'.repeat(room + 1))
    expect(count).toBeLessThan(agentOutputLimits.filesChanged)
    expect(JSON.stringify(fits)).toHaveLength(agentOutputLimits.messageText)
    expect(RESULT_SIZE_NOTE).toContain(`${agentOutputLimits.messageText} characters`)
    expect(opencode.extractResult(answer(JSON.stringify(fits)), null)).toEqual(fits)
    const over = withFiles(count, 'x'.repeat(room + 2))
    expect(turnResultSchema.safeParse(over).success).toBe(true)
    expect(opencode.extractResult(answer(JSON.stringify(over)), null)).toBeNull()
  })

  it('bounds the events of one line and drops what is not an event', () => {
    // No row of the pinned CLI yields more than three events; the bound is the parser's own.
    const many = Array.from({ length: MAX_EVENTS_PER_LINE + 10 }, (_, n) => ({
      type: 'file_change',
      path: `f${n}`,
      change: 'add',
    }))
    expect(boundedEvents(...many)).toHaveLength(MAX_EVENTS_PER_LINE)
    expect(boundedEvents(undefined, { type: 'completed' }, { type: 'unknown' })).toEqual([
      { type: 'completed' },
    ])
  })

  it('rejects traversal, backslash and overlong file paths without truncating paths', () => {
    const written = (filePath: unknown) =>
      parse(opencode, {
        type: 'tool_use',
        part: {
          type: 'tool',
          tool: 'write',
          state: { status: 'completed', input: { filePath }, metadata: { exists: false } },
        },
      })
    const longest = 'x'.repeat(agentOutputLimits.path)
    expect(written(`/workspace/repo/${longest}`)).toEqual([
      { type: 'tool_call', tool: 'write', ok: true },
      { type: 'file_change', path: longest, change: 'add' },
    ])
    for (const path of [
      '../auth.json',
      'a/../../key',
      'a/./b',
      'a\\b',
      'x\u0000y',
      'x\u007fy',
      `${longest}x`,
    ])
      expect(written(`/workspace/repo/${path}`)).toEqual([
        { type: 'tool_call', tool: 'write', ok: true },
      ])
  })

  it('rejects invalid token counts and ignores agent-supplied monetary cost', () => {
    const finished = (tokens: unknown) =>
      parse(opencode, {
        type: 'step_finish',
        part: { type: 'step-finish', reason: 'stop', cost: 1000000, tokens },
      })
    const tokens = { input: 3, output: 2, reasoning: 1, cache: { read: 4, write: 0 } }
    expect(finished(tokens)).toEqual([
      {
        type: 'usage',
        usage: { inputUncached: 3, cacheRead: 4, cacheWrite: 0, output: 3, reasoning: 1 },
      },
      { type: 'completed' },
    ])
    // One count that is not a safe non-negative integer, wherever it stands: no usage at all.
    for (const invalid of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '100', null, undefined])
      for (const broken of [
        { ...tokens, input: invalid },
        { ...tokens, output: invalid },
        { ...tokens, reasoning: invalid },
        { ...tokens, cache: { read: invalid, write: 0 } },
        { ...tokens, cache: { read: 4, write: invalid } },
      ])
        expect(finished(broken)).toEqual([{ type: 'completed' }])
    // Two valid counts whose sum is not one.
    expect(finished({ ...tokens, output: Number.MAX_SAFE_INTEGER })).toEqual([
      { type: 'completed' },
    ])
  })

  it('normalizes a fatal failure without the fields beside its message', () => {
    expect(
      parse(opencode, {
        type: 'error',
        error: { name: 'APIError', data: { message: 'failed', apiKey: 'secret-marker' } },
      }),
    ).toEqual([{ type: 'failed', reason: 'APIError: failed' }])
  })

  it('fails closed on terminal errors without a usable reason', () => {
    const fallback = [{ type: 'failed', reason: 'Агент не смог завершить действие.' }]
    for (const sample of [{ type: 'error' }, { type: 'error', error: { data: { message: {} } } }])
      expect(parse(opencode, sample)).toEqual(fallback)
  })

  it('never lets unknown native ids become snapshot path traversal', () => {
    for (const id of ['../secret', '/root', 'a/b', 'a\\b', '.', '..', 'x'.repeat(201)])
      expect(parse(opencode, { type: 'step_start', sessionID: id })).toEqual([])
  })

  it('does not coerce hostile status objects or numeric counters', () => {
    const hostile = { toString: null, valueOf: null }
    for (const sample of [
      { type: 'tool_use', part: { type: 'tool', tool: 'bash', state: { status: hostile } } },
      {
        type: 'step_finish',
        part: { type: 'step-finish', reason: hostile, tokens: { input: hostile } },
      },
    ])
      expect(parse(opencode, sample)).toEqual([])
  })
})
