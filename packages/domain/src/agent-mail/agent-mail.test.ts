import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  builtinMcpEnabledOf,
  builtinMcpServerInfo,
  defaultEnabledBuiltinMcpServers,
} from '../builtin-mcp/index.ts'
import { feedPayloadSchemas, readFeedRow } from '../tasks/client-feed.ts'
import {
  agentMailPreviewOf,
  mailReservationPayloadSchema,
  mailSendArgumentsSchema,
} from './arguments.ts'
import { agentMailRefusalCodes, agentMailRefusalText, agentMailRefusalTexts } from './errors.ts'
import { agentMailLimits } from './limits.ts'

const reservedId = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'

describe('the arguments of mail_send', () => {
  it('advertises optional attachments and preserves the selection through reservation', () => {
    const schema = z.toJSONSchema(mailSendArgumentsSchema, { io: 'input' })
    expect(schema.required).toEqual(['subject', 'body'])
    expect(schema.properties?.attachments).toMatchObject({
      type: 'array',
      minItems: 1,
      maxItems: 10,
    })
    const letter = {
      subject: 'Документы',
      body: 'Во вложении.',
      attachments: [
        { file: 'Смета.xlsx' },
        { previousFile: 'Сводка.md' },
        { attachmentId: reservedId },
        { documentId: reservedId },
      ],
    }
    expect(mailReservationPayloadSchema.parse(mailSendArgumentsSchema.parse(letter))).toEqual(
      letter,
    )
  })

  it.each(
    [
      [],
      [{ file: '../отчёт.pdf' }],
      [{ file: 'a\\b.pdf' }],
      [{ file: 'bad\r\nBcc: x.pdf' }],
      [{ file: 'a\u202eb.pdf' }],
      [{ file: 'отчёт.exe' }],
      [{ file: 'index.html' }],
      [{ file: 'url.pdf', url: 'https://example.org' }],
      [{ attachmentId: 'inbox/path' }],
      [{ documentId: reservedId, version: 13 }],
      [{ file: 'a.txt', attachmentId: reservedId }],
      [{ file: 'a.txt' }, { file: 'A.TXT' }],
      Array.from({ length: agentMailLimits.attachments + 1 }, (_, i) => ({ file: `${i}.txt` })),
    ].map((attachments) => ({ attachments })),
  )('rejects invalid references $attachments', ({ attachments }) => {
    expect(
      mailSendArgumentsSchema.safeParse({ subject: 'Тема', body: 'Текст', attachments }).success,
    ).toBe(false)
  })

  it('takes a subject and a body, trimmed', () => {
    expect(
      mailSendArgumentsSchema.parse({ subject: '  Сводка за неделю ', body: '# Итоги\n\n- раз' }),
    ).toEqual({ subject: 'Сводка за неделю', body: '# Итоги\n\n- раз' })
  })

  it.each([
    ['a recipient', { to: 'someone@example.ru' }],
    ['a copy', { cc: 'someone@example.ru' }],
    ['a hidden copy', { bcc: 'someone@example.ru' }],
    ['raw html', { html: '<b>x</b>' }],
  ])('refuses %s: the model never names an address', (_, extra) => {
    expect(
      mailSendArgumentsSchema.safeParse({ subject: 'Тема', body: 'Текст', ...extra }).success,
    ).toBe(false)
  })

  it.each([
    ['a line break', 'Тема\nBcc: x@example.ru'],
    ['a carriage return', 'Тема\rX'],
    ['a line separator', 'Тема X'],
    ['a zero-width joiner only', '‍'],
    ['nothing', '   '],
    ['too long', 'я'.repeat(agentMailLimits.subjectChars + 1)],
  ])('refuses a subject with %s', (_, subject) => {
    expect(mailSendArgumentsSchema.safeParse({ subject, body: 'Текст' }).success).toBe(false)
  })

  it('keeps line breaks and tabs of the body, refuses other control characters', () => {
    expect(mailSendArgumentsSchema.safeParse({ subject: 'Т', body: 'a\n\tb' }).success).toBe(true)
    expect(mailSendArgumentsSchema.safeParse({ subject: 'Т', body: 'a\u0000b' }).success).toBe(
      false,
    )
    expect(
      mailSendArgumentsSchema.safeParse({
        subject: 'Т',
        body: 'я'.repeat(agentMailLimits.bodyChars + 1),
      }).success,
    ).toBe(false)
  })
})

describe('the preview of a letter', () => {
  it('is one line', () => {
    expect(agentMailPreviewOf('# Итоги\n\nВсё   хорошо')).toBe('# Итоги Всё хорошо')
  })

  it('is cut at the limit with an ellipsis and stays a valid preview', () => {
    const preview = agentMailPreviewOf('слово '.repeat(200))
    expect(preview.length).toBeLessThanOrEqual(agentMailLimits.previewChars)
    expect(preview.endsWith('…')).toBe(true)
    expect(
      feedPayloadSchemas['feed.mail_sent'].safeParse({
        v: 1,
        reservedId,
        subject: 'Тема',
        preview,
      }).success,
    ).toBe(true)
  })

  it('never splits a surrogate pair', () => {
    const preview = agentMailPreviewOf('😀'.repeat(400))
    expect(preview.isWellFormed()).toBe(true)
  })
})

describe('the feed rows of the letters', () => {
  it('reads a sent letter and a letter left', () => {
    expect(
      readFeedRow('feed.mail_sent', { v: 1, reservedId, subject: 'Тема', preview: 'Текст' }),
    ).toEqual({ type: 'feed.mail_sent', reservedId, subject: 'Тема', preview: 'Текст' })
    expect(readFeedRow('feed.mail_left', { v: 1, reason: 'secret' })).toEqual({
      type: 'feed.mail_left',
      reason: 'secret',
    })
  })

  it('reads an unknown reason as failed', () => {
    expect(readFeedRow('feed.mail_left', { v: 1, reason: 'later' })).toEqual({
      type: 'feed.mail_left',
      reason: 'failed',
    })
  })

  it('never writes the words of a letter left', () => {
    expect(
      feedPayloadSchemas['feed.mail_left'].safeParse({ v: 1, reason: 'secret', subject: 'x' })
        .success,
    ).toBe(false)
  })
})

describe('the refusals of the letters', () => {
  it('has a Russian text for every code', () => {
    for (const code of agentMailRefusalCodes) expect(agentMailRefusalTexts[code]).toBeTruthy()
    expect(agentMailRefusalText('MAIL_OFF')).toContain('Встроенные MCP')
    expect(agentMailRefusalText('ELSE')).toBeNull()
  })
})

describe('the built-in server «Почта»', () => {
  it('needs no key and is on by default', () => {
    expect(builtinMcpServerInfo.mail).toMatchObject({ needsKey: false, defaultEnabled: true })
    expect(defaultEnabledBuiltinMcpServers).toEqual(['mail'])
  })

  it('a switch decides for its server, the default for the rest', () => {
    expect(builtinMcpEnabledOf([])).toEqual(['mail'])
    expect(builtinMcpEnabledOf([{ server: 'mail', enabled: false }])).toEqual([])
    expect(builtinMcpEnabledOf([{ server: 'vk', enabled: true }])).toEqual(['vk', 'mail'])
    expect(
      builtinMcpEnabledOf([
        { server: 'vk', enabled: false },
        { server: 'other', enabled: true },
      ]),
    ).toEqual(['mail'])
  })
})
