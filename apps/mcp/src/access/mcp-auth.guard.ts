import { Inject, Injectable, Logger, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server'
import { throttledLogger } from '@repo/observability'
import type { Response } from 'express'

import { MCP_TOKEN_PATTERN } from '@repo/turn-keys'
import { mcpErrorId } from '../common/json-rpc.ts'
import { McpHttpError, McpToolRefusal, mcpErrorSummary } from '../common/mcp-http-error.ts'
import { MCP_ACCESS, type McpAccessStore, type McpTurnAccess } from './mcp-access.ts'
import {
  MCP_SECURITY,
  MCP_UNATTENDED_REFUSAL,
  mcpArgumentsRefusal,
  mcpBodyAllowed,
  mcpCallNeedsClient,
  mcpHeadersAllowed,
  mcpToolFamiliesOf,
  type McpSecurity,
} from './mcp-policy.ts'
import { MCP_REQUEST_ACCESS, MCP_REQUEST_TOOLS, type McpRequest } from './mcp-request.ts'
import { MCP_WEB_SEARCH_KEY, type WebSearchKey } from './web-search-key.ts'

const isToolCall = (body: unknown) =>
  typeof body === 'object' &&
  body !== null &&
  (body as { method?: unknown }).method === 'tools/call'

const unsupportedProtocolVersion = `Bad Request: Unsupported protocol version (supported versions: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')})`

@Injectable()
export class McpAuthGuard implements CanActivate {
  readonly #logger = new Logger('McpAuth')
  readonly #warn = throttledLogger((line) => this.#logger.warn(line))

  constructor(
    @Inject(MCP_ACCESS) private readonly access: McpAccessStore,
    @Inject(MCP_SECURITY) private readonly security: McpSecurity,
    @Inject(MCP_WEB_SEARCH_KEY) private readonly searchKey: Pick<WebSearchKey, 'available'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp()
    const req = http.getRequest<McpRequest>()
    const res = http.getResponse<Response>()
    res.setHeader('Cache-Control', 'no-store')
    const fail = (status: number, message: string): never => {
      if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="raditi-mcp"')
      throw new McpHttpError(status, mcpErrorId(req.body), message)
    }
    const seen = new Set<string>()
    for (let index = 0; index < req.rawHeaders.length; index += 2) {
      const name = req.rawHeaders[index]!.toLowerCase()
      if (!['authorization', 'host', 'origin', 'mcp-protocol-version'].includes(name)) continue
      if (seen.has(name)) fail(400, 'Invalid MCP headers')
      seen.add(name)
    }
    if (!mcpHeadersAllowed(req.headers, this.security)) fail(403, 'MCP origin is not allowed')
    if (req.originalUrl !== '/mcp') fail(400, 'Invalid MCP route')
    const protocolVersion = req.headers['mcp-protocol-version']
    if (
      protocolVersion !== undefined &&
      (typeof protocolVersion !== 'string' ||
        !SUPPORTED_PROTOCOL_VERSIONS.includes(protocolVersion))
    )
      // The SDK's own refusal shape, without echoing the header: a client that probes a newer
      // protocol (`server/discover` of the rmcp library) recognises it and falls back to legacy
      // initialize.
      throw new McpHttpError(400, null, unsupportedProtocolVersion)
    const authorization = req.headers.authorization ?? ''
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
    if (!MCP_TOKEN_PATTERN.test(token)) return fail(401, 'MCP token is invalid or expired')
    let authorized: McpTurnAccess | null
    try {
      authorized = await this.access.authenticate(token)
    } catch (error) {
      // The class and codes only: never the token, its hash or the request.
      this.#warn('MCP authorization is unavailable', mcpErrorSummary(error))
      return fail(503, 'MCP authorization is unavailable')
    }
    if (!authorized) return fail(401, 'MCP token is invalid or expired')
    let families = mcpToolFamiliesOf(authorized, this.security)
    // The web search is offered while its key is in Vault (spec §20, «Веб-поиск агента»).
    if (families.includes('search') && !(await this.searchKey.available()))
      families = families.filter((family) => family !== 'search')
    // The synonyms `doc_*` of the artifacts (docs/plan/88-artifacts.md, Ар3): called, never listed.
    if (families.includes('artifacts') && isToolCall(req.body))
      families = [...families, 'artifact_synonyms']
    // A pass of a scheduled run without its client (docs/plan/82-scheduled-tasks.md, Зп28, Зп32):
    // a call that needs the client's word — with `confirmedByClient`, or a change of the tasks or
    // of the pages, which the pass is not offered — is answered as a refusal of its tool before
    // the body is judged by its family.
    if (req.method === 'POST' && authorized.unattended && mcpCallNeedsClient(req.body))
      throw new McpToolRefusal(mcpErrorId(req.body), MCP_UNATTENDED_REFUSAL)
    if (req.method === 'POST' && !mcpBodyAllowed(req.body, families)) {
      // A tool of the turn whose arguments alone are wrong: its own refusal with the fields to fix,
      // in the words of the platform's schema (plan 101, С3, ОН15); anything else — a bare 400.
      const refusal = mcpArgumentsRefusal(req.body, families)
      if (refusal) throw new McpToolRefusal(mcpErrorId(req.body), refusal)
      fail(400, 'Invalid MCP request')
    }
    // The SDK's Node/Web adapter rejects noncanonical IPv6 spellings when constructing a
    // Request URL. Only after exact-host validation, forward the same canonical authority.
    req.headers.host = new URL(`http://${req.headers.host}`).host
    req[MCP_REQUEST_ACCESS] = authorized
    req[MCP_REQUEST_TOOLS] = families
    return true
  }
}
