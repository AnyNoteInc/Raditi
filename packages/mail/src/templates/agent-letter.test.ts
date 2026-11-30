import { describe, expect, it } from 'vitest'

import { renderTemplate } from './index.ts'
import type { MailData } from './schemas.ts'

// The letter the agent composed (docs/plan/107-agent-mail.md, Пч7): escaped first, then only a
// safe subset of Markdown becomes markup.

const base: MailData['agent-letter'] = {
  subject: 'Сводка за неделю',
  body: 'Текст',
  chatUrl: 'https://raditi.ru/chats/0199a3f2-0000-7000-8000-000000000001',
  settingsUrl: 'https://raditi.ru/settings/builtin-mcp',
}

const render = (body: string, extra: Partial<MailData['agent-letter']> = {}) =>
  renderTemplate('agent-letter', { ...base, ...extra, body })

/** The part of the HTML the agent's body became: between the opening div and the rule below it. */
function bodyHtml(html: string): string {
  const start = html.indexOf('<div style="max-width:560px;margin:0 auto">')
  return html.slice(
    start + '<div style="max-width:560px;margin:0 auto">'.length,
    html.indexOf('<hr'),
  )
}

/** Every tag of the HTML, as written. */
const tagsOf = (html: string): string[] => html.match(/<[a-z][^>]*>/giu) ?? []

describe('the letter of the agent', () => {
  it('takes its subject from the agent, says who wrote it and links to the chat and the settings', () => {
    const out = render('Продажи выросли.')
    expect(out.subject).toBe('Сводка за неделю')
    expect(out.html).toContain('<title>Сводка за неделю</title>')
    expect(out.html).toContain('Это письмо подготовил агент Радити по вашей просьбе в чате.')
    expect(out.html).toContain(`href="${base.chatUrl}"`)
    expect(out.html).toContain('Открыть чат')
    expect(out.html).toContain('«Настройки → Встроенные MCP»')
    expect(out.html).toContain(base.settingsUrl)
  })

  it('keeps the body as it is in the plain-text part, with our note and links below', () => {
    const body =
      '# Итоги\n\n- **Выручка**: 100 000 ₽\n- <b>не тег</b>\n\n[Отчёт](https://example.ru/r)'
    const out = render(body)
    expect(out.text.startsWith(body)).toBe(true)
    expect(out.text).toContain('Это письмо подготовил агент Радити')
    expect(out.text).toContain(`Открыть чат: ${base.chatUrl}`)
    expect(out.text).toContain(base.settingsUrl)
    expect(out.text).not.toContain('<strong>')
  })

  it('refuses a subject of two lines, an empty body and links that are not http(s)', () => {
    expect(() => render('Текст', { subject: 'Тема\nBcc: evil@example.ru' })).toThrow()
    expect(() => render('   ')).toThrow()
    expect(() => render('Текст', { chatUrl: 'javascript:alert(1)' })).toThrow()
    expect(() => render('Текст', { settingsUrl: 'data:text/html,hi' })).toThrow()
  })

  it('escapes the subject in the title', () => {
    const out = render('Текст', { subject: '<script>alert(1)</script> & "Ко"' })
    expect(out.html).toContain(
      '<title>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Ко&quot;</title>',
    )
    expect(out.subject).toBe('<script>alert(1)</script> & "Ко"')
  })
})

describe('the Markdown of the agent', () => {
  it('renders headings, lists, paragraphs, bold and links', () => {
    const html = bodyHtml(
      render(
        [
          '# Итоги недели',
          '## Продажи',
          '### Детали',
          'Первая строка',
          'вторая строка',
          '',
          '- один',
          '* два',
          '',
          '1. первый',
          '2) второй',
          '',
          '**Важно**: смотрите [отчёт](https://example.ru/report?a=1&b=2) и https://raditi.ru/x.',
        ].join('\n'),
      ).html,
    )
    expect(html).toMatch(/<h1 [^>]*>Итоги недели<\/h1>/u)
    expect(html).toMatch(/<h2 [^>]*>Продажи<\/h2>/u)
    expect(html).toMatch(/<h3 [^>]*>Детали<\/h3>/u)
    expect(html).toContain('<p style="margin:0 0 16px">Первая строка<br>вторая строка</p>')
    expect(html).toMatch(/<ul [^>]*><li>один<\/li><li>два<\/li><\/ul>/u)
    expect(html).toMatch(/<ol [^>]*><li>первый<\/li><li>второй<\/li><\/ol>/u)
    expect(html).toContain('<strong>Важно</strong>')
    expect(html).toContain('href="https://example.ru/report?a=1&amp;b=2"')
    expect(html).toContain('>отчёт</a>')
    // A bare address is a link; the full stop after it is not part of it.
    expect(html).toContain(
      'href="https://raditi.ru/x" style="color:#1f5eff">https://raditi.ru/x</a>.',
    )
  })

  it('leaves four hashes and other Markdown as text', () => {
    const html = bodyHtml(
      render('#### не заголовок\n> цитата\n`код`\n![img](https://e.ru/a.png)').html,
    )
    expect(html).not.toMatch(/<h4|<blockquote|<code|<img/u)
    expect(html).toContain('#### не заголовок')
    expect(html).toContain('&gt; цитата')
  })
})

describe('the safety of the agent letter', () => {
  const allowedTags =
    /^<(?:\/?(?:p|br|strong|ul|ol|li|h[1-3])\b[^>]*|a href="https?:\/\/[^"]*" style="color:#1f5eff")>$/u

  it.each([
    ['a script', '<script>alert(1)</script>'],
    ['an image with onerror', '<img src=x onerror=alert(1)>'],
    ['a quote breaking out of an attribute', '[x](https://e.ru/" onerror="alert(1))'],
    ['a quote in a bare address', 'https://e.ru/"onmouseover="alert(1)'],
    ['an apostrophe in a bare address', "https://e.ru/'onmouseover='alert(1)"],
    ['a style tag', '<style>body{display:none}</style>'],
    ['an iframe', '<iframe src="https://evil.example"></iframe>'],
    ['an entity', '&lt;script&gt; &#x3C;'],
  ])('writes no markup of its own for %s', (_case, body) => {
    const html = bodyHtml(render(body).html)
    for (const tag of tagsOf(html)) expect(tag).toMatch(allowedTags)
    expect(html).not.toMatch(/<(?:script|img|style|iframe)/iu)
    expect(html).not.toMatch(/\son[a-z]+="/iu)
  })

  it('escapes an entity the agent wrote, so it shows as written', () => {
    expect(bodyHtml(render('&lt;b&gt;').html)).toContain('&amp;lt;b&amp;gt;')
  })

  it.each([
    ['javascript:', '[нажмите](javascript:alert(1))'],
    ['JavaScript: in capitals', '[нажмите](JaVaScRiPt:alert(1))'],
    ['data:', '[нажмите](data:text/html;base64,PHNjcmlwdD4=)'],
    ['vbscript:', '[нажмите](vbscript:msgbox(1))'],
    ['a relative path', '[нажмите](/settings)'],
    ['a protocol-relative address', '[нажмите](//evil.example)'],
  ])('makes no link of %s', (_case, body) => {
    const html = bodyHtml(render(body).html)
    expect(html).not.toContain('<a ')
    expect(html).toContain('[нажмите](')
  })

  it.each([
    ['in a Markdown link', '[вход](https://user:secret@example.ru/admin)'],
    ['bare', 'https://admin:Qwerty123@example.ru/'],
    ['with a name alone', 'https://admin@example.ru/'],
  ])('makes no link of an address with credentials %s', (_case, body) => {
    const html = bodyHtml(render(body).html)
    expect(html).not.toContain('<a ')
  })

  it('keeps the href of a link inside its quotes whatever the address holds', () => {
    const html = bodyHtml(render('[x](https://e.ru/a?q=<b>&r="1")').html)
    for (const tag of tagsOf(html)) expect(tag).toMatch(allowedTags)
  })
})
