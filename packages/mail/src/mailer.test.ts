import { describe, expect, it, vi } from 'vitest'

import { createMailer, mailerConfigFromEnv } from './mailer.ts'
import type { MailTransport, OutgoingEmail } from './transport.ts'

function fakeTransport() {
  const sent: OutgoingEmail[] = []
  const transport: MailTransport = {
    send: (email) => {
      sent.push(email)
      return Promise.resolve()
    },
  }
  return { transport, sent }
}

const verifyEmail = {
  kind: 'verify-email',
  to: 'owner@example.ru',
  data: { url: 'https://raditi.ru/api/auth/verify-email?token=abc' },
} as const

const agentLetter = {
  kind: 'agent-letter',
  to: 'owner@example.ru',
  data: {
    subject: 'Сводка',
    body: 'В приложении вы найдёте сводку.',
    chatUrl: 'https://raditi.ru/chats/1',
    settingsUrl: 'https://raditi.ru/settings/builtin-mcp',
  },
  attachments: [
    { filename: 'отчёт.txt', contentType: 'text/plain', content: Buffer.from('Данные') },
  ],
} as const

describe('createMailer', () => {
  it('renders the letter and sends it from noreply@raditi.ru', async () => {
    const { transport, sent } = fakeTransport()

    await createMailer({ transport }).sendMail(verifyEmail)

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      from: { email: 'noreply@raditi.ru', name: 'Радити' },
      to: 'owner@example.ru',
      subject: 'Подтвердите адрес почты',
    })
    expect(sent[0]?.html).toContain('href="https://raditi.ru/api/auth/verify-email?token=abc"')
  })

  it('sends a billing letter with the link to the «Тарифы» page', async () => {
    const { transport, sent } = fakeTransport()

    await createMailer({ transport }).sendMail({
      kind: 'payment-succeeded',
      to: 'owner@example.ru',
      data: { item: 'pack', packCredits: 100, amount: '1990.00', appUrl: 'https://raditi.ru' },
    })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'owner@example.ru', subject: 'Оплата прошла' })
    expect(sent[0]?.text).toContain('пакет из 100 кредитов')
    expect(sent[0]?.html).toContain('href="https://raditi.ru/settings/plans"')
  })

  it('passes agent letter attachments to the transport outside the rendered body', async () => {
    const { transport, sent } = fakeTransport()
    await createMailer({ transport }).sendMail(agentLetter)

    expect(sent[0]?.attachments).toEqual(agentLetter.attachments)
    expect(sent[0]?.text).toContain(agentLetter.data.body)
    expect(sent[0]?.text).not.toContain('Данные')
    expect(sent[0]?.html).not.toContain('Данные')
  })

  it('keeps the names and contents of attachments out of local logs', async () => {
    const logger = { info: vi.fn() }
    await createMailer({ logger }).sendMail(agentLetter)

    expect(logger.info).toHaveBeenCalledOnce()
    const line = String(logger.info.mock.calls[0]?.[0])
    expect(line).not.toContain('отчёт.txt')
    expect(line).not.toContain('Данные')
    expect(line).not.toContain(agentLetter.attachments[0].content.toString('base64'))
  })

  it('rejects invalid billing data before sending', async () => {
    const { transport, sent } = fakeTransport()

    await expect(
      createMailer({ transport }).sendMail({
        kind: 'payment-failed',
        to: 'owner@example.ru',
        data: {
          planName: 'Бизнес',
          amount: '12900',
          paymentMethod: 'СБП',
          giftCreditsLeft: 0,
          appUrl: 'https://raditi.ru',
        },
      }),
    ).rejects.toThrow()
    expect(sent).toHaveLength(0)
  })

  it('rejects an invalid recipient before sending', async () => {
    const { transport, sent } = fakeTransport()

    await expect(
      createMailer({ transport }).sendMail({ ...verifyEmail, to: 'not-an-email' }),
    ).rejects.toThrow()
    expect(sent).toHaveLength(0)
  })

  it('propagates delivery failures so the job is retried', async () => {
    const transport: MailTransport = { send: () => Promise.reject(new Error('down')) }

    await expect(createMailer({ transport }).sendMail(verifyEmail)).rejects.toThrow('down')
  })

  it('logs the subject and the links instead of sending without an API key', async () => {
    const logger = { info: vi.fn() }

    await createMailer({ logger }).sendMail(verifyEmail)

    expect(logger.info).toHaveBeenCalledOnce()
    const line = String(logger.info.mock.calls[0]?.[0])
    expect(line).toContain('Подтвердите адрес почты')
    expect(line).toContain('https://raditi.ru/api/auth/verify-email?token=abc')
  })
})

describe('mailerConfigFromEnv', () => {
  it('passes the SendSay key through', () => {
    expect(mailerConfigFromEnv({ APP_ENV: 'production', SENDSAY_API_KEY: 'key' })).toEqual({
      sendsayApiKey: 'key',
    })
  })

  it.each([
    ['missing', undefined],
    ['blank', ''],
    ['misspelt', 'prod'],
  ])('refuses a %s APP_ENV instead of assuming development', (_case, APP_ENV) => {
    expect(() => mailerConfigFromEnv({ APP_ENV, SENDSAY_API_KEY: 'key' })).toThrow(
      '[mail] invalid configuration: APP_ENV: must be one of',
    )
  })

  it('treats an empty key as absent in development', () => {
    expect(mailerConfigFromEnv({ APP_ENV: 'development', SENDSAY_API_KEY: '' })).toEqual({
      sendsayApiKey: undefined,
    })
  })

  it('requires the key in production', () => {
    for (const key of ['', ' ']) {
      expect(() => mailerConfigFromEnv({ APP_ENV: 'production', SENDSAY_API_KEY: key })).toThrow(
        'SENDSAY_API_KEY: is required when APP_ENV=production',
      )
    }
  })
})
