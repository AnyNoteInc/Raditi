import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import {
  fetchableUrl,
  pageAddressResolver,
  pageFetcher,
  PageFetchError,
  READER_USER_AGENT,
} from './page-fetch.ts'

const platform = [{ address: '45.8.250.0', prefix: 24, family: 4 as const }]

const resolverOf = (addresses: string[], options: { allowLoopback?: boolean } = {}) =>
  pageAddressResolver({
    refusedSubnets: platform,
    allowLoopback: options.allowLoopback ?? false,
    resolve: async () =>
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
  })

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof PageFetchError ? error.reason : 'other'),
  )

describe('the addresses the reader takes (SSRF)', () => {
  it('takes a name whose every address is public', async () => {
    expect(await resolverOf(['93.184.216.34'])(new URL('https://example.com/'))).toEqual({
      address: '93.184.216.34',
      family: 4,
    })
    expect(await resolverOf(['2606:2800:220:1::'])(new URL('https://example.com/'))).toEqual({
      address: '2606:2800:220:1::',
      family: 6,
    })
  })

  it('refuses a name with any private, loopback, link-local, metadata or platform address', async () => {
    for (const addresses of [
      ['10.0.0.1'],
      ['172.16.5.4'],
      ['192.168.1.1'],
      ['127.0.0.1'],
      ['169.254.169.254'],
      ['100.100.100.200'],
      ['0.0.0.0'],
      ['45.8.250.117'],
      ['93.184.216.34', '10.0.0.1'],
      ['::1'],
      ['fc00::1'],
      ['fd12:3456::1'],
      ['fe80::1'],
      ['::ffff:127.0.0.1'],
      ['::ffff:10.0.0.1'],
      ['2002:a00:1::'],
      ['64:ff9b::a00:1'],
      ['::'],
    ])
      expect(
        await reasonOf(resolverOf(addresses)(new URL('https://example.com/'))),
        String(addresses),
      ).toBe('address_refused')
  })

  it('refuses an address literal of a private network without resolving it', async () => {
    let lookups = 0
    const resolve = pageAddressResolver({
      refusedSubnets: platform,
      resolve: async () => {
        lookups += 1
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    for (const address of [
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:7f00:1]/',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://017700000001/',
      'http://10.1/',
    ])
      expect(await reasonOf(resolve(new URL(address))), address).toBe('address_refused')
    expect(lookups).toBe(0)
  })

  it('refuses localhost and the names of internal zones whatever the resolver says', async () => {
    for (const address of [
      'http://localhost/',
      'http://LOCALHOST./',
      'http://db.localhost/',
      'http://vault.raditi.internal/',
      'http://printer.local/',
    ])
      expect(await reasonOf(resolverOf(['93.184.216.34'])(new URL(address))), address).toBe(
        'address_refused',
      )
  })

  it('answers a name without addresses or a failed lookup as unreachable', async () => {
    expect(await reasonOf(resolverOf([])(new URL('https://example.com/')))).toBe('unreachable')
    const failing = pageAddressResolver({
      refusedSubnets: [],
      resolve: async () => {
        throw new Error('ENOTFOUND')
      },
    })
    expect(await reasonOf(failing(new URL('https://nowhere.example/')))).toBe('unreachable')
  })

  it('takes only http and https on the ports of the web, without a user or a password', () => {
    expect(fetchableUrl(new URL('https://example.com/'))).toBe(true)
    expect(fetchableUrl(new URL('http://example.com:8080/'))).toBe(true)
    expect(fetchableUrl(new URL('https://example.com:8443/'))).toBe(true)
    expect(fetchableUrl(new URL('http://example.com:5432/'))).toBe(false)
    expect(fetchableUrl(new URL('http://example.com:6379/'))).toBe(false)
    expect(fetchableUrl(new URL('http://example.com:8200/'))).toBe(false)
    expect(fetchableUrl(new URL('ftp://example.com/'))).toBe(false)
    expect(fetchableUrl(new URL('file:///etc/passwd'))).toBe(false)
    expect(fetchableUrl(new URL('gopher://example.com/'))).toBe(false)
    expect(fetchableUrl(new URL('https://user:pass@example.com/'))).toBe(false)
  })
})

describe('pageFetcher against a server of this machine', () => {
  let server: Server | undefined
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  const serve = async (handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
  }

  /** `site.example` is this machine: a stand's name, the way a test reaches a loopback server. */
  const fetcherOf = (options: { timeoutMs?: number; bodyBytes?: number } = {}) => {
    const lookups: string[] = []
    const fetch = pageFetcher({
      refusedSubnets: platform,
      allowLoopback: true,
      anyPort: true,
      resolve: async (host) => {
        lookups.push(host)
        if (host === 'site.example' || host === 'other.example')
          return [{ address: '127.0.0.1', family: 4 }]
        if (host === 'evil.example') return [{ address: '10.0.0.5', family: 4 }]
        throw new Error('ENOTFOUND')
      },
      ...options,
    })
    return { fetch, lookups }
  }

  it('connects to the checked address with the name as Host and an honest User-Agent', async () => {
    let seen: IncomingMessage['headers'] = {}
    const port = await serve((req, res) => {
      seen = req.headers
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><body><p>Привет</p></body></html>')
    })
    const { fetch, lookups } = fetcherOf()
    const page = await fetch(new URL(`http://site.example:${port}/a?b=1`))
    expect(page.status).toBe(200)
    expect(page.body.toString('utf8')).toContain('Привет')
    expect(seen.host).toBe(`site.example:${port}`)
    expect(seen['user-agent']).toBe(READER_USER_AGENT)
    expect(READER_USER_AGENT).toMatch(/Raditi/)
    // One lookup a hop: a resolver that answers otherwise later is never asked again.
    expect(lookups).toEqual(['site.example'])
  })

  it('checks every redirect again and refuses one into a private network', async () => {
    const port = await serve((req, res) => {
      if (req.url === '/meta') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' })
        res.end()
      } else if (req.url === '/evil') {
        res.writeHead(301, { location: `http://evil.example:${port}/` })
        res.end()
      } else if (req.url === '/ok') {
        res.writeHead(302, { location: `http://other.example:${port}/final` })
        res.end()
      } else {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end('final page')
      }
    })
    const { fetch, lookups } = fetcherOf()
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/meta`)))).toBe(
      'address_refused',
    )
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/evil`)))).toBe(
      'address_refused',
    )
    const page = await fetch(new URL(`http://site.example:${port}/ok`))
    expect(page.url.href).toBe(`http://other.example:${port}/final`)
    expect(page.body.toString()).toBe('final page')
    expect(lookups).toContain('other.example')
  })

  it('refuses a redirect to another scheme', async () => {
    const port = await serve((_req, res) => {
      res.writeHead(302, { location: 'file:///etc/passwd' })
      res.end()
    })
    const { fetch } = fetcherOf()
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/`)))).toBe('address_refused')
  })

  it('stops an endless chain of redirects', async () => {
    const port = await serve((req, res) => {
      res.writeHead(302, { location: `/r${Number(req.url!.slice(2) || 0) + 1}` })
      res.end()
    })
    const { fetch } = fetcherOf()
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/r0`)))).toBe(
      'too_many_redirects',
    )
  })

  it('refuses a body above the limit, declared or streamed, and a decompression bomb', async () => {
    const bomb = gzipSync(Buffer.alloc(2 * 1024 * 1024, 'a'))
    const port = await serve((req, res) => {
      if (req.url === '/declared') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(10_000_000) })
        res.end()
      } else if (req.url === '/bomb') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })
        res.end(bomb)
      } else {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(Buffer.alloc(200_000, 'b'))
      }
    })
    const { fetch } = fetcherOf({ bodyBytes: 100_000 })
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/declared`)))).toBe('too_large')
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/streamed`)))).toBe('too_large')
    expect(bomb.length).toBeLessThan(100_000)
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/bomb`)))).toBe('too_large')
  })

  it('reads a compressed body', async () => {
    const port = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' })
      res.end(gzipSync('сжатый текст'))
    })
    const { fetch } = fetcherOf()
    const page = await fetch(new URL(`http://site.example:${port}/`))
    expect(page.body.toString('utf8')).toBe('сжатый текст')
  })

  it('gives up on a silent server at its deadline', async () => {
    const port = await serve(() => {
      // never answers
    })
    const { fetch } = fetcherOf({ timeoutMs: 150 })
    const started = Date.now()
    expect(await reasonOf(fetch(new URL(`http://site.example:${port}/`)))).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('never reaches a loopback server where the configuration does not allow one', async () => {
    let reached = false
    const port = await serve((_req, res) => {
      reached = true
      res.end('x')
    })
    const fetch = pageFetcher({
      refusedSubnets: [],
      anyPort: true,
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    })
    expect(await reasonOf(fetch(new URL(`http://rebind.example:${port}/`)))).toBe('address_refused')
    expect(await reasonOf(fetch(new URL(`http://127.0.0.1:${port}/`)))).toBe('address_refused')
    expect(reached).toBe(false)
  })
})
