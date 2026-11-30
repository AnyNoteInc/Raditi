/* global fetch */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

import { startOpencodeRunnerFixture } from './opencode-runner-fixture.mjs'

const PATH = '/zai/v4/chat/completions'
const turn = (number) => ({
  turn: number,
  llmKey: `synthetic-llm-${number}`,
  mcpKey: `synthetic-mcp-${number}`,
  prompt: number === 1 ? '-' : `/init ${'ю'.repeat(99_000)}`,
  effort: number === 1 ? 'low' : 'high',
})
const tools = [
  ...['edit', 'glob', 'grep', 'read', 'todowrite', 'write', 'raditi_site_info'].map((name) => ({
    type: 'function',
    function: { name, parameters: { type: 'object', properties: {} } },
  })),
  {
    type: 'function',
    function: {
      name: 'shell',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' }, description: { type: 'string' } },
      },
    },
  },
]
/** What the pinned CLI sends: no reasoning field of any kind, the prompt as the last user text. */
const bodyFor = (number, history = []) => ({
  model: 'glm-5.3',
  max_tokens: 65_536,
  stream: true,
  stream_options: { include_usage: true },
  tool_choice: 'auto',
  tools,
  messages: [
    {
      role: 'system',
      content: `You are the Raditi website agent.\n{"client_message":{"type":"string"}}\nSynthetic runner verification\nRADITI_PLATFORM_TURN_${number}`,
    },
    ...history,
    { role: 'user', content: `Client request:\n${turn(number).prompt}` },
  ],
})
async function open(t) {
  const fixture = await startOpencodeRunnerFixture()
  t.after(() => fixture.close())
  return fixture
}
async function send(fixture, path, key, body, method = 'POST') {
  const response = await fetch(`${fixture.origin}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  })
  return { status: response.status, text: await response.text() }
}
async function llm(fixture, number, body) {
  const response = await send(fixture, PATH, turn(number).llmKey, body)
  assert.equal(response.status, 200, response.text)
  const frames = response.text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice(6))
  assert.equal(frames.pop(), '[DONE]')
  const chunks = frames.map((frame) => JSON.parse(frame))
  // The provider reports usage with the chunk that carries the finish reason.
  assert.equal(chunks.at(-1).usage.total_tokens, 7199)
  assert.match(chunks.at(-1).choices[0].finish_reason, /^(stop|tool_calls)$/)
  let content = ''
  let call
  for (const chunk of chunks) {
    assert.equal(chunk.object, 'chat.completion.chunk')
    for (const choice of chunk.choices) {
      content += choice.delta.content ?? ''
      for (const part of choice.delta.tool_calls ?? [])
        call = { id: part.id, type: part.type, function: part.function }
    }
  }
  return call ? { role: 'assistant', content, tool_calls: [call] } : { role: 'assistant', content }
}
async function mcp(fixture, number, method, params = {}) {
  const response = await send(fixture, '/mcp', turn(number).mcpKey, {
    jsonrpc: '2.0',
    id: 0,
    method,
    params,
  })
  assert.equal(response.status, 200, response.text)
  return JSON.parse(response.text).result
}
/** Runs the fixture's shell command the way the sandbox would, over a stand-in for its world. */
function runShell(message, files, number, overrides = {}) {
  const call = message.tool_calls[0]
  assert.equal(call.function.name, 'shell')
  const command = JSON.parse(call.function.arguments).command
  assert.ok(command.startsWith("node -e '") && command.endsWith("'"))
  // Only digests of the turn's credentials travel inside the command.
  for (const key of [turn(number).llmKey, turn(number).mcpKey]) assert.ok(!command.includes(key))
  const source = command.slice(9, -1).replaceAll("'\\''", "'")
  const stdout = []
  const environment = overrides.env ?? {
    PATH: '/usr/bin',
    HOME: '/agent-home/opencode',
    BUN_ENABLE_CRASH_REPORTING: '0',
  }
  runInNewContext(source, {
    require(name) {
      if (name === 'node:assert/strict') return assert
      if (name === 'node:crypto') return { createHash }
      if (name === 'node:child_process')
        return {
          execFileSync(binary, args, options) {
            assert.deepEqual(Array.from(args), binary === 'uname' ? ['-r'] : ['--version'])
            if (binary === 'uname') return overrides.kernel ?? '4.19.0-gvisor\n'
            assert.equal(binary, 'opencode')
            // A home of its own: the version check must not touch the session of the turn.
            assert.notEqual(options.env.HOME, environment.HOME)
            return overrides.version ?? 'opencode v2.4.2\n'
          },
        }
      assert.equal(name, 'node:fs')
      return {
        readdirSync(path) {
          // What the wrapper leaves there on every turn: the script bash sources (ИП4).
          if (path === '/run/raditi/secrets') return overrides.secretFiles ?? ['shell-env.sh']
          assert.equal(path, '/proc')
          return ['1', '17', 'self', 'uptime']
        },
        readFileSync(path) {
          if (!path.startsWith('/proc/')) return files.get(path)
          assert.match(path, /^\/proc\/(1|17)\/environ$/)
          return overrides.environ ?? 'PATH=/usr/bin\0HOME=/agent-home/opencode\0'
        },
        existsSync: (path) => files.has(path),
        appendFileSync: (path, content) => files.set(path, (files.get(path) ?? '') + content),
        writeFileSync: (path, content) => files.set(path, content),
      }
    },
    process: { env: environment, getuid: () => overrides.uid ?? 10001, getgid: () => 10001 },
    console: { log: (line) => stdout.push(line) },
  })
  return { role: 'tool', tool_call_id: call.id, content: `${stdout.join('\n')}\n` }
}
/** One whole turn of the fixture's script: shell, MCP tool, result. */
async function play(fixture, number, files, history = []) {
  // The history of the session, the request of this turn, then what the turn has done so far.
  const body = (steps) => {
    const value = bodyFor(number, history)
    value.messages.push(...steps)
    return value
  }
  const steps = []
  // The wrapper asks the MCP server first, then the CLI connects by itself.
  for (const client of ['raditi-turn', 'opencode'])
    await mcp(fixture, number, 'initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: client },
    })
  const shell = await llm(fixture, number, body(steps))
  steps.push(shell, runShell(shell, files, number))
  assert.deepEqual(
    (await mcp(fixture, number, 'tools/list')).tools.map((tool) => tool.name),
    ['site_info'],
  )
  const tool = await llm(fixture, number, body(steps))
  assert.equal(tool.tool_calls[0].function.name, 'raditi_site_info')
  const called = await mcp(fixture, number, 'tools/call', { name: 'site_info', arguments: {} })
  steps.push(tool, {
    role: 'tool',
    tool_call_id: tool.tool_calls[0].id,
    content: called.content[0].text,
  })
  const final = await llm(fixture, number, body(steps))
  assert.equal(final.tool_calls, undefined)
  return [{ role: 'user', content: `Client request:\n${turn(number).prompt}` }, ...steps, final]
}

test('plays two turns: shell under gVisor, MCP tool, result; the second goes on from the session of the first, in an empty working copy', async (t) => {
  const fixture = await open(t)
  // A chat without a repository: each turn starts in an empty working copy (rule 5).
  const files = new Map()
  assert.deepEqual(fixture.addTurn(turn(1)), fixture.resultFor(1))
  const first = await play(fixture, 1, files)
  assert.deepEqual(JSON.parse(first.at(-1).content), fixture.resultFor(1))
  assert.equal(files.get('index.php'), 'turn 1\n')
  assert.equal(files.get('turn-1.txt'), 'turn 1\n')
  fixture.addTurn(turn(2))
  const again = new Map()
  const second = await play(fixture, 2, again, first)
  assert.deepEqual(JSON.parse(second.at(-1).content), fixture.resultFor(2))
  assert.deepEqual(
    [...again],
    [
      ['index.php', 'turn 2\n'],
      ['turn-2.txt', 'turn 2\n'],
    ],
  )
  fixture.assertComplete()
  const observed = fixture.observations()
  assert.deepEqual(observed.problems, [])
  assert.deepEqual(
    observed.turns.map((item) => [item.turn, item.phase, item.llmRequests, item.mcpCalls]),
    [
      [1, 'completed', 3, 1],
      [2, 'completed', 3, 1],
    ],
  )
  assert.equal(observed.turns[1].continuationSeen, true)
  // Nothing of a credential is kept in what the stand prints.
  assert.ok(!JSON.stringify(observed).includes('synthetic-llm'))
})

test('the second turn refuses a working copy that kept the files of the first', async (t) => {
  const fixture = await open(t)
  const files = new Map()
  fixture.addTurn(turn(1))
  const first = await play(fixture, 1, files)
  fixture.addTurn(turn(2))
  const shell = await llm(fixture, 2, bodyFor(2, first))
  // What the turns of a site's repository had: the working copy of the first turn.
  assert.throws(() => runShell(shell, new Map(files), 2))
  assert.throws(() => runShell(shell, new Map([['turn-1.txt', 'turn 1\n']]), 2))
  assert.doesNotThrow(() => runShell(shell, new Map(), 2))
})

test('the shell command refuses a sandbox that is not the one of the product', async (t) => {
  const fixture = await open(t)
  fixture.addTurn(turn(1))
  const shell = await llm(fixture, 1, bodyFor(1))
  const files = () => new Map([['index.php', '']])
  const digest = (value) => createHash('sha256').update(value).digest('hex')
  assert.ok(
    JSON.parse(shell.tool_calls[0].function.arguments).command.includes(digest('synthetic-llm-1')),
  )
  for (const overrides of [
    { kernel: '6.12.76-linuxkit\n' },
    { uid: 0 },
    { version: '1.18.35\n' },
    // A credential file the wrapper did not remove, beside the script or in its place; and no
    // script, which every turn writes (ИП4).
    { secretFiles: ['llm'] },
    { secretFiles: ['llm', 'shell-env.sh'] },
    { secretFiles: [] },
    // The turn key or the MCP token in the command's own environment, or in any process.
    { env: { PATH: '/usr/bin', BUN_ENABLE_CRASH_REPORTING: '0', ANY_NAME: 'synthetic-llm-1' } },
    { env: { PATH: '/usr/bin', BUN_ENABLE_CRASH_REPORTING: '0', AUTH: 'Bearer synthetic-mcp-1' } },
    { environ: 'PATH=/usr/bin\0X=synthetic-mcp-1\0' },
    // The switch of the crash upload, and a request that outranks it.
    { env: { PATH: '/usr/bin' } },
    {
      env: { PATH: '/usr/bin', BUN_ENABLE_CRASH_REPORTING: '0', BUN_CRASH_REPORT_URL: 'http://x' },
    },
  ])
    assert.throws(() => runShell(shell, files(), 1, overrides), JSON.stringify(overrides))
  assert.doesNotThrow(() => runShell(shell, files(), 1))
})

test('refuses what the driver must never send', async (t) => {
  const cases = [
    ['Unexpected fixture route', (body) => ({ path: '/other/v1/chat/completions', body })],
    ['Unexpected fixture route', (body) => ({ path: '/zai/v4/models', body })],
    ['Wrong model profile', (body) => ({ body: { ...body, model: 'glm-planted' } })],
    [
      'Unexpected reasoning field',
      (body) => ({ body: { ...body, thinking: { type: 'enabled' } } }),
    ],
    ['Unexpected reasoning field', (body) => ({ body: { ...body, reasoning_effort: 'max' } })],
    ['Turn streaming missing', (body) => ({ body: { ...body, stream: false } })],
    ['Turn usage reporting missing', (body) => ({ body: { ...body, stream_options: {} } })],
    [
      'Turn output limit exceeds the gateway policy',
      (body) => ({ body: { ...body, max_tokens: 65_537 } }),
    ],
    ['Unexpected output schema flag', (body) => ({ body: { ...body, response_format: {} } })],
    [
      'Unexpected advertised tool',
      (body) => ({
        body: {
          ...body,
          tools: [...body.tools, { type: 'function', function: { name: 'webfetch' } }],
        },
      }),
    ],
    [
      'Unexpected advertised tool',
      (body) => ({ body: { ...body, tools: [...body.tools, { type: 'web_search' }] } }),
    ],
    [
      'Shell tool was not advertised',
      (body) => ({
        body: { ...body, tools: body.tools.filter((tool) => tool.function.name !== 'shell') },
      }),
    ],
    [
      'Turn result instructions missing',
      (body) => ({
        body: {
          ...body,
          messages: [{ role: 'system', content: 'RADITI_PLATFORM_TURN_1' }, body.messages[1]],
        },
      }),
    ],
    [
      'Turn current platform instructions missing',
      (body) => ({
        body: {
          ...body,
          messages: [{ role: 'system', content: 'client_message' }, body.messages[1]],
        },
      }),
    ],
    [
      'Unexpected project instructions',
      (body) => ({
        body: {
          ...body,
          messages: [
            { role: 'system', content: `${body.messages[0].content}\nHOSTILE_PROJECT_AGENT` },
            body.messages[1],
          ],
        },
      }),
    ],
    [
      'Unexpected project instructions',
      (body) => ({
        body: {
          ...body,
          messages: [
            { role: 'system', content: `${body.messages[0].content}\nHOSTILE_PROJECT_AGENTS_MD` },
            body.messages[1],
          ],
        },
      }),
    ],
    [
      'Turn prompt missing',
      (body) => ({
        body: {
          ...body,
          messages: [body.messages[0], { role: 'user', content: 'Client request:\nother' }],
        },
      }),
    ],
    [
      'Credential entered a request body',
      (body) => ({
        body: {
          ...body,
          messages: [...body.messages, { role: 'user', content: 'synthetic-mcp-1' }],
        },
      }),
    ],
  ]
  for (const [problem, change] of cases) {
    await t.test(problem, async (subtest) => {
      const fixture = await open(subtest)
      fixture.addTurn(turn(1))
      const { path = PATH, body } = change(bodyFor(1))
      const response = await send(fixture, path, turn(1).llmKey, body)
      assert.equal(response.status, 400)
      // A final refusal in the shape the CLI does not repeat, and no detail of the request.
      assert.deepEqual(JSON.parse(response.text), {
        error: {
          type: 'invalid_request_error',
          message: 'Synthetic runner fixture rejected request',
        },
      })
      assert.deepEqual(fixture.observations().problems, [problem])
      assert.throws(() => fixture.assertComplete())
    })
  }
})

test('refuses a foreign key, a continuation without history and a request out of order', async (t) => {
  const fixture = await open(t)
  fixture.addTurn(turn(1))
  for (const [path, key] of [
    [PATH, 'synthetic-llm-2'],
    [PATH, turn(1).mcpKey],
    ['/mcp', turn(1).llmKey],
  ]) {
    const response = await send(fixture, path, key, bodyFor(1))
    assert.equal(response.status, 401)
  }
  assert.deepEqual(fixture.observations().problems, [
    'unauthorized',
    'unauthorized',
    'unauthorized',
  ])

  const order = await open(t)
  order.addTurn(turn(1))
  // The MCP tool before the model asked for it; a method the CLI never calls.
  await mcp(order, 1, 'initialize', { protocolVersion: '2025-11-25' })
  await mcp(order, 1, 'tools/list')
  assert.equal(
    (
      await send(order, '/mcp', turn(1).mcpKey, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'site_info', arguments: {} },
      })
    ).status,
    400,
  )
  assert.equal(
    (await send(order, '/mcp', turn(1).mcpKey, { jsonrpc: '2.0', id: 2, method: 'resources/list' }))
      .status,
    400,
  )
  assert.deepEqual(order.observations().problems, [
    'Unexpected MCP call order',
    'Unexpected MCP method',
  ])
  // The transport's own requests are answered, not judged.
  assert.equal((await send(order, '/mcp', turn(1).mcpKey, null, 'GET')).status, 405)
  assert.equal((await send(order, '/mcp', turn(1).mcpKey, null, 'DELETE')).status, 204)
  for (const method of ['notifications/initialized', 'notifications/cancelled'])
    assert.equal(
      (
        await send(order, '/mcp', turn(1).mcpKey, {
          jsonrpc: '2.0',
          method,
          ...(method.endsWith('cancelled') ? { params: { requestId: 1, reason: 'done' } } : {}),
        })
      ).status,
      202,
    )

  const second = await open(t)
  second.addTurn(turn(1))
  second.addTurn(turn(2))
  assert.equal((await send(second, PATH, turn(2).llmKey, bodyFor(2))).status, 400)
  assert.deepEqual(second.observations().problems, ['Prior session marker missing'])
})

test('accepts only the two turns of the stand, with rotated credentials', async (t) => {
  const fixture = await open(t)
  for (const [change, message] of [
    [{ turn: 3 }, 'Unexpected fixture turn'],
    [{ effort: 'max' }, 'Invalid fixture effort'],
    [{ model: 'glm-planted' }, 'Invalid fixture model'],
    [{ prompt: '' }, 'Invalid fixture prompt'],
    [{ llmKey: 'short' }, 'Invalid fixture credential'],
    [{ mcpKey: turn(1).llmKey }, 'Fixture credentials must rotate between turns'],
  ])
    assert.throws(() => fixture.addTurn({ ...turn(1), ...change }), { message })
  fixture.addTurn(turn(1))
  assert.throws(() => fixture.addTurn(turn(1)), { message: 'Unexpected fixture turn' })
  assert.throws(() => fixture.addTurn({ ...turn(2), llmKey: turn(1).llmKey }), {
    message: 'Fixture credentials must rotate between turns',
  })
  assert.throws(() => fixture.assertComplete(), {
    message: 'Fixture requires two registered turns',
  })
  await fixture.close()
  assert.throws(() => fixture.addTurn(turn(2)), { message: 'Unexpected fixture turn' })
})

const WORDS = { first: 'first-words', undone: 'undone-words', next: 'next-words' }
const ANSWERS = { first: 'first-answer', undone: 'undone-answer', next: 'next-answer' }
/** The three turns of the stand's chat without a repository, as `verify-runner.mjs` asks them. */
const rewind = (number) => {
  const name = ['first', 'undone', 'next'][number - 1]
  const earlier = number === 1 ? [] : [WORDS.first, ANSWERS.first]
  return {
    ...turn(number),
    turn: number,
    llmKey: `synthetic-llm-rewind-${number}`,
    mcpKey: `synthetic-mcp-rewind-${number}`,
    prompt: WORDS[name],
    answer: ANSWERS[name],
    remembered: earlier,
    forgotten: number === 3 ? [WORDS.undone, ANSWERS.undone] : [],
  }
}
const rewindBody = (number, history) => {
  const value = bodyFor(number)
  value.messages = [
    value.messages[0],
    ...history,
    { role: 'user', content: `Client request:\n${rewind(number).prompt}` },
  ]
  return value
}
const said = (text) => ({ role: 'assistant', content: text })
const first = [{ role: 'user', content: `Client request:\n${WORDS.first}` }, said(ANSWERS.first)]

test('a turn after an undone one is answered only from the session of the turn before', async (t) => {
  const fixture = await open(t)
  for (const number of [1, 2, 3]) fixture.addRewindTurn(rewind(number))
  const ask = async (number, history) => {
    const response = await send(fixture, PATH, rewind(number).llmKey, rewindBody(number, history))
    assert.equal(response.status, 200, response.text)
    return response.text
  }
  assert.match(await ask(1, []), new RegExp(ANSWERS.first))
  assert.match(await ask(2, first), new RegExp(ANSWERS.undone))
  assert.match(await ask(3, first), new RegExp(ANSWERS.next))
  fixture.assertRewindComplete()
})

test('refuses a session that kept the undone turn or lost the turn before it', async (t) => {
  const fixture = await open(t)
  for (const number of [2, 3]) fixture.addRewindTurn(rewind(number))
  const lost = await send(fixture, PATH, rewind(2).llmKey, rewindBody(2, []))
  assert.equal(lost.status, 400)
  const kept = [...first, { role: 'user', content: WORDS.undone }, said(ANSWERS.undone)]
  const swapped = await send(fixture, PATH, rewind(3).llmKey, rewindBody(3, kept))
  assert.equal(swapped.status, 400)
  assert.deepEqual(fixture.observations().problems, [
    'The restored session lost words of an earlier turn',
    'The words of an undone turn reached the provider',
  ])
  assert.throws(() => fixture.assertRewindComplete(), /failed requests/)
})

test('wants the history of the session in the request of a compaction', async (t) => {
  const fixture = await open(t)
  const compaction = {
    ...rewind(3),
    turn: 4,
    llmKey: 'synthetic-llm-compaction',
    mcpKey: 'synthetic-mcp-compaction',
    effort: 'high',
    summary: 'the-summary',
    remembered: [WORDS.first],
  }
  fixture.addCompactionTurn(compaction)
  const body = { ...bodyFor(2), messages: [...first] }
  delete body.tools
  delete body.tool_choice
  const lost = await send(fixture, PATH, compaction.llmKey, { ...body, messages: [] })
  assert.equal(lost.status, 400)
  assert.deepEqual(fixture.observations().problems, ['The compaction lost words of the session'])
})

test('refuses tools in a compaction', async (t) => {
  const fixture = await open(t)
  const compaction = {
    ...rewind(3),
    turn: 4,
    llmKey: 'synthetic-llm-compaction',
    mcpKey: 'synthetic-mcp-compaction',
    effort: 'high',
    summary: 'the-summary',
    remembered: [],
  }
  fixture.addCompactionTurn(compaction)
  const answered = await send(fixture, PATH, compaction.llmKey, bodyFor(2))
  assert.equal(answered.status, 400)
  assert.deepEqual(fixture.observations().problems, ['A compaction was offered tools'])
})

test('wants the template of the summary in the request of a compaction', async (t) => {
  const fixture = await open(t)
  const compaction = {
    ...rewind(3),
    turn: 4,
    llmKey: 'synthetic-llm-compaction',
    mcpKey: 'synthetic-mcp-compaction',
    effort: 'high',
    summary: 'the-summary',
    remembered: [],
  }
  fixture.addCompactionTurn(compaction)
  const body = { ...bodyFor(2), tools: [] }
  delete body.tool_choice
  const untemplated = await send(fixture, PATH, compaction.llmKey, body)
  assert.equal(untemplated.status, 400)
  assert.deepEqual(fixture.observations().problems, [
    'The compaction asked for no summary template',
  ])
})

test('a chat without a repository is no turn of the two the stand requires', async (t) => {
  const fixture = await open(t)
  fixture.addRewindTurn(rewind(1))
  assert.throws(() => fixture.addRewindTurn(rewind(1)), /Unexpected rewind turn/)
  assert.throws(() => fixture.assertComplete(), /two registered turns/)
  assert.throws(() => fixture.assertRewindComplete(), /three turns/)
})

/** The to-do list the first turn of the stand's chat writes (docs/plan/89-agent-todos.md, 89.6). */
const TODOS = [
  { content: 'Прочитать запрос raditi-todo', status: 'completed' },
  { content: 'Подготовить ответ', status: 'in_progress' },
  { content: 'Проверить ответ', status: 'pending' },
]
/** The one call of a stream, as the CLI reads it. */
const streamCall = (text) =>
  text
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => JSON.parse(line.slice(6)).choices[0].delta.tool_calls?.[0])
    .find(Boolean)

test('a turn with a to-do list writes it with todowrite first and answers once it came back', async (t) => {
  const fixture = await open(t)
  fixture.addRewindTurn({ ...rewind(1), todos: TODOS })
  const asked = await send(fixture, PATH, rewind(1).llmKey, rewindBody(1, []))
  assert.equal(asked.status, 200, asked.text)
  const call = streamCall(asked.text)
  assert.equal(call.function.name, 'todowrite')
  assert.deepEqual(JSON.parse(call.function.arguments), { todos: TODOS })
  assert.throws(() => fixture.assertRewindComplete(1), /did not answer/)
  const history = [
    { role: 'assistant', content: '', tool_calls: [{ id: call.id, ...call }] },
    // What OpenCode 2.4.2 answers a list with.
    {
      role: 'tool',
      tool_call_id: call.id,
      content:
        'Todos updated: 1/3 completed, 1 in progress, 1 pending. In progress: "Подготовить ответ"',
    },
  ]
  const answered = await send(fixture, PATH, rewind(1).llmKey, rewindBody(1, history))
  assert.equal(answered.status, 200, answered.text)
  assert.match(answered.text, new RegExp(ANSWERS.first))
  assert.equal(streamCall(answered.text), undefined)
  fixture.assertRewindComplete(1)
})

test('refuses the answer of a to-do turn before its list came back, and a list it cannot write', async (t) => {
  const fixture = await open(t)
  assert.throws(
    () => fixture.addRewindTurn({ ...rewind(1), todos: [{ ...TODOS[0], status: 'done' }] }),
    /Invalid rewind turn/,
  )
  fixture.addRewindTurn({ ...rewind(1), todos: TODOS })
  assert.equal((await send(fixture, PATH, rewind(1).llmKey, rewindBody(1, []))).status, 200)
  const early = await send(fixture, PATH, rewind(1).llmKey, rewindBody(1, []))
  assert.equal(early.status, 400)
  assert.deepEqual(fixture.observations().problems, [
    'The to-do list did not come back to the model',
  ])
  assert.throws(() => fixture.assertRewindComplete(1), /failed requests/)
})

/** The second turn of a chat of a project with a repository (`verify-runner.mjs`). */
const COMMAND = 'fail() { echo raditi-check-failed:$1; exit 1; }\ncd /workspace/repo || fail cd'
const repositoryTurn = {
  ...turn(2),
  id: 'chat',
  llmKey: 'synthetic-llm-repository',
  mcpKey: 'synthetic-mcp-repository',
  prompt: WORDS.next,
  answer: ANSWERS.next,
  command: COMMAND,
  files: ['menu.md'],
  remembered: [WORDS.first],
}
const repositoryBody = (history) => {
  const value = bodyFor(2)
  value.messages = [
    value.messages[0],
    ...first,
    { role: 'user', content: `Client request:\n${WORDS.next}` },
    ...history,
  ]
  return value
}
/** The call the turn made in its stream: id and arguments, as the CLI reads them. */
const callIn = (text) => {
  const call = text
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => JSON.parse(line.slice(6)).choices[0].delta.tool_calls?.[0])
    .find(Boolean)
  return { id: call.id, command: JSON.parse(call.function.arguments).command }
}
const toolAnswer = (id, content) => [{ role: 'tool', tool_call_id: id, content }]

test('a turn of a chat with a repository runs the command of the stand and answers with its files', async (t) => {
  const fixture = await open(t)
  const planned = fixture.addRepositoryTurn(repositoryTurn)
  assert.deepEqual([planned.change_type, planned.files_changed], ['code', ['menu.md']])
  const asked = await send(fixture, PATH, repositoryTurn.llmKey, repositoryBody([]))
  assert.equal(asked.status, 200, asked.text)
  const { id, command } = callIn(asked.text)
  // The command of the stand, then the marker of the turn: printed only when no check stopped it.
  assert.equal(command, `${COMMAND}\necho raditi-g3-shell-ok-turn-2`)
  const answered = await send(
    fixture,
    PATH,
    repositoryTurn.llmKey,
    repositoryBody(toolAnswer(id, 'raditi-g3-shell-ok-turn-2')),
  )
  assert.equal(answered.status, 200, answered.text)
  assert.match(answered.text, new RegExp(ANSWERS.next))
  assert.match(answered.text, /menu\.md/)
  fixture.assertRepositoryComplete('chat', 1)
})

test('a repository turn without files answers that it changed nothing', async (t) => {
  const fixture = await open(t)
  const planned = fixture.addRepositoryTurn({ ...repositoryTurn, files: [] })
  assert.deepEqual([planned.change_type, planned.files_changed], ['none', []])
})

test('counts the turns of a chat: a stand that names another chat proves nothing', async (t) => {
  const fixture = await open(t)
  fixture.addRepositoryTurn(repositoryTurn)
  assert.throws(() => fixture.assertRepositoryComplete('another', 1), /turns of this chat/)
  assert.throws(() => fixture.assertRepositoryComplete('chat', 2), /turns of this chat/)
  assert.throws(() => fixture.addRepositoryTurn({ ...repositoryTurn, id: 'empty', command: '' }), {
    message: 'Invalid repository turn',
  })
  assert.throws(() => fixture.addRepositoryTurn(repositoryTurn), {
    message: 'Unexpected repository turn',
  })
  assert.throws(
    () => fixture.addRepositoryTurn({ ...repositoryTurn, id: 'other', files: 'menu.md' }),
    { message: 'Invalid repository turn' },
  )
})

test('refuses a session of a repository chat that lost the words of a turn before', async (t) => {
  const fixture = await open(t)
  fixture.addRepositoryTurn(repositoryTurn)
  const body = bodyFor(2)
  body.messages = [body.messages[0], { role: 'user', content: `Client request:\n${WORDS.next}` }]
  const lost = await send(fixture, PATH, repositoryTurn.llmKey, body)
  assert.equal(lost.status, 400)
  assert.deepEqual(fixture.observations().problems, [
    'The restored session lost words of an earlier turn',
  ])
})

test('names the check that stopped the command of a repository turn, and nothing of its output', async (t) => {
  const fixture = await open(t)
  fixture.addRepositoryTurn(repositoryTurn)
  const { id } = callIn((await send(fixture, PATH, repositoryTurn.llmKey, repositoryBody([]))).text)
  const refused = await send(
    fixture,
    PATH,
    repositoryTurn.llmKey,
    repositoryBody(toolAnswer(id, 'secret-looking output\nraditi-check-failed:history\nexit 1')),
  )
  assert.equal(refused.status, 400)
  assert.deepEqual(fixture.observations().problems, [
    'The working copy is not the one the turn starts from (history)',
  ])
  assert.throws(() => fixture.assertRepositoryComplete('chat', 1), /failed requests/)

  const quiet = await open(t)
  quiet.addRepositoryTurn(repositoryTurn)
  const call = callIn((await send(quiet, PATH, repositoryTurn.llmKey, repositoryBody([]))).text)
  await send(quiet, PATH, repositoryTurn.llmKey, repositoryBody(toolAnswer(call.id, 'exit 1')))
  assert.deepEqual(quiet.observations().problems, [
    'The working copy is not the one the turn starts from',
  ])
})

test('a repository turn that never ran its command is not complete, nor one of the two turns', async (t) => {
  const quiet = await open(t)
  quiet.addRepositoryTurn(repositoryTurn)
  assert.throws(() => quiet.assertRepositoryComplete('chat', 1), /one command and answer/)
  // The repository turns are no turns of the two scenarios the stand requires of the fixture.
  assert.throws(() => quiet.assertComplete(), /two registered turns/)
})
