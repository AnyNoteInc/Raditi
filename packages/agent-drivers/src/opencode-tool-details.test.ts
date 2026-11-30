import { readFileSync } from 'node:fs'

import { agentEventSchema, agentOutputLimits, type AgentEvent } from '@repo/domain'
import { describe, expect, it } from 'vitest'

import { createOpencodeDriver } from './opencode.ts'
import { fetchedHost } from './opencode-tool-details.ts'

// docs/plan/101-harness-reliability.md, С1 (ОН12): operator-only details of a tool call.
const opencode = createOpencodeDriver({ image: `raditi/sbx-wordpress@sha256:${'a'.repeat(64)}` })

const call = (tool: string, state: Record<string, unknown>): AgentEvent[] =>
  opencode.parseEvent(JSON.stringify({ type: 'tool_use', part: { type: 'tool', tool, state } }))
const only = (tool: string, state: Record<string, unknown>) => {
  const [event, ...rest] = call(tool, state)
  expect(rest).toEqual([])
  expect(agentEventSchema.safeParse(event).success).toBe(true)
  return event
}
const time = { start: 1_000, end: 1_250 }
/** The platform's refusal as apps/mcp words it (`mcpToolRefusalBody`). */
const refusal = (code: string) =>
  JSON.stringify({ ok: false, code, message: 'The search limit of this turn is spent.' })

describe('the duration of a call', () => {
  it('is read from the times of the part of a turn recorded by 1.18.34', () => {
    const turns = JSON.parse(
      readFileSync(new URL('./fixtures/opencode-turns.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown[]>
    const calls = turns.compaction!.flatMap((row) => opencode.parseEvent(JSON.stringify(row)))
    expect(calls.find((event) => event.type === 'tool_call')).toEqual({
      type: 'tool_call',
      tool: 'bash',
      ok: true,
      durationMs: 163,
    })
  })

  it('is left out when the times are missing, broken, reversed or longer than a day', () => {
    for (const bad of [
      undefined,
      {},
      { start: 5 },
      { start: 5, end: 4 },
      { start: -1, end: 4 },
      { start: '1', end: '2' },
      { start: 1.5, end: 2 },
      { start: 0, end: agentOutputLimits.toolDurationMs + 1 },
    ])
      expect(only('read', { status: 'completed', time: bad })).toEqual({
        type: 'tool_call',
        tool: 'read',
        ok: true,
      })
  })
})

describe('the host of a fetched page', () => {
  it('is the host alone: no path, no query (the words of a search), no user, no port', () => {
    expect(
      only('webfetch', {
        status: 'completed',
        input: {
          url: 'https://user:pass@Yandex.RU:8443/search/?text=secret-query&token=abc#frag',
          format: 'markdown',
        },
        output: '# Results',
        time,
      }),
    ).toEqual({ type: 'tool_call', tool: 'webfetch', ok: true, durationMs: 250, host: 'yandex.ru' })
    const serialized = JSON.stringify(
      call('webfetch', {
        status: 'error',
        input: { url: 'https://example.com/private/path?q=secret-query' },
        error: 'Request timed out',
      }),
    )
    expect(serialized).not.toMatch(/secret-query|private|path|https/)
  })

  it('is read for the platform page reader too (plan 101, К1), with the code of its refusal', () => {
    expect(
      only('raditi_read_page', {
        status: 'completed',
        input: { url: 'https://News.example/2026/item?token=abc', page: 2 },
        output: JSON.stringify({ ok: false, code: 'PAGE_BLOCKED', message: 'x' }),
        time,
      }),
    ).toMatchObject({ tool: 'read_page', host: 'news.example', code: 'PAGE_BLOCKED' })
  })

  it('reads an IDN in its ASCII form and an IP address, and nothing that is no address', () => {
    expect(fetchedHost('https://пример.рф/')).toBe('xn--e1afmkfd.xn--p1ai')
    expect(fetchedHost('http://10.0.0.1/a')).toBe('10.0.0.1')
    expect(fetchedHost('http://[::1]:8080/')).toBe('[::1]')
    expect(fetchedHost('https://example.com./')).toBe('example.com')
    for (const value of [
      'not a url',
      'file:///etc/passwd',
      '',
      42,
      null,
      `https://${'a'.repeat(9000)}`,
    ])
      expect(fetchedHost(value)).toBeUndefined()
  })

  it('is never read for another tool: the cloud browser keeps its addresses and typed text', () => {
    for (const tool of ['raditi_web_open', 'raditi_web_type', 'raditi_web_observe', 'bash']) {
      const events = call(tool, {
        status: 'completed',
        input: { url: 'https://bank.example/login?session=1', text: 'typed-secret' },
        output: JSON.stringify({ url: 'https://bank.example/account', title: 'x' }),
        time,
      })
      expect(JSON.stringify(events)).not.toMatch(/bank|typed-secret|account|login|session/)
      expect(events[0]).not.toHaveProperty('host')
    }
  })
})

describe('the code of a call', () => {
  it('names the HTTP status a fetch was refused with, and a timeout', () => {
    const failed = (error: string) =>
      only('webfetch', { status: 'error', input: { url: 'https://a.example/x' }, error })
    // Effect's HTTP client, as webfetch of 1.18.34 throws it, and the usual other wordings.
    expect(failed('StatusCode error (404 GET https://a.example/x)')).toMatchObject({
      ok: false,
      code: 'http_404',
      host: 'a.example',
    })
    expect(failed('Request failed with status code: 403')).toMatchObject({ code: 'http_403' })
    expect(failed('HTTP 429 Too Many Requests')).toMatchObject({ code: 'http_429' })
    expect(failed('Request timed out')).toMatchObject({ code: 'timeout' })
    // Statuses outside the closed set, and errors it does not name, leave no code.
    for (const error of [
      'StatusCode error (500 GET https://a.example/x)',
      'Response too large (exceeds 5MB limit)',
      'URL must start with http:// or https://',
      'The user rejected permission to use this specific tool call.',
    ])
      expect(failed(error)).not.toHaveProperty('code')
  })

  it('names an empty page and an anti-bot page, not an article that mentions a captcha', () => {
    const fetched = (output: string) =>
      only('webfetch', { status: 'completed', input: { url: 'https://a.example/' }, output })
    expect(fetched('  \n')).toMatchObject({ ok: true, code: 'empty' })
    expect(fetched('Just a moment...\nEnable JavaScript and cookies to continue')).toMatchObject({
      code: 'captcha',
    })
    expect(fetched('<div class="g-recaptcha" data-sitekey="x"></div>')).toMatchObject({
      code: 'captcha',
    })
    expect(fetched('How a CAPTCHA tells people from bots: an article.')).not.toHaveProperty('code')
    expect(fetched(`${'text '.repeat(2000)}Just a moment...`)).not.toHaveProperty('code')
  })

  it("takes the code of the platform's refusal from a completed call too", () => {
    expect(
      only('raditi_search_web', {
        status: 'completed',
        output: refusal('SEARCH_TURN_LIMIT'),
        time,
      }),
    ).toEqual({
      type: 'tool_call',
      tool: 'search_web',
      ok: true,
      code: 'SEARCH_TURN_LIMIT',
      durationMs: 250,
    })
    // A code of no platform shape, an answer that is no refusal, a tool of the CLI itself.
    for (const code of ['search_turn_limit', 'AB', `A${'B'.repeat(40)}`, 'SEARCH LIMIT', 42])
      expect(
        only('raditi_search_web', {
          status: 'completed',
          output: JSON.stringify({ ok: false, code }),
        }),
      ).not.toHaveProperty('code')
    expect(
      only('raditi_search_web', {
        status: 'completed',
        output: JSON.stringify({ ok: true, code: 'SEARCH_TURN_LIMIT' }),
      }),
    ).not.toHaveProperty('code')
    expect(
      only('read', { status: 'completed', output: refusal('SEARCH_TURN_LIMIT') }),
    ).not.toHaveProperty('code')
  })

  // What 1.18.34 really prints for an MCP result with isError (plan 102, И1): the part is `error`,
  // and `error` is the text of the result — the CLI's MCP tool throws it. The rows of
  // opencode-turns.json (`platform-refusals`) have the shape pnpm verify:turn-eval saw.
  it("takes the code of the platform's refusal that 1.18.34 prints as a failed call", () => {
    const turns = JSON.parse(
      readFileSync(new URL('./fixtures/opencode-turns.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown[]>
    const calls = turns['platform-refusals']!.flatMap((row) =>
      opencode.parseEvent(JSON.stringify(row)),
    ).filter((event) => event.type === 'tool_call')
    expect(calls).toEqual([
      {
        type: 'tool_call',
        tool: 'read_page',
        ok: false,
        code: 'PAGE_NOT_FOUND',
        durationMs: 412,
        host: 'example.ru',
      },
      {
        type: 'tool_call',
        tool: 'search_web',
        ok: false,
        code: 'SEARCH_TURN_LIMIT',
        durationMs: 37,
      },
      {
        type: 'tool_call',
        tool: 'artifact_layout',
        ok: false,
        code: 'ARTIFACT_NOT_FOUND',
        durationMs: 21,
      },
    ])
  })

  it('reads the code of a failed platform call from its refusal body alone', () => {
    const failed = (tool: string, error: string) => only(tool, { status: 'error', error, time })
    // The families that answer without `ok` (search before plan 102, artifacts, memory).
    expect(
      failed('raditi_artifact_edit', JSON.stringify({ code: 'ARTIFACT_OP_INVALID', message: 'x' })),
    ).toMatchObject({ ok: false, code: 'ARTIFACT_OP_INVALID' })
    // The refusal's words never make an HTTP status or a timeout of it.
    expect(
      failed(
        'raditi_read_page',
        JSON.stringify({
          ok: false,
          code: 'PAGE_UNAVAILABLE',
          message: 'The page timed out (HTTP 404).',
        }),
      ),
    ).toMatchObject({ code: 'PAGE_UNAVAILABLE' })
    // No code of the platform's shape, `ok: true`, a body too long, a tool of the CLI itself.
    for (const error of [
      JSON.stringify({ ok: false, code: 'page_not_found' }),
      JSON.stringify({ ok: true, code: 'PAGE_NOT_FOUND' }),
      JSON.stringify({ code: 'PAGE_NOT_FOUND', message: 'x'.repeat(5000) }),
      'PAGE_NOT_FOUND',
      'MCP tool returned an error',
    ])
      expect(failed('raditi_read_page', error)).not.toHaveProperty('code')
    expect(
      failed('bash', JSON.stringify({ ok: false, code: 'PAGE_NOT_FOUND' })),
    ).not.toHaveProperty('code')
  })

  it('takes the code of a refusal of the cloud browser, and never its address', () => {
    // apps/mcp answers web_* refusals as { ok: false, code, message } (plan 101, С8).
    const body = JSON.stringify({
      ok: false,
      code: 'PAGE_BLOCKED',
      message: 'This page is an anti-bot check: leave it.',
    })
    const event = only('raditi_web_open', {
      status: 'completed',
      input: { url: 'https://shop.example/catalog?token=secret' },
      output: body,
      time,
    })
    expect(event).toEqual({
      type: 'tool_call',
      tool: 'web_open',
      ok: true,
      code: 'PAGE_BLOCKED',
      durationMs: 250,
    })
    expect(JSON.stringify(event)).not.toContain('shop.example')
  })

  // An artifact_* call whose arguments alone do not fit is a refusal of the tool (С3), not a 400.
  it('takes ARTIFACT_OP_INVALID from a refusal of artifact arguments', () => {
    expect(
      only('raditi_artifact_edit', { status: 'completed', output: refusal('ARTIFACT_OP_INVALID') }),
    ).toMatchObject({ tool: 'artifact_edit', ok: true, code: 'ARTIFACT_OP_INVALID' })
  })

  it('names a refused MCP request and a timeout of a platform tool', () => {
    const failed = (error: string) => only('raditi_artifact_edit', { status: 'error', error })
    expect(
      failed(
        'Streamable HTTP error: Error POSTing to endpoint: {"error":{"message":"Invalid MCP request"}}',
      ),
    ).toMatchObject({ ok: false, code: 'mcp_invalid' })
    expect(failed('MCP error -32602: Invalid params')).toMatchObject({ code: 'mcp_invalid' })
    expect(failed('Error POSTing to endpoint (HTTP 400): bad')).toMatchObject({
      code: 'mcp_invalid',
    })
    expect(failed('MCP error -32001: Request timed out')).toMatchObject({ code: 'timeout' })
    expect(failed('MCP authorization is required')).not.toHaveProperty('code')
    // The same words from a tool of the CLI are no refused MCP request.
    expect(only('bash', { status: 'error', error: 'Invalid MCP request' })).not.toHaveProperty(
      'code',
    )
  })

  it('names a tool OpenCode 2.4.2 does not have, from its failed part under that name', () => {
    expect(
      only('webfetch', {
        status: 'error',
        error:
          'No tool named "webfetch" is currently available. Please use a tool from the available tool list.',
        time,
      }),
    ).toEqual({
      type: 'tool_call',
      tool: 'webfetch',
      ok: false,
      code: 'unknown_tool',
      durationMs: 250,
    })
    expect(
      only('shell', { status: 'error', error: 'Permission denied: external_directory' }),
    ).not.toHaveProperty('code')
  })
})
