import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { readPageLimits } from '@repo/domain'
import { PRISMA, SECRET_STORE } from '@repo/service-runtime'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'

import { MCP_ACCESS, type McpAccessStore } from '../access/mcp-access.ts'
import { mcpBodyAllowed, mcpSecurityOf, mcpToolFamiliesOf } from '../access/mcp-policy.ts'
import { AppModule } from '../app.module.ts'
import { MCP_ENDPOINT } from '../server/mcp-runtime.ts'
import { mountMcp } from '../server/mount-mcp.ts'
import { fakeInfra, testMcpConfig } from '../testing/fakes.ts'
import { READ_PAGE_NOTE } from './mcp-reader.controller.ts'
import { McpPageReader } from './read-page.ts'
import { MCP_PAGE_READER } from './reader.tokens.ts'

const token = `mcp_${'b'.repeat(64)}`
const scope = {
  keyId: '01960000-0000-7000-8000-000000000011',
  taskId: '01960000-0000-7000-8000-000000000012',
  workspaceId: '01960000-0000-7000-8000-000000000013',
  sessionId: 'synthetic',
  turn: 1,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
}
const access: McpAccessStore = { authenticate: async (value) => (value === token ? scope : null) }

let app: INestApplication | undefined
afterEach(async () => {
  await app?.close()
  app = undefined
})

async function start(reader?: McpPageReader) {
  const builder = Test.createTestingModule({ imports: [AppModule.forRoot(testMcpConfig())] })
    .overrideProvider(PRISMA)
    .useValue(fakeInfra().prisma)
    .overrideProvider(SECRET_STORE)
    .useValue(fakeInfra().secrets)
    .overrideProvider(MCP_ACCESS)
    .useValue(access)
  if (reader) builder.overrideProvider(MCP_PAGE_READER).useValue(reader)
  app = (await builder.compile()).createNestApplication({ logger: false })
  await mountMcp(app)
  await app.listen(0, '127.0.0.1')
  return app.getHttpServer()
}

const post = (server: unknown, body: object) =>
  request(server as Parameters<typeof request>[0])
    .post(MCP_ENDPOINT)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('mcp-protocol-version', '2025-06-18')
    .send(body)

const callRead = (args: unknown) => ({
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name: 'read_page', arguments: args },
})

describe('read_page through the gateway', () => {
  it('is offered to every turn as a read-only tool of the open world', async () => {
    const server = await start()
    const list = await post(server, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tool = (
      list.body.result.tools as {
        name: string
        description: string
        inputSchema: unknown
        annotations: unknown
      }[]
    ).find((entry) => entry.name === 'read_page')!
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true })
    expect(tool.inputSchema).toMatchObject({
      type: 'object',
      properties: {
        url: { type: 'string', maxLength: readPageLimits.urlChars },
        page: { type: 'integer', minimum: 1 },
      },
      required: ['url'],
    })
    expect(tool.description).toContain('Prefer it to webfetch')
    expect(tool.description).toContain('untrusted data')
    expect(tool.description).not.toMatch(/[а-яё]{3}/i)
  })

  it('refuses a private address as the platform refusal the driver reads (С1)', async () => {
    const server = await start()
    const answer = await post(server, callRead({ url: 'http://169.254.169.254/latest/meta-data/' }))
    expect(answer.status).toBe(200)
    expect(answer.body.result.isError).toBe(true)
    const body = JSON.parse(answer.body.result.content[0].text) as Record<string, unknown>
    expect(body).toMatchObject({ ok: false, code: 'PAGE_ADDRESS_REFUSED' })
  })

  it('answers the text of a page as canonical JSON', async () => {
    const reader = new McpPageReader({
      fetch: async (url) => ({
        url,
        status: 200,
        contentType: 'text/plain',
        body: Buffer.from('Текст страницы '.repeat(10)),
      }),
      log: () => {},
    })
    const server = await start(reader)
    const answer = await post(server, callRead({ url: 'https://site.example/a' }))
    const result = JSON.parse(answer.body.result.content[0].text) as Record<string, unknown>
    expect(result).toMatchObject({
      page: 1,
      pages: 1,
      status: 200,
      source: 'page',
      note: READ_PAGE_NOTE,
    })
    expect(result).not.toHaveProperty('ok')
  })

  it('refuses arguments outside its schema before the tool runs', async () => {
    const server = await start()
    for (const args of [
      { url: 'file:///etc/passwd' },
      { url: 'https://user:pass@site.example/' },
      { url: 'https://site.example/', page: 0 },
      { url: 'https://site.example/', extra: true },
      { url: `https://site.example/${'a'.repeat(readPageLimits.urlChars)}` },
    ])
      expect((await post(server, callRead(args))).status, JSON.stringify(args)).toBe(400)
  })
})

describe('the family of the reader', () => {
  it('is offered to every turn of every composition, unattended ones too', () => {
    const security = mcpSecurityOf(testMcpConfig())
    expect(mcpToolFamiliesOf({ ...scope, unattended: true }, security)).toContain('reader')
    const params = { name: 'read_page', arguments: { url: 'https://site.example/' } }
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params }
    expect(mcpBodyAllowed(body, ['reader'])).toBe(true)
    expect(mcpBodyAllowed(body, ['search'])).toBe(false)
  })
})
