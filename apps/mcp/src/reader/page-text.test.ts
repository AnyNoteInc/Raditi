import { describe, expect, it } from 'vitest'

import {
  charsetOf,
  decodeBody,
  decodeEntities,
  htmlText,
  pageTitle,
  plainText,
  textPages,
} from './page-text.ts'

const base = new URL('https://news.example/articles/42?ref=x')
const filler = 'Текст статьи о малом бизнесе. '.repeat(10)

describe('htmlText', () => {
  it('keeps the article and drops scripts, styles, menus, footers and forms', () => {
    const html = `<!doctype html><html><head><title>Заголовок &laquo;статьи&raquo;</title>
      <style>body{color:red}</style><script>var secret = "window.evil()"</script></head>
      <body><header><a href="/">Логотип</a></header>
      <nav><ul><li><a href="/a">Меню 1</a></li><li>Меню 2</li></ul></nav>
      <main><h1>Главное</h1><p>${filler}</p><ul><li>Пункт один</li><li>Пункт два</li></ul>
        <aside>Реклама</aside>
        <table><tr><th>Год</th><th>Выручка</th></tr><tr><td>2025</td><td>1&nbsp;000</td></tr></table>
        <form><input name="q"><button>Найти</button></form>
      </main>
      <footer>© 2026 Подвал</footer><noscript>Включите JS</noscript></body></html>`
    const { title, text } = htmlText(html, base)
    expect(title).toBe('Заголовок «статьи»')
    expect(text).toContain('# Главное')
    expect(text).toContain('Текст статьи о малом бизнесе.')
    expect(text).toContain('- Пункт один\n- Пункт два')
    expect(text).toContain('Год | Выручка')
    expect(text).toContain('2025 | 1 000')
    for (const dropped of [
      'color:red',
      'window.evil',
      'Меню',
      'Логотип',
      'Реклама',
      'Подвал',
      'Найти',
      'Включите JS',
    ])
      expect(text, dropped).not.toContain(dropped)
  })

  it('gives links as [text](absolute address), hiding their secrets and skipping scripts', () => {
    const html = `<body><p>${filler} Смотрите <a href="/report.html?token=abc&page=2">отчёт</a>,
      <a href="javascript:alert(1)">кнопку</a> и <a href="#top">наверх</a>.</p></body>`
    const { text } = htmlText(html, base)
    expect(text).toContain('[отчёт](https://news.example/report.html?token=[hidden]&page=2)')
    expect(text).toContain(
      '[отчёт](https://news.example/report.html?token=[hidden]&page=2),\nкнопку и наверх.',
    )
    expect(text).not.toContain('javascript:')
  })

  it('reads a page without <main> by its body and without <head> end', () => {
    const html = `<html><head><title>T</title><body><div>${filler}</div><p>Второй абзац</p></body>`
    const { title, text } = htmlText(html, base)
    expect(title).toBe('T')
    expect(text).toContain('Второй абзац')
    expect(text).not.toMatch(/^T\b/)
  })

  it('survives broken markup: an unclosed script, a stray tag, comments', () => {
    const html = `<body><p>${filler}</p><!-- hidden comment --><p>Конец</p><script>never shown`
    const { text } = htmlText(html, base)
    expect(text).toContain('Конец')
    expect(text).not.toContain('never shown')
    expect(text).not.toContain('hidden comment')
  })

  it('takes the title from <h1> when <title> is empty', () => {
    expect(pageTitle('<title> </title><h1>Имя <b>страницы</b></h1>')).toBe('Имя страницы')
  })
})

describe('decodeEntities', () => {
  it('undoes named and numeric references and leaves unknown ones', () => {
    expect(decodeEntities('&amp;&lt;&#1055;&#x440;&mdash;&unknown;&#0;')).toBe('&<Пр—&unknown;')
  })
})

describe('textPages', () => {
  it('cuts long text at paragraphs into pages of the limit', () => {
    const paragraph = 'слово '.repeat(150).trim()
    const text = Array.from({ length: 40 }, () => paragraph).join('\n\n')
    const pages = textPages(text, 12_000, 40)
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages) expect(page.length).toBeLessThanOrEqual(12_000)
    expect(pages.join('\n\n').replace(/\s+/g, ' ')).toBe(text.replace(/\s+/g, ' '))
  })

  it('cuts a text without spaces at the limit and stops at the last page', () => {
    const pages = textPages('x'.repeat(50), 10, 3)
    expect(pages).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(10)])
    expect(textPages('', 10, 3)).toEqual([''])
  })
})

describe('charset', () => {
  it('reads windows-1251 named by the header or by a meta tag', () => {
    const bytes = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])
    expect(decodeBody(bytes, charsetOf('text/html; charset=windows-1251', bytes))).toBe('Привет')
    const page = Buffer.concat([Buffer.from('<meta charset="windows-1251">'), bytes])
    expect(decodeBody(page, charsetOf('text/html', page))).toContain('Привет')
    expect(charsetOf('text/html', Buffer.from('<p>'))).toBe('utf-8')
    expect(decodeBody(Buffer.from('ok'), 'no-such-charset')).toBe('ok')
  })
})

describe('plainText', () => {
  it('keeps plain text and takes the tags out of XML', () => {
    expect(plainText('a  b\n\n\n\nc', false)).toBe('a b\n\nc')
    expect(plainText('<rss><title>Новость &amp; факт</title></rss>', true)).toBe('Новость & факт')
  })
})

describe('hostile markup', () => {
  // A page is untrusted and up to 4 MB: a pattern retried at every unclosed element is quadratic
  // and would hold the event loop of the role for minutes.
  it.each([
    ['unclosed buttons', '<button>x'],
    ['unclosed links', '<a href=1>x'],
    ['unclosed titles', '<title>x'],
    ['unclosed heads', '<head>x'],
    ['unclosed scripts without >', '<script x'],
    ['cut CDATA', '<![CDATA[x'],
  ])('reads a megabyte of %s in linear time', (_label, unit) => {
    const html = `<body><main>${filler}${'<'.repeat(1000)}${unit.repeat(Math.ceil(1_000_000 / unit.length))}</main>`
    const started = performance.now()
    htmlText(html, base)
    expect(performance.now() - started).toBeLessThan(3000)
  })

  it.each([
    ['line separators', '\u2028'],
    ['byte order marks', '\ufeff'],
    ['ogham spaces', '\u1680'],
    ['spaces before a cell', ' \u2029'],
  ])('reads a megabyte of %s inside a line in linear time', (_label, unit) => {
    const html = `<body><main>${filler}<p>x${unit.repeat(Math.ceil(1_000_000 / unit.length))}y</p></main>`
    const started = performance.now()
    const { text } = htmlText(html, base)
    expect(performance.now() - started).toBeLessThan(3000)
    expect(text.endsWith('x y')).toBe(true)
  })

  it('keeps the text of a page whose names lower-case to more characters', () => {
    const html = `<body>${'İ'.repeat(300)}<main><p>${filler}</p></main><div>Хвост</div></body>`
    const { text } = htmlText(html, base)
    expect(text.startsWith('Текст статьи')).toBe(true)
    expect(text).not.toContain('Хвост')
  })
})
