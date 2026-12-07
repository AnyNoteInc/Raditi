// What an MCP client sends to the app under test. Only for *.test.ts files (excluded from the
// build).
import request from 'supertest'

import { MCP_ENDPOINT } from '../server/mcp-runtime.ts'

/** A request to the MCP endpoint of a listening app, with the key of a turn. */
export const postMcp = (server: unknown, token: string, body: object) =>
  request(server as Parameters<typeof request>[0])
    .post(MCP_ENDPOINT)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('mcp-protocol-version', '2025-06-18')
    .send(body)

/** The call of a tool; without arguments the field is left out. */
export const toolCall = (name: string, args?: unknown) => ({
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name, ...(args === undefined ? {} : { arguments: args }) },
})
