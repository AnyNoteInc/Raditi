import { afterEach, describe, expect, it, vi } from 'vitest'

import { createSendsayTransport, type SendsayClient } from './sendsay.ts'
import { MailDeliveryError, type OutgoingEmail } from './transport.ts'

const email: OutgoingEmail = {
  from: { email: 'noreply@raditi.ru', name: 'Радити' },
  to: 'owner@example.ru',
  subject: 'Подтвердите адрес почты',
  html: '<p>Здравствуйте!</p>',
  text: 'Здравствуйте!',
}

const pdf = {
  filename: 'Отчёт за декабрь.pdf',
  contentType: 'application/pdf',
  content: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff]),
}

function fakeClient(request: SendsayClient['request']) {
  const client = { request: vi.fn(request) }
  return { client, transport: createSendsayTransport({ apiKey: 'test-key' }, client) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('SendSay transport', () => {
  it('sends one transactional issue.send request', async () => {
    const { client, transport } = fakeClient(() => Promise.resolve({ 'track.id': '1' }))

    await transport.send(email)

    expect(client.request).toHaveBeenCalledExactlyOnceWith({
      action: 'issue.send',
      sendwhen: 'now',
      letter: {
        subject: 'Подтвердите адрес почты',
        'from.name': 'Радити',
        'from.email': 'noreply@raditi.ru',
        message: { html: '<p>Здравствуйте!</p>', text: 'Здравствуйте!' },
      },
      'users.list': 'owner@example.ru',
      group: 'personal',
    })
  })

  it('sends the original bytes as letter.attaches in one issue.send request', async () => {
    const { client, transport } = fakeClient(() => Promise.resolve({ 'track.id': '1' }))
    const csv = Buffer.from('дата,сумма\n13.12,78')
    await transport.send({
      ...email,
      attachments: [pdf, { filename: 'итоги.csv', contentType: 'text/csv', content: csv }],
    })

    expect(client.request).toHaveBeenCalledExactlyOnceWith({
      action: 'issue.send',
      sendwhen: 'now',
      letter: {
        subject: email.subject,
        'from.name': email.from.name,
        'from.email': email.from.email,
        message: { html: email.html, text: email.text },
        attaches: [
          {
            name: pdf.filename,
            'mime-type': 'application/pdf',
            encoding: 'base64',
            content: 'JVBERi0A/w==',
          },
          {
            name: 'итоги.csv',
            'mime-type': 'text/csv',
            encoding: 'base64',
            content: csv.toString('base64'),
          },
        ],
      },
      'users.list': email.to,
      group: 'personal',
    })
  })

  it('avoids reserved and duplicate SendSay attachment names', async () => {
    const { client, transport } = fakeClient(() => Promise.resolve({ 'track.id': '1' }))
    await transport.send({
      ...email,
      attachments: ['1-_a.pdf', '_a.pdf', '1-_A.pdf'].map((filename) => ({ ...pdf, filename })),
    })
    expect(client.request.mock.calls[0]?.[0]).toMatchObject({
      letter: {
        attaches: [{ name: '1-_a.pdf' }, { name: '2-_a.pdf' }, { name: '1-1-_A.pdf' }],
      },
    })
  })

  it('omits file details echoed in provider errors', async () => {
    const { transport } = fakeClient(() =>
      Promise.reject({ id: 'error/attach', explain: pdf.filename, request: pdf }),
    )
    await expect(transport.send({ ...email, attachments: [pdf] })).rejects.toMatchObject({
      code: 'error/attach',
      message: 'SendSay rejected the letter (error/attach)',
    })
  })

  it('turns a SendSay error object into MailDeliveryError without the request', async () => {
    const { transport } = fakeClient(() =>
      Promise.reject({ id: 'error/email/invalid', explain: 'bad address', request: { secret: 1 } }),
    )

    const error = await transport.send(email).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(MailDeliveryError)
    expect(error).toMatchObject({ code: 'error/email/invalid' })
    expect((error as Error).message).toContain('bad address')
    expect((error as Error).message).not.toContain('secret')
  })

  it('fails on an error envelope in the response', async () => {
    const { transport } = fakeClient(() =>
      Promise.resolve({ errors: [{ id: 'error/auth/failed', explain: 'wrong key' }] }),
    )

    await expect(transport.send(email)).rejects.toMatchObject({ code: 'error/auth/failed' })
  })

  it('wraps network errors', async () => {
    const { transport } = fakeClient(() => Promise.reject(new TypeError('fetch failed')))

    await expect(transport.send(email)).rejects.toMatchObject({
      name: 'MailDeliveryError',
      code: 'network',
    })
  })

  it('gives up when SendSay does not answer in time', async () => {
    vi.useFakeTimers()
    const client = { request: vi.fn(() => new Promise<unknown>(() => {})) }
    const transport = createSendsayTransport({ apiKey: 'test-key', timeoutMs: 1000 }, client)

    const sending = transport.send(email).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1000)

    expect(await sending).toMatchObject({ code: 'timeout' })
  })
})
