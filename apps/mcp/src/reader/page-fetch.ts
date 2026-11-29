import type { LookupAddress } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import type { IncomingMessage } from 'node:http'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import type { Readable } from 'node:stream'

import {
  ipLiteral,
  isLoopbackAddress,
  publicAddressCheck,
  type RefusedSubnet,
} from '@repo/ip-address'
import { readPageLimits } from '@repo/domain'

/**
 * One fetch of a public page for `raditi_read_page` (docs/plan/101-harness-reliability.md, К1,
 * ОН18). The mcp role holds the database and Vault on the host network, so a page it fetches must
 * never be one of the platform or of a private network (SSRF):
 * - only http and https, on the ports of the web (80, 443, 8080, 8443), no user or password;
 * - the name is resolved once and every address it has must be public unicast outside the
 *   platform's subnets (`SANDBOX_EGRESS_REFUSED_SUBNETS`) — a name with one private address is
 *   refused whole; the connection goes to the address that was checked, with the name as SNI and
 *   Host, so a resolver that answers otherwise later (DNS rebinding) changes nothing;
 * - every redirect is a new address checked the same way, at most `readPageLimits.redirects`;
 * - the body is capped after decompression, the whole fetch by one deadline.
 */

/** Ports a page of the web is served on. */
const WEB_PORTS: ReadonlySet<number> = new Set([80, 443, 8080, 8443])

/**
 * The User-Agent of the reader: it names the platform honestly, as Wikimedia's policy asks, and
 * nothing of the client, the chat or the turn.
 */
export const READER_USER_AGENT = 'RaditiReader/1.0 (+https://raditi.ru; page reader of Raditi)'

export type FetchFailure =
  'address_refused' | 'unreachable' | 'timeout' | 'too_large' | 'too_many_redirects'

export class PageFetchError extends Error {
  constructor(readonly reason: FetchFailure) {
    super(reason)
  }
}

export interface FetchedPage {
  /** The address of the last answer. */
  url: URL
  status: number
  contentType: string
  body: Buffer
}

export type ResolveName = (host: string) => Promise<readonly LookupAddress[]>

export interface PageFetchPolicy {
  refusedSubnets: readonly RefusedSubnet[]
  /** Outside production, for tests and stands alone: a loopback server is taken. */
  allowLoopback?: boolean
  resolve?: ResolveName
  timeoutMs?: number
  bodyBytes?: number
  /** A test serves plain HTTP on any port of loopback. */
  anyPort?: boolean
}

const resolveAll: ResolveName = (host) => dnsLookup(host, { all: true, verbatim: true })

/** Whether an address may be fetched at all, before any name is resolved. */
export function fetchableUrl(url: URL, anyPort = false): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '' || url.hostname === '') return false
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return anyPort || WEB_PORTS.has(port)
}

/** The checked address a host is reached at; refuses a name with any non-public address. */
export function pageAddressResolver(policy: PageFetchPolicy) {
  const isPublic = publicAddressCheck(policy.refusedSubnets)
  const allowed = (address: string) =>
    isPublic(address) || (policy.allowLoopback === true && isLoopbackAddress(address))
  const resolve = policy.resolve ?? resolveAll
  return async (url: URL): Promise<{ address: string; family: 4 | 6 }> => {
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const literal = ipLiteral(host)
    let addresses: readonly LookupAddress[]
    if (literal !== undefined)
      addresses = [{ address: literal, family: literal.includes(':') ? 6 : 4 }]
    else {
      // `localhost` and the like never leave this machine, whatever a resolver says.
      if (/(^|\.)localhost$|(^|\.)(internal|local|home\.arpa)$/i.test(host.replace(/\.$/, '')))
        throw new PageFetchError('address_refused')
      try {
        addresses = await resolve(host)
      } catch {
        throw new PageFetchError('unreachable')
      }
    }
    if (addresses.length === 0) throw new PageFetchError('unreachable')
    if (!addresses.every((entry) => allowed(entry.address)))
      throw new PageFetchError('address_refused')
    const chosen = addresses[0]!
    const address = ipLiteral(chosen.address) ?? chosen.address
    return { address, family: address.includes(':') ? 6 : 4 }
  }
}

/** The body as it came, decompressed by its encoding; null — an encoding the reader does not read. */
function decoded(response: IncomingMessage): Readable | null {
  const encoding = String(response.headers['content-encoding'] ?? 'identity')
    .trim()
    .toLowerCase()
  if (encoding === '' || encoding === 'identity') return response
  if (encoding === 'gzip' || encoding === 'x-gzip') return response.pipe(createGunzip())
  if (encoding === 'deflate') return response.pipe(createInflate())
  if (encoding === 'br') return response.pipe(createBrotliDecompress())
  return null
}

/**
 * Fetches a page by GET with the checks above. A redirect without a valid Location ends the fetch
 * with the redirect's own answer.
 */
export function pageFetcher(policy: PageFetchPolicy) {
  const resolveAddress = pageAddressResolver(policy)
  const timeoutMs = policy.timeoutMs ?? readPageLimits.timeoutMs
  const bodyBytes = policy.bodyBytes ?? readPageLimits.bodyBytes
  const anyPort = policy.anyPort === true

  const once = async (url: URL, signal: AbortSignal) => {
    if (!fetchableUrl(url, anyPort)) throw new PageFetchError('address_refused')
    const target = await resolveAddress(url)
    const secure = url.protocol === 'https:'
    const request = secure ? httpsRequest : httpRequest
    return new Promise<{ status: number; headers: IncomingMessage['headers']; body: Buffer }>(
      (resolve, reject) => {
        // The first outcome holds: destroying a stream after it emits errors of its own.
        let settled = false
        const fail = (reason: FetchFailure, ...streams: Readable[]) => {
          if (!settled) reject(new PageFetchError(reason))
          settled = true
          for (const stream of streams) stream.destroy()
        }
        const lost = () => fail(signal.aborted ? 'timeout' : 'unreachable')
        const req = request(
          {
            host: target.address,
            family: target.family,
            port: url.port === '' ? (secure ? 443 : 80) : Number(url.port),
            path: `${url.pathname}${url.search}`,
            method: 'GET',
            headers: {
              host: url.host,
              'user-agent': READER_USER_AGENT,
              accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
              'accept-language': 'ru,en;q=0.8',
              'accept-encoding': 'gzip, deflate, br',
            },
            signal,
            // No pooled sockets: each request goes to the address it checked.
            agent: false,
            ...(secure && ipLiteral(url.hostname) === undefined
              ? { servername: url.hostname }
              : {}),
          },
          (response) => {
            const status = response.statusCode ?? 0
            if (status >= 300 && status < 400) {
              // No socket is reused: a redirect's body is never read, however long it runs.
              settled = true
              resolve({ status, headers: response.headers, body: Buffer.alloc(0) })
              response.destroy()
              return
            }
            const declared = Number(response.headers['content-length'])
            if (Number.isFinite(declared) && declared > bodyBytes) {
              fail('too_large', response)
              return
            }
            const stream = decoded(response)
            if (stream === null) {
              fail('unreachable', response)
              return
            }
            const chunks: Buffer[] = []
            let size = 0
            stream.on('data', (chunk: Buffer) => {
              size += chunk.length
              if (size > bodyBytes) fail('too_large', stream, response)
              else chunks.push(chunk)
            })
            stream.once('end', () => {
              if (settled) return
              settled = true
              resolve({ status, headers: response.headers, body: Buffer.concat(chunks) })
            })
            stream.once('error', lost)
            response.once('aborted', lost)
            response.once('error', lost)
          },
        )
        req.once('error', lost)
        req.end()
      },
    )
  }

  return async (start: URL): Promise<FetchedPage> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const deadline = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new PageFetchError('timeout')), {
          once: true,
        })
      })
      let url = start
      for (let hop = 0; ; hop++) {
        const answer = await Promise.race([once(url, controller.signal), deadline])
        const location = answer.headers.location
        if (answer.status >= 300 && answer.status < 400 && typeof location === 'string') {
          if (hop >= readPageLimits.redirects) throw new PageFetchError('too_many_redirects')
          const next = URL.parse(location, url)
          if (next === null) throw new PageFetchError('unreachable')
          next.hash = ''
          url = next
          continue
        }
        return {
          url,
          status: answer.status,
          contentType: String(answer.headers['content-type'] ?? '').toLowerCase(),
          body: answer.body,
        }
      }
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  }
}
export type FetchPage = ReturnType<typeof pageFetcher>
