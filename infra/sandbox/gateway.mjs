/* global AbortController, Buffer, URL, clearTimeout, console, process, setTimeout */
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { renameSync, writeFileSync } from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { clientEgressConfig, listenClientEgress } from './client-egress.mjs'

const sharedRequestHeaders = ['authorization', 'content-type', 'accept']
/**
 * The LLM surface of the sandbox as data: the exact path of the CLI's wire format, the request
 * headers that go on to the role llm and the response headers that come back. Nothing else a
 * CLI sends leaves the sandbox network — the session headers of OpenCode (x-session-id,
 * x-session-affinity, x-opencode-session-id) and cookies stop here. The paths are the routes
 * of the LLM backends of the role llm, the headers what the role and those backends read and
 * answer with: a contract test of the role holds the three lists to them.
 */
export const llmPaths = Object.freeze(['/zai/v4/chat/completions', '/zai/paas/v4/chat/completions'])
export const llmRequestHeaders = Object.freeze([...sharedRequestHeaders, 'user-agent'])
export const llmResponseHeaders = Object.freeze(['content-type', 'retry-after'])
const mcpRequestHeaders = [
  ...sharedRequestHeaders,
  'mcp-session-id',
  'mcp-protocol-version',
  'last-event-id',
]
const mcpResponseHeaders = ['content-type', 'mcp-session-id', 'mcp-protocol-version']

/**
 * The relay of the role mcp for an MCP server with authorization
 * (docs/plan/81-mcp-server-credentials.md): one name of a skill under /mcp/skill/, nothing after
 * it — as SKILL_RELAY_PATH of @repo/domain. Which names a turn may use is the relay's to decide,
 * by the turn's admission and the server's row.
 */
export const skillRelayPath = /^\/mcp\/skill\/[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/

export const gatewayLimits = Object.freeze({
  // A backstop only. The role llm owns the 10-minute request limit and must reach it first:
  // if this proxy closed the socket earlier, the role would journal its own platform limit
  // as a billable client abort.
  llmMs: 11 * 60 * 1000,
  mcpMs: 20 * 60 * 1000,
  requestBytes: 16 * 1024 * 1024,
  responseBytes: 64 * 1024 * 1024,
  lingerMs: 5_000,
})
// The same shape and code as the role llm refusal for a declared oversized body.
const tooLarge = JSON.stringify({
  error: {
    type: 'invalid_request_error',
    code: 'raditi_body',
    message: 'Request body is too large',
  },
})

// No dynamic target selection, redirects, CONNECT, upgrades or arbitrary forwarded headers.
export function createGateway({ listenHost, clientIp, routes, llmUpstream, mcpUpstream }) {
  if (isIP(listenHost) !== 4 || isIP(clientIp) !== 4) throw new Error('Invalid gateway address')
  const targets = new Map()
  const target = (base, path) => {
    const url = new URL(base)
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error('Invalid gateway target')
    if (url.pathname !== '/' && url.pathname !== '')
      throw new Error('Gateway target must be an origin')
    return new URL(path, url)
  }
  if (routes.includes('llm')) {
    for (const path of llmPaths)
      targets.set(path, { url: target(llmUpstream, path), methods: ['POST'], group: 'llm' })
  }
  if (routes.includes('mcp'))
    targets.set('/mcp', {
      url: target(mcpUpstream, '/mcp'),
      methods: ['GET', 'POST', 'DELETE'],
      group: 'mcp',
    })
  const skillRoute = routes.includes('mcp')
    ? { methods: ['GET', 'POST', 'DELETE'], group: 'mcp' }
    : null
  const routeOf = (path) => {
    const exact = targets.get(path)
    if (exact) return exact
    if (skillRoute === null || typeof path !== 'string' || !skillRelayPath.test(path))
      return undefined
    return { ...skillRoute, url: target(mcpUpstream, path) }
  }
  let active = 0
  const server = createServer(async (req, res) => {
    const route = routeOf(req.url)
    const allowedRequestHeaders = route?.group === 'llm' ? llmRequestHeaders : mcpRequestHeaders
    if (
      req.socket.remoteAddress !== clientIp ||
      !['sandbox-gw', 'sandbox-gw:8080'].includes(req.headers.host ?? '') ||
      !route ||
      !route.methods.includes(req.method) ||
      active >= 8 ||
      !uniqueHeaders(req, ['host', ...allowedRequestHeaders])
    ) {
      res.writeHead(403, { 'content-type': 'text/plain', connection: 'close' })
      res.end('Request is not allowed\n')
      return
    }
    if (Number(req.headers['content-length']) > gatewayLimits.requestBytes) {
      refuseTooLarge(req, res)
      return
    }
    active += 1
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(),
      route.group === 'llm' ? gatewayLimits.llmMs : gatewayLimits.mcpMs,
    )
    let oversized = false
    // Regenerate framing for every method, including MCP GET/DELETE with a body.
    // Without it Node may send those bytes as another raw HTTP request upstream.
    const headers = { host: route.url.host, 'transfer-encoding': 'chunked' }
    const requestConnectionHeaders = connectionHeaders(req)
    for (const name of allowedRequestHeaders)
      if (!requestConnectionHeaders.has(name) && typeof req.headers[name] === 'string')
        headers[name] = req.headers[name]
    const abort = () => controller.abort()
    req.on('aborted', abort)
    res.on('close', abort)
    try {
      const request = route.url.protocol === 'https:' ? httpsRequest : httpRequest
      await new Promise((resolve, reject) => {
        const upstream = request(
          route.url,
          { method: req.method, headers, signal: controller.signal },
          async (response) => {
            if ((response.statusCode ?? 500) >= 300 && (response.statusCode ?? 500) < 400) {
              response.destroy()
              reject(new Error('Upstream redirects are not allowed'))
              return
            }
            const outputHeaders = {}
            const allowedResponseHeaders =
              route.group === 'llm' ? llmResponseHeaders : mcpResponseHeaders
            if (!uniqueHeaders(response, allowedResponseHeaders)) {
              response.destroy()
              reject(new Error('Ambiguous upstream response headers'))
              return
            }
            const responseConnectionHeaders = connectionHeaders(response)
            for (const name of allowedResponseHeaders)
              if (
                !responseConnectionHeaders.has(name) &&
                typeof response.headers[name] === 'string'
              )
                outputHeaders[name] = response.headers[name]
            res.writeHead(response.statusCode ?? 502, outputHeaders)
            try {
              await pipeline(response, limit(gatewayLimits.responseBytes), res)
              resolve()
            } catch (error) {
              reject(error)
            }
          },
        )
        upstream.on('error', reject)
        upstream.on('upgrade', (_response, socket) => {
          socket.destroy()
          reject(new Error('Upstream upgrades are not allowed'))
        })
        // The upstream clock starts now, not when the sandbox sends its first body byte.
        upstream.flushHeaders()
        // pipeline() would destroy req and its socket with it; an oversized upload must
        // leave the socket open for the refusal below.
        const body = limit(gatewayLimits.requestBytes, () => {
          oversized = true
        })
        req.on('error', reject)
        req.pipe(body)
        void pipeline(body, upstream).catch(reject)
      })
    } catch {
      controller.abort()
      if (res.headersSent) res.destroy()
      else if (oversized) refuseTooLarge(req, res)
      else {
        res.writeHead(502, { 'content-type': 'text/plain' })
        res.end('Gateway request failed\n')
      }
    } finally {
      // An early upstream reply must also stop an unfinished request upload.
      controller.abort()
      if (!req.readableEnded && !(oversized && !res.destroyed)) req.destroy()
      active -= 1
      clearTimeout(timer)
      req.removeListener('aborted', abort)
      res.removeListener('close', abort)
    }
  })
  server.on('connect', (_req, socket) => socket.destroy())
  server.on('upgrade', (_req, socket) => socket.destroy())
  server.on('clientError', (_error, socket) => socket.destroy())
  server.headersTimeout = 10_000
  server.requestTimeout = 60_000
  server.maxHeadersCount = 64
  return server
}

function connectionHeaders(message) {
  const value = message.headers.connection
  return new Set(
    typeof value === 'string'
      ? value
          .toLowerCase()
          .split(',')
          .map((s) => s.trim())
      : [],
  )
}

function uniqueHeaders(message, names) {
  const allowed = new Set(names)
  const seen = new Set()
  for (let index = 0; index < message.rawHeaders.length; index += 2) {
    const name = message.rawHeaders[index].toLowerCase()
    if (!allowed.has(name)) continue
    if (seen.has(name)) return false
    seen.add(name)
  }
  return true
}

// A final refusal: 502 would make the CLI upload the same oversized body again, and 413 the
// pinned CLI reads as an overflow of its context: it would ask for a compaction instead of
// ending the turn.
function refuseTooLarge(req, res) {
  // The refusal is decided, the answer waits until the rest of the upload has been read and
  // dropped. An answer that came while the runtime of the pinned CLI was still uploading made
  // it stop and keep the connection: its next request was then read here as the rest of this
  // body. Ending the connection behind an early answer only raced that request, and a reset
  // can cost a client the answer. After a body read to its end the connection is in order.
  const { socket } = req
  const answer = (headers) =>
    res.writeHead(400, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(tooLarge),
      ...headers,
    })
  const late = () => {
    // The upload did not end in time: the answer, the end of what this side sends behind it,
    // and the socket itself after one more linger.
    answer({ connection: 'close' }).write(tooLarge)
    socket.end()
    linger = setTimeout(() => socket.destroy(), gatewayLimits.lingerMs)
    linger.unref()
  }
  let linger = setTimeout(late, gatewayLimits.lingerMs)
  linger.unref()
  req.once('end', () => {
    if (res.headersSent) return socket.destroy()
    clearTimeout(linger)
    answer().end(tooLarge)
  })
  // On the response, not on the socket: the connection outlives this refusal, and a listener
  // left on it by every refused upload would stay there as long as the connection does.
  res.once('close', () => clearTimeout(linger))
  req.resume()
}

function limit(max, exceeded) {
  let bytes = 0
  return new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length
      if (bytes > max) exceeded?.()
      callback(bytes > max ? new Error('Gateway stream limit exceeded') : null, chunk)
    },
  })
}

/**
 * The client egress proxy of the turn (docs/plan/53-chat-preview-release.md, Р13) as the
 * gateway's environment names it: a listener of its own (client-egress.mjs) on EGRESS_PORT of
 * the gateway's address, for the sandbox's address only. EGRESS_OPEN=1 — the open internet of
 * the agent (owner's decision of 26.10.2026): every public host besides the listed ones. null —
 * the policy lists no host and keeps the internet closed.
 */
export function gatewayEgressConfig(env) {
  const open = env.EGRESS_OPEN === '1'
  if (env.EGRESS_OPEN !== undefined && env.EGRESS_OPEN !== '' && !open && env.EGRESS_OPEN !== '0')
    throw new Error('EGRESS_OPEN must be 1 or 0')
  if (!env.EGRESS_ALLOWED_HOSTS && !open) return null
  if (env.EGRESS_PORT === '8080') throw new Error('The egress proxy needs a port of its own')
  return clientEgressConfig({
    LISTEN_HOST: env.LISTEN_HOST,
    LISTEN_PORT: env.EGRESS_PORT,
    ALLOWED_HOSTS: env.EGRESS_ALLOWED_HOSTS,
    REFUSED_SUBNETS: env.EGRESS_REFUSED_SUBNETS,
    CLIENT_IPV4: env.CLIENT_IPV4,
    ALLOW_PUBLIC: open ? '1' : '',
  })
}

/**
 * Every `result` the egress proxy (client-egress.mjs) logs, and `other` for anything beyond them:
 * the closed list of sandboxEgressResults of @repo/domain, which a contract test holds this one to.
 */
export const egressResults = Object.freeze([
  'ok',
  'client_closed',
  'client_error',
  'client_lingered',
  'connect_timeout',
  'connect_error',
  'upstream_error',
  'idle',
  'busy',
  'method',
  'resolve',
  'forbidden_client',
  'forbidden_host',
  'forbidden_address',
  'forbidden_sni',
  'forbidden_request',
  'other',
])
/**
 * The egress counts of the turn (docs/plan/112-tech-dashboards.md, 3.7): in this container's own
 * tmpfs, which the sandbox cannot reach. The runner reads the file through Docker — no port of
 * its own — every minute and once more before it removes the gateway.
 */
export const egressCountsPath = '/run/raditi-gateway/egress.json'

function writeEgressCounts(text) {
  const temporary = `${egressCountsPath}.tmp`
  writeFileSync(temporary, text, { mode: 0o600 })
  // Atomic: a read never sees half a file.
  renameSync(temporary, egressCountsPath)
}

/**
 * The results of the egress proxy since the gateway started, by result alone: never a host, an
 * address or anything the client sent. `count` takes an entry of the proxy's log; the file is
 * written at most every `delayMs`, so a busy sandbox writes it no more often.
 */
export function egressTally({ write = writeEgressCounts, delayMs = 1_000 } = {}) {
  const counts = Object.fromEntries(egressResults.map((result) => [result, 0]))
  let timer = null
  const flush = () => {
    clearTimeout(timer)
    timer = null
    try {
      write(JSON.stringify(counts))
    } catch {
      // A count not written is only a metric lost; the proxy goes on.
    }
  }
  return {
    count(entry) {
      const result = entry?.result
      const key =
        typeof result === 'string' && result !== 'other' && egressResults.includes(result)
          ? result
          : 'other'
      counts[key] += 1
      if (timer === null) {
        timer = setTimeout(flush, delayMs)
        timer.unref?.()
      }
    },
    counts: () => ({ ...counts }),
    flush,
  }
}

/**
 * Starts the egress listener of the turn apart from the gateway's own: a failure of it after it
 * listens — an accept that fails for want of descriptors, say — is logged and closes it alone,
 * so the routes of the model and of MCP stay up. `options` go to the proxy (its `log`).
 */
export async function listenGatewayEgress(
  config,
  log = (line) => console.error(line),
  options = {},
) {
  const server = await listenClientEgress(config, options)
  server.on('error', () => {
    log('Client egress listener failed')
    server.close()
  })
  return server
}

/** The proxy's log as before, each entry counted by its result. */
function countedLog() {
  const tally = egressTally()
  return (entry) => {
    tally.count(entry)
    console.log(JSON.stringify(entry))
  }
}

if (process.argv[1]?.endsWith('/gateway.mjs')) {
  try {
    const server = createGateway({
      listenHost: process.env.LISTEN_HOST,
      clientIp: process.env.CLIENT_IPV4,
      routes: JSON.parse(process.env.ALLOWED_ROUTES ?? '[]'),
      llmUpstream: process.env.LLM_UPSTREAM,
      mcpUpstream: process.env.MCP_UPSTREAM,
    })
    const egress = gatewayEgressConfig(process.env)
    // Ready once every listener of the turn listens.
    const listening = [
      new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(8080, process.env.LISTEN_HOST, resolve)
      }),
      ...(egress ? [listenGatewayEgress(egress, undefined, { log: countedLog() })] : []),
    ]
    Promise.all(listening).then(
      () => writeFileSync('/run/raditi-gateway/ready', 'ready\n', { mode: 0o600 }),
      () => {
        console.error('Gateway listener failed')
        process.exitCode = 1
      },
    )
    server.on('error', () => {
      console.error('Gateway listener failed')
      process.exitCode = 1
    })
  } catch {
    console.error('Gateway configuration failed')
    process.exitCode = 1
  }
}
