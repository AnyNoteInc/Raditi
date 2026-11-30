import { describe, expect, it } from 'vitest'

import { blockOfResult, pageBlockOf, pageHostOf } from './page-block.ts'

const tree = (text: string, truncated = false) => ({ text, truncated })
const links = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `- link "Результат ${i}" [ref=e${i}]:\n  - /url: https://r${i}.example.test/`,
  ).join('\n')

describe('pages that are no content (plan 101, С8)', () => {
  it('knows a search engine wall by its address, whatever the tree', () => {
    expect(
      pageBlockOf({ url: 'https://www.google.com/sorry/index?continue=x', title: 'Sorry...' }),
    ).toBe('SEARCH_ENGINE')
    expect(
      pageBlockOf({
        url: 'https://consent.google.com/ml?continue=x',
        title: 'Before you continue',
      }),
    ).toBe('SEARCH_ENGINE')
    expect(pageBlockOf({ url: 'https://yandex.ru/showcaptcha?retpath=x', title: 'Ой!' })).toBe(
      'SEARCH_ENGINE',
    )
    expect(
      pageBlockOf(
        { url: 'https://html.duckduckgo.com/html/?q=x', title: 'DuckDuckGo' },
        tree('- text "Unfortunately, bots use DuckDuckGo too."'),
      ),
    ).toBe('SEARCH_ENGINE')
  })

  it('knows an empty result page of a search engine, and lets a full one pass', () => {
    const bing = { url: 'https://www.bing.com/search?q=ai+law+2026', title: 'ai law 2026 - Поиск' }
    expect(
      pageBlockOf(bing, tree('- searchbox "Введите запрос" [ref=e1]\n- link "Bing" [ref=e2]')),
    ).toBe('SEARCH_ENGINE')
    expect(
      pageBlockOf(bing, tree(`- heading "There are no results for ai law 2026"\n${links(8)}`)),
    ).toBe('SEARCH_ENGINE')
    expect(pageBlockOf(bing, tree(links(10)))).toBeUndefined()
    // A tree cut short, or no tree at all, is no evidence of an empty page.
    expect(pageBlockOf(bing, tree('- searchbox "Введите запрос"', true))).toBeUndefined()
    expect(pageBlockOf(bing)).toBeUndefined()
    // A page of the engine that is no search: its home page, its maps.
    expect(
      pageBlockOf({ url: 'https://www.google.com/', title: 'Google' }, tree('- searchbox')),
    ).toBeUndefined()
    expect(
      pageBlockOf(
        { url: 'https://yandex.ru/maps/?text=кафе', title: 'Яндекс Карты' },
        tree('- text "x"'),
      ),
    ).toBeUndefined()
  })

  it('knows an anti-bot check of any site by its title, its address or the words of a short page', () => {
    expect(pageBlockOf({ url: 'https://shop.example.test/', title: 'Just a moment...' })).toBe(
      'PAGE_BLOCKED',
    )
    expect(pageBlockOf({ url: 'https://shop.example.test/', title: 'DDoS-Guard' })).toBe(
      'PAGE_BLOCKED',
    )
    expect(
      pageBlockOf({
        url: 'https://shop.example.test/cdn-cgi/challenge-platform/h/b',
        title: 'shop',
      }),
    ).toBe('PAGE_BLOCKED')
    expect(
      pageBlockOf(
        { url: 'https://news.example.test/a', title: 'news.example.test' },
        tree('- heading "Verify you are human by completing the action below."'),
      ),
    ).toBe('PAGE_BLOCKED')
  })

  it('leaves a page of content alone: a form with a CAPTCHA box, an article about CAPTCHAs', () => {
    const form = { url: 'https://client.example.test/contacts', title: 'Контакты' }
    expect(
      pageBlockOf(
        form,
        tree(
          '- textbox "Имя" [ref=e1]\n- textbox "Сообщение" [ref=e2]\n- checkbox "Я не робот" [ref=e3]',
        ),
      ),
    ).toBeUndefined()
    const article = `- heading "Why sites ask: are you a robot?"\n${'- paragraph "text of the article"\n'.repeat(200)}`
    expect(
      pageBlockOf(
        { url: 'https://blog.example.test/captcha', title: 'About CAPTCHAs' },
        tree(article),
      ),
    ).toBeUndefined()
    expect(pageBlockOf({ url: 'not an address', title: 'Just a moment...' })).toBeUndefined()
  })

  it('reads the tree of a whole page only', () => {
    const result = {
      tool: 'web_observe' as const,
      observation: 'o1',
      page: { pageId: 1, url: 'https://www.bing.com/search?q=x', title: 'x' },
      tabs: [],
      controller: 'agent' as const,
      tree: '- link "x" [ref=e1]',
      truncated: false,
    }
    expect(blockOfResult(result, true)).toBe('SEARCH_ENGINE')
    expect(blockOfResult(result, false)).toBeUndefined()
    expect(blockOfResult({ tool: 'web_click', page: result.page }, true)).toBeUndefined()
    expect(
      blockOfResult(
        { tool: 'web_open', page: { ...result.page, title: 'Just a moment...' } },
        true,
      ),
    ).toBe('SEARCH_ENGINE')
  })

  it('takes the host of an address, never its path', () => {
    expect(pageHostOf('https://WWW.Example.test./a/b?c=d#e')).toBe('example.test')
    expect(pageHostOf('https://user:pw@sub.example.test:8443/x')).toBe('sub.example.test')
    expect(pageHostOf('/relative')).toBeUndefined()
  })
})
