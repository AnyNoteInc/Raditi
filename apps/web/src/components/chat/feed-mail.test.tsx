// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { FeedMailLeft, FeedMailSent } from './feed-mail'

afterEach(cleanup)

const clean = (text: string | null | undefined) => (text ?? '').replace(/\u00a0/g, ' ')

describe('the rows of «Почта» in the chat', () => {
  it('tells the email sent with its subject and excerpt, never an address', () => {
    const { container } = render(
      <FeedMailSent
        row={{ subject: 'Отчёт о продажах за неделю', preview: 'Здравствуйте! Выручка выросла.' }}
      />,
    )
    expect(screen.getByText('Письмо уходит на вашу почту')).toBeTruthy()
    expect(clean(container.textContent)).toContain('«Отчёт о продажах за неделю»')
    expect(screen.getByText('Здравствуйте! Выручка выросла.')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    expect(container.textContent).not.toContain('@')
    // The envelope is a picture only: it does not speak to a screen reader.
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('lists the names of the attachments in the order supplied', () => {
    const attachmentNames = ['Итоги за неделю.pdf', 'Продажи.xlsx']
    render(
      <FeedMailSent row={{ subject: 'Итоги', preview: 'Отчёт и таблица.', attachmentNames }} />,
    )
    expect(screen.getByRole('list', { name: 'Вложения' })).toBeTruthy()
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(attachmentNames)
  })

  it('shows a subject as text, never as markup', () => {
    const { container } = render(
      <FeedMailSent row={{ subject: '<b>Цены</b>', preview: '<script>x</script>' }} />,
    )
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(clean(container.textContent)).toContain('«<b>Цены</b>»')
  })

  it.each([
    ['secret', 'Письмо не отправлено: в письме нашлись данные, похожие на пароль или ключ.'],
    [
      'unverified',
      'Письмо не отправлено: почта не подтверждена — подтвердите её в настройках аккаунта.',
    ],
    ['limit', 'Письмо не отправлено: исчерпан суточный лимит писем.'],
    ['off', 'Письмо не отправлено: отправка писем выключена в разделе настроек «Встроенные MCP».'],
    [
      'attachment',
      'Письмо не отправлено: не удалось прикрепить файл. Проверьте его формат и доступность в чате.',
    ],
    [
      'attachment_size',
      'Письмо не отправлено: общий размер вложений превышает 3 МБ. Уменьшите файлы или отправьте их по отдельности.',
    ],
    ['failed', 'Письмо не отправлено: ответ агента оборвался или произошла ошибка.'],
  ] as const)('tells why an email was not sent: %s', (reason, text) => {
    const { container } = render(<FeedMailLeft row={{ reason }} />)
    expect(clean(container.textContent)).toBe(text)
  })
})
