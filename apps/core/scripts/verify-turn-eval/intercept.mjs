/* global Headers, URL */
// The recorded web of the turn-eval stand inside the role mcp (verify-turn-eval.mjs), loaded with
// `--import` before the role's own code:
//   node --import 'file:///…/intercept.mjs?port=<fixture server>' dist/main.js
// The real code of the role runs unchanged — the key of the search read from Vault, the limits of
// a turn and their rows, the parsing of Yandex's XML, the SSRF checks of the page reader, its
// redirects and decoding — and only the last hop is the stand's:
//   - a request to Yandex Search API (`fetch` of yandex-search.ts) goes to the fixture server's
//     `/__search`, which answers in the service's own form;
//   - every public name the role resolves (node:dns/promises `lookup`, the page reader's resolver)
//     resolves to one public address of the stand, and a request of node:http or node:https to that
//     address goes to the fixture server in plain HTTP, its Host, path and headers kept, with the
//     scheme it was meant for in `x-turn-eval-scheme`.
// Nothing else of the role changes: its database, Vault and browser worker are on loopback and are
// reached as they are. The address is a documentation-free public one nothing here ever connects
// to: if a request escaped the rewrite, the live guard of the stand refuses it by host.
import dnsPromises from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

const parameters = new URL(import.meta.url).searchParams
const port = Number(parameters.get('port') ?? Number.NaN)
if (!Number.isInteger(port) || port < 1024 || port > 65_535)
  throw new Error('Turn-eval intercept: invalid fixture port')

/** What every public name resolves to inside the role (never connected to: see the rewrite). */
export const RECORDED_ADDRESS = '93.184.215.14'
const YANDEX_SEARCH = 'https://searchapi.api.cloud.yandex.net/'
const LOCAL_NAME = /^(?:localhost|.*\.localhost|host\.docker\.internal)$/i
const IP_LITERAL = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-f:]+\]?)$/i

const marker = Symbol.for('raditi.turn-eval-intercept')
if (!globalThis[marker]) {
  globalThis[marker] = true

  const lookup = dnsPromises.lookup.bind(dnsPromises)
  dnsPromises.lookup = async (host, options) => {
    const name = String(host ?? '')
    if (LOCAL_NAME.test(name) || IP_LITERAL.test(name)) return lookup(host, options)
    const all = typeof options === 'object' && options !== null && options.all === true
    const entry = { address: RECORDED_ADDRESS, family: 4 }
    return all ? [entry] : entry
  }

  const recorded = (options) =>
    options !== null &&
    typeof options === 'object' &&
    !(options instanceof URL) &&
    (options.host === RECORDED_ADDRESS || options.hostname === RECORDED_ADDRESS)

  /** The same request in plain HTTP to the fixture server, everything the reader set kept. */
  const toFixtures = (options, scheme) => {
    const {
      agent: _agent,
      servername: _servername,
      family: _family,
      host: _host,
      hostname: _hostname,
      port: _port,
      ...rest
    } = options
    return {
      ...rest,
      host: '127.0.0.1',
      port,
      agent: false,
      headers: { ...options.headers, 'x-turn-eval-scheme': scheme },
    }
  }
  const plainRequest = http.request
  const secureRequest = https.request
  https.request = function interceptedHttps(options, ...rest) {
    if (recorded(options)) return plainRequest(toFixtures(options, 'https'), ...rest)
    return secureRequest.call(this, options, ...rest)
  }
  http.request = function interceptedHttp(options, ...rest) {
    if (recorded(options)) return plainRequest(toFixtures(options, 'http'), ...rest)
    return plainRequest.call(this, options, ...rest)
  }

  const fetch = globalThis.fetch
  globalThis.fetch = function interceptedFetch(input, init) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
    if (typeof url === 'string' && url.startsWith(YANDEX_SEARCH)) {
      const { redirect: _redirect, ...rest } = init ?? {}
      const headers = new Headers(rest.headers)
      // The key of the stand's synthetic search goes nowhere, not even to the fixture server.
      headers.delete('authorization')
      return fetch(`http://127.0.0.1:${port}/__search`, { ...rest, headers })
    }
    return fetch(input, init)
  }

  // Named imports of node:dns/promises, node:http and node:https see the functions above.
  syncBuiltinESMExports()
}
