import {
  readPageCodes,
  readPageLimits,
  readPageResultSchema,
  toolCallCodeSchema,
} from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import { PageFetchError, type FetchedPage } from './page-fetch.ts'
import {
  McpPageReader,
  READER_BUSY_MESSAGE,
  readPageRefusals,
  rememberedRefusal,
  type PageReadRecord,
} from './read-page.ts'
import type { AddressOrigin } from './search-hint.ts'
import { wikipediaArticle } from './wikipedia.ts'

const scope = {
  taskId: '01a22142-0000-7000-8000-000000000001',
  workspaceId: '01a22142-0000-7000-8000-000000000009',
  sessionId: 's1',
  firstEpoch: 1,
  turn: 3,
} as unknown as McpTurnAccess

const article = `<html><head><title>Статья</title></head><body><main><h1>Статья</h1><p>${'Факт о рынке. '.repeat(40)}</p></main></body></html>`

const page = (overrides: Partial<FetchedPage> = {}): FetchedPage => ({
  url: new URL('https://site.example/a'),
  status: 200,
  contentType: 'text/html; charset=utf-8',
  body: Buffer.from(article),
  ...overrides,
})

const readerOf = (fetch: (url: URL) => Promise<FetchedPage>) => {
  const lines: string[] = []
  const urls: string[] = []
  const reader = new McpPageReader({
    fetch: async (url) => {
      urls.push(url.href)
      return fetch(url)
    },
    log: (line) => lines.push(line),
  })
  return { reader, lines, urls }
}

describe('McpPageReader', () => {
  it('answers the main text, the title, the status and the final address', async () => {
    const { reader } = readerOf(async () =>
      page({ url: new URL('https://site.example/final?session_token=abc&id=7') }),
    )
    const answer = await reader.read(scope, 'https://site.example/a?x=1')
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    const { ok: _ok, ...result } = answer
    expect(readPageResultSchema.safeParse(result).success).toBe(true)
    expect(answer).toMatchObject({
      title: 'Статья',
      status: 200,
      page: 1,
      pages: 1,
      source: 'page',
      url: 'https://site.example/final?session_token=[hidden]&id=7',
    })
    expect(answer.text).toContain('# Статья')
    expect(answer.text).toContain('Факт о рынке.')
  })

  it('serves a long page by parts and refuses a part it does not have', async () => {
    const long = `<body>${Array.from({ length: 60 }, (_, i) => `<p>${`Абзац ${i}. `.repeat(60)}</p>`).join('')}</body>`
    const { reader } = readerOf(async () => page({ body: Buffer.from(long) }))
    const first = await reader.read(scope, 'https://site.example/long')
    if (!first.ok) throw new Error(first.code)
    expect(first.pages).toBeGreaterThan(1)
    expect(first.text.length).toBeLessThanOrEqual(readPageLimits.pageChars)
    const second = await reader.read(scope, 'https://site.example/long', 2)
    if (!second.ok) throw new Error(second.code)
    expect(second.page).toBe(2)
    expect(second.text).not.toBe(first.text)
    const beyond = await reader.read(scope, 'https://site.example/long', first.pages + 1)
    expect(beyond).toMatchObject({ ok: false, code: 'PAGE_OUT_OF_RANGE' })
  })

  it.each([
    [404, 'PAGE_NOT_FOUND'],
    [410, 'PAGE_NOT_FOUND'],
    [401, 'PAGE_BLOCKED'],
    [403, 'PAGE_BLOCKED'],
    [429, 'PAGE_BLOCKED'],
    [451, 'PAGE_BLOCKED'],
    [500, 'PAGE_UNREACHABLE'],
    [503, 'PAGE_UNREACHABLE'],
  ])('answers the status %i with %s', async (status, code) => {
    const { reader } = readerOf(async () => page({ status, body: Buffer.from('<p>error</p>') }))
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({ ok: false, code })
  })

  it('knows an anti-bot page under a status of success', async () => {
    const { reader } = readerOf(async () =>
      page({ body: Buffer.from('<title>Just a moment...</title><div id="cf-chl-widget"></div>') }),
    )
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({
      ok: false,
      code: 'PAGE_BLOCKED',
    })
  })

  it('knows the Yandex captcha page by its Russian words', async () => {
    const { reader } = readerOf(async () =>
      page({
        body: Buffer.from(
          '<title>Ой!</title><p>Подтвердите, что запросы отправляли вы, а не робот</p>',
        ),
      }),
    )
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({
      ok: false,
      code: 'PAGE_BLOCKED',
    })
  })

  it('reads an ordinary page that carries a captcha or the script of Cloudflare', async () => {
    const body = `<html><head><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head><body><main><p>${'Контакты и цены. '.repeat(20)}</p><form><div class="g-recaptcha"></div></form></main></body></html>`
    const { reader } = readerOf(async () => page({ body: Buffer.from(body) }))
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({ ok: true })
  })

  it('calls a page without text that carries a captcha blocked', async () => {
    const body = '<html><body><div class="smartcaptcha"></div></body></html>'
    const { reader } = readerOf(async () => page({ body: Buffer.from(body) }))
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({
      ok: false,
      code: 'PAGE_BLOCKED',
    })
  })

  it.each([
    ['address_refused', 'PAGE_ADDRESS_REFUSED'],
    ['timeout', 'PAGE_TIMEOUT'],
    ['too_large', 'PAGE_TOO_LARGE'],
    ['unreachable', 'PAGE_UNREACHABLE'],
    ['too_many_redirects', 'PAGE_UNREACHABLE'],
  ] as const)('answers a fetch that failed with %s as %s', async (reason, code) => {
    const { reader } = readerOf(async () => {
      throw new PageFetchError(reason)
    })
    expect(await reader.read(scope, 'https://site.example/a')).toMatchObject({ ok: false, code })
  })

  it('refuses a file that is not text and a page that shows its text with scripts', async () => {
    const pdf = readerOf(async () =>
      page({ contentType: 'application/pdf', body: Buffer.from('%PDF-1.7') }),
    )
    expect(await pdf.reader.read(scope, 'https://site.example/a.pdf')).toMatchObject({
      code: 'PAGE_NOT_TEXT',
    })
    const spa = readerOf(async () =>
      page({
        body: Buffer.from('<html><body><div id="root"></div><script>app()</script></body></html>'),
      }),
    )
    expect(await spa.reader.read(scope, 'https://site.example/app')).toMatchObject({
      code: 'PAGE_EMPTY',
    })
  })

  it('reads plain text and JSON as they are', async () => {
    const { reader } = readerOf(async () =>
      page({
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify({ value: 'x'.repeat(60) })),
      }),
    )
    const answer = await reader.read(scope, 'https://api.example/data.json')
    expect(answer).toMatchObject({ ok: true, title: '' })
  })

  it('forbids reopening a refused address with another tool, and not a page of scripts (plan 102, finding A)', () => {
    for (const code of ['PAGE_NOT_FOUND', 'PAGE_BLOCKED', 'PAGE_UNREACHABLE'] as const)
      expect(readPageRefusals[code]).toContain('Do not open this address with another tool')
    expect(readPageRefusals.PAGE_EMPTY).not.toContain('another tool')
  })

  it('tells the agent to leave a site after its second failure in the turn', async () => {
    const { reader } = readerOf(async () => page({ status: 404, body: Buffer.from('') }))
    const first = await reader.read(scope, 'https://site.example/1')
    const second = await reader.read(scope, 'https://site.example/2')
    if (first.ok || second.ok) throw new Error('read')
    expect(first.message).toBe(readPageRefusals.PAGE_NOT_FOUND)
    expect(second.message).toContain('do not open it again in this turn')
    const other = await reader.read(
      { ...scope, turn: 4 } as McpTurnAccess,
      'https://site.example/3',
    )
    if (other.ok) throw new Error('read')
    expect(other.message).toBe(readPageRefusals.PAGE_NOT_FOUND)
  })

  it('stops at the limit of reads a turn', async () => {
    const { reader, urls } = readerOf(async () => page())
    for (let i = 0; i < readPageLimits.turnReads; i++)
      expect((await reader.read(scope, `https://site.example/${i}`)).ok).toBe(true)
    expect(await reader.read(scope, 'https://site.example/more')).toMatchObject({
      ok: false,
      code: 'PAGE_TURN_LIMIT',
    })
    expect(urls).toHaveLength(readPageLimits.turnReads)
  })

  it('journals the host, the status, the bytes and the code — never the path, the query or the text', async () => {
    const { reader, lines } = readerOf(async () => page())
    await reader.read(scope, 'https://site.example/secret-path?client=Иванов&token=abc')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(
      /^read_page task=\S+ turn=3 host=site\.example status=200 bytes=\d+ code=ok ms=\d+$/,
    )
    for (const leaked of ['secret-path', 'client', 'token', 'Факт'])
      expect(lines[0]).not.toContain(leaked)
  })

  const title = '%D0%9C%D0%B0%D0%BB%D1%8B%D0%B9_%D0%B1%D0%B8%D0%B7%D0%BD%D0%B5%D1%81'

  it('reads an article of Wikipedia through the REST API of MediaWiki and names its page', async () => {
    const { reader, urls, lines } = readerOf(async (url) =>
      page({ url, contentType: 'text/html; charset=utf-8', body: Buffer.from(article) }),
    )
    const answer = await reader.read(scope, 'https://ru.m.wikipedia.org/wiki/Малый_бизнес#История')
    expect(urls).toEqual([`https://ru.wikipedia.org/w/rest.php/v1/page/${title}/html`])
    expect(lines[0]).toMatch(/code=ok ms=\d+$/)
    expect(answer).toMatchObject({
      ok: true,
      source: 'wikipedia',
      url: 'https://ru.wikipedia.org/wiki/%D0%9C%D0%B0%D0%BB%D1%8B%D0%B9_%D0%B1%D0%B8%D0%B7%D0%BD%D0%B5%D1%81',
    })
  })

  it.each([403, 404, 410])(
    'falls back to rest_v1 when the REST API of MediaWiki answers %i',
    async (status) => {
      const { reader, urls, lines } = readerOf(async (url) =>
        url.pathname.startsWith('/w/rest.php/')
          ? page({ url, status, body: Buffer.from('') })
          : page({ url, body: Buffer.from(article) }),
      )
      const answer = await reader.read(scope, 'https://ru.wikipedia.org/wiki/Малый_бизнес')
      expect(urls).toEqual([
        `https://ru.wikipedia.org/w/rest.php/v1/page/${title}/html`,
        `https://ru.wikipedia.org/api/rest_v1/page/html/${title}`,
      ])
      expect(answer).toMatchObject({ ok: true, source: 'wikipedia' })
      expect(lines[0]).toMatch(/code=ok ms=\d+ wiki=rest_v1$/)
    },
  )

  it('answers the fallback of Wikipedia as it is, and never falls back on other statuses', async () => {
    const missing = readerOf(async (url) => page({ url, status: 404, body: Buffer.from('') }))
    expect(await missing.reader.read(scope, 'https://en.wikipedia.org/wiki/Nothing')).toMatchObject(
      { ok: false, code: 'PAGE_NOT_FOUND' },
    )
    expect(missing.urls).toHaveLength(2)
    const busy = readerOf(async (url) => page({ url, status: 429, body: Buffer.from('') }))
    expect(await busy.reader.read(scope, 'https://en.wikipedia.org/wiki/X')).toMatchObject({
      ok: false,
      code: 'PAGE_BLOCKED',
    })
    expect(busy.urls).toEqual(['https://en.wikipedia.org/w/rest.php/v1/page/X/html'])
    // An address refused by the checks of the fetch is not retried on the old API either.
    const refused = readerOf(async () => {
      throw new PageFetchError('address_refused')
    })
    expect(await refused.reader.read(scope, 'https://en.wikipedia.org/wiki/X')).toMatchObject({
      code: 'PAGE_ADDRESS_REFUSED',
    })
    expect(refused.urls).toHaveLength(1)
  })

  describe('the journal of reads', () => {
    it('writes a row a read with the host, the status, the bytes and the code only', async () => {
      const rows: PageReadRecord[] = []
      const reader = new McpPageReader({
        fetch: async () => page(),
        log: () => {},
        record: async (row) => {
          rows.push(row)
        },
      })
      await reader.read(scope, 'https://Site.Example/secret-path?client=Иванов&token=abc')
      await vi.waitFor(() => expect(rows).toHaveLength(1))
      expect(rows[0]).toEqual({
        workspaceId: scope.workspaceId,
        taskId: scope.taskId,
        turnNo: 3,
        host: 'site.example',
        status: 200,
        bytes: Buffer.byteLength(article),
        code: 'ok',
        ms: expect.any(Number),
        busy: false,
      })
      const written = JSON.stringify(rows[0])
      for (const leaked of ['secret-path', 'client', 'token', 'Факт'])
        expect(written).not.toContain(leaked)
    })

    it('answers the agent when the row cannot be written', async () => {
      const reader = new McpPageReader({
        fetch: async () => page(),
        log: () => {},
        record: async () => {
          throw new Error('database is out')
        },
      })
      expect((await reader.read(scope, 'https://site.example/a')).ok).toBe(true)
      const sync = new McpPageReader({
        fetch: async () => page(),
        log: () => {},
        record: () => {
          throw new Error('thrown at once')
        },
      })
      expect((await sync.read(scope, 'https://site.example/a')).ok).toBe(true)
    })
  })

  describe('the wait for a slot', () => {
    function busyReader(queueWaitMs: number) {
      const lines: string[] = []
      const releases: Array<() => void> = []
      const reader = new McpPageReader({
        concurrency: 1,
        queueWaitMs,
        log: (line) => lines.push(line),
        fetch: () => new Promise<FetchedPage>((resolve) => releases.push(() => resolve(page()))),
      })
      return { reader, lines, releases }
    }

    it('refuses with PAGE_TIMEOUT at its deadline, gives the read back and keeps the slot', async () => {
      const { reader, lines, releases } = busyReader(20)
      const first = reader.read(scope, 'https://slow.example/a')
      const waited = await reader.read(scope, 'https://site.example/b')
      expect(waited).toEqual({ ok: false, code: 'PAGE_TIMEOUT', message: READER_BUSY_MESSAGE })
      expect(lines.at(-1)).toMatch(/host=site\.example status=0 .*code=PAGE_TIMEOUT .*queue=full$/)
      expect(releases).toHaveLength(1)
      releases[0]!()
      expect((await first).ok).toBe(true)
      // The slot is free again; the host of the refused read is not counted as failing.
      const third = reader.read(scope, 'https://site.example/b')
      await vi.waitFor(() => expect(releases).toHaveLength(2))
      releases[1]!()
      expect((await third).ok).toBe(true)
    })

    it('hands the slot over in order and never runs more than the limit', async () => {
      const { reader, releases } = busyReader(10_000)
      const answers = [1, 2, 3].map((n) => reader.read(scope, `https://site.example/${n}`))
      await vi.waitFor(() => expect(releases).toHaveLength(1))
      releases[0]!()
      await vi.waitFor(() => expect(releases).toHaveLength(2))
      releases[1]!()
      await vi.waitFor(() => expect(releases).toHaveLength(3))
      releases[2]!()
      expect((await Promise.all(answers)).every((answer) => answer.ok)).toBe(true)
    })

    it(`gives a busy read back ${readPageLimits.busyReturns} times a turn, then counts it`, async () => {
      const rows: PageReadRecord[] = []
      let release = () => {}
      const reader = new McpPageReader({
        concurrency: 1,
        queueWaitMs: 5,
        log: () => {},
        record: async (row) => {
          rows.push(row)
        },
        fetch: () => new Promise<FetchedPage>((resolve) => (release = () => resolve(page()))),
      })
      // Another turn holds the only slot for the whole test.
      const holder = reader.read({ ...scope, turn: 9 } as McpTurnAccess, 'https://slow.example/a')
      const busyReads = readPageLimits.turnReads + readPageLimits.busyReturns
      for (let i = 0; i < busyReads; i++)
        expect(await reader.read(scope, `https://site.example/${i}`)).toMatchObject({
          code: 'PAGE_TIMEOUT',
        })
      // The loop ends at the limit of the turn instead of retrying for ever.
      expect(await reader.read(scope, 'https://site.example/more')).toMatchObject({
        code: 'PAGE_TURN_LIMIT',
      })
      await vi.waitFor(() => expect(rows.filter((row) => row.busy)).toHaveLength(busyReads))
      release()
      expect((await holder).ok).toBe(true)
    })
  })

  it('has a next step for every code, and every code is a platform code of С1', () => {
    for (const code of readPageCodes) {
      expect(readPageRefusals[code].length).toBeGreaterThan(30)
      expect(toolCallCodeSchema.safeParse(code).success, code).toBe(true)
    }
  })
})

describe('a remembered address (docs/plan/106-harness-followups.md, Н1, НР1)', () => {
  const readerWith = (
    fetched: (url: URL) => Promise<FetchedPage>,
    origin: AddressOrigin | null | Error,
  ) => {
    const asked: string[] = []
    const reader = new McpPageReader({
      fetch: fetched,
      log: () => {},
      addressOrigin: async (_scope, address) => {
        asked.push(address.href)
        if (origin instanceof Error) throw origin
        return origin
      },
    })
    return { reader, asked }
  }
  const notFound = async () => page({ status: 404, body: Buffer.from('') })
  const unreachable = async (): Promise<FetchedPage> => {
    throw new PageFetchError('unreachable')
  }

  it('advises a search for a page not found or not reached while searches are left', async () => {
    const { reader, asked } = readerWith(notFound, { known: false, searchesLeft: 3 })
    const answer = await reader.read(scope, 'https://site.example/remembered#part')
    expect(answer).toEqual({
      ok: false,
      code: 'PAGE_NOT_FOUND',
      message: rememberedRefusal('PAGE_NOT_FOUND', 3),
    })
    expect(asked).toEqual(['https://site.example/remembered'])
    const down = readerWith(unreachable, { known: false, searchesLeft: 1 })
    expect(await down.reader.read(scope, 'https://gone.example/a')).toEqual({
      ok: false,
      code: 'PAGE_UNREACHABLE',
      message: rememberedRefusal('PAGE_UNREACHABLE', 1),
    })
  })

  it('keeps the plain refusal for an address of the results or of the client, with no search left, and when the origin is unknown', async () => {
    for (const origin of [
      { known: true } as const,
      { known: false, searchesLeft: 0 } as const,
      null,
      new Error('database'),
    ]) {
      const { reader } = readerWith(notFound, origin)
      const answer = await reader.read(scope, 'https://site.example/a')
      if (answer.ok) throw new Error('read')
      expect(answer.message).toBe(readPageRefusals.PAGE_NOT_FOUND)
    }
  })

  it('asks nothing for other refusals', async () => {
    const { reader, asked } = readerWith(async () => page({ status: 403, body: Buffer.from('') }), {
      known: false,
      searchesLeft: 3,
    })
    const answer = await reader.read(scope, 'https://site.example/a')
    expect(answer).toMatchObject({ ok: false, code: 'PAGE_BLOCKED' })
    expect(asked).toEqual([])
  })

  it('still tells the agent to leave a site after its second failure', async () => {
    const { reader } = readerWith(notFound, { known: false, searchesLeft: 2 })
    await reader.read(scope, 'https://site.example/1')
    const second = await reader.read(scope, 'https://site.example/2')
    if (second.ok) throw new Error('read')
    expect(second.message).toContain('raditi_search_web first (2 searches left in this turn)')
    expect(second.message).toMatch(/do not open it again in this turn\.$/)
  })

  it('says to search instead of another remembered address, never bans one, and keeps the rules of a refusal', () => {
    for (const code of ['PAGE_NOT_FOUND', 'PAGE_UNREACHABLE'] as const) {
      const text = rememberedRefusal(code, 2)
      expect(text).toContain(
        "neither in the results of a search of this turn nor in the client's request",
      )
      expect(text).toContain('find the page with raditi_search_web first (2 searches left')
      expect(text).toContain('do not try another address you remember')
      expect(text).toContain('Do not open this address with another tool')
      expect(text).toContain('«не проверено»')
      expect(text).not.toMatch(/never open an address you remember/i)
    }
    expect(rememberedRefusal('PAGE_NOT_FOUND', 1)).toContain('(1 search left in this turn)')
  })
})

describe('wikipediaArticle', () => {
  it('takes the articles of any language and leaves other pages', () => {
    expect(wikipediaArticle(new URL('https://en.wikipedia.org/wiki/AC/DC'))).toMatchObject({
      api: new URL('https://en.wikipedia.org/w/rest.php/v1/page/AC%2FDC/html'),
      fallback: new URL('https://en.wikipedia.org/api/rest_v1/page/html/AC%2FDC'),
      page: new URL('https://en.wikipedia.org/wiki/AC%2FDC'),
    })
    for (const address of [
      'https://en.wikipedia.org/wiki/Special:Search?search=x',
      'https://ru.wikipedia.org/wiki/Служебная:Поиск',
      'https://en.wikipedia.org/w/index.php?title=X&action=edit',
      'https://en.wikipedia.org/wiki/X?oldid=5',
      'https://wikipedia.org.evil.example/wiki/X',
      'https://en.wikipedia.org/',
    ])
      expect(wikipediaArticle(new URL(address)), address).toBeUndefined()
  })
})
