import { z } from 'zod'

import { feedText, hasVisibleText } from '../tasks/client-feed-text.ts'
import { mailAttachmentRequestsSchema } from './attachments.ts'
import { agentMailLimits } from './limits.ts'

// Arguments of `mail_send` (docs/plan/107-agent-mail.md, Пч2): the agent never names a recipient —
// the letter always goes to the verified email of the chat's author. No raw HTML, no headers.

/** One line without control, format or Unicode line-separator characters (prevents header injection). */
const FORBIDDEN_IN_SUBJECT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
/** Body may carry line breaks and tabs, never other control characters. */
const FORBIDDEN_IN_BODY = /[^\P{Cc}\n\t]/u

export const agentMailSubjectSchema = z
  .string()
  .trim()
  .min(1)
  .max(agentMailLimits.subjectChars)
  .refine((text) => text.isWellFormed(), 'ill-formed text is not allowed')
  .refine((text) => !FORBIDDEN_IN_SUBJECT.test(text), 'must be one line without control characters')
  .refine(hasVisibleText, 'subject has no visible characters')

export const agentMailBodySchema = z
  .string()
  .trim()
  .min(1)
  .max(agentMailLimits.bodyChars)
  .refine((text) => text.isWellFormed(), 'ill-formed text is not allowed')
  .refine((text) => !FORBIDDEN_IN_BODY.test(text), 'control characters are not allowed')
  .refine(hasVisibleText, 'body has no visible characters')

/** `mail_send` tool arguments: strict — `to`, `cc`, `bcc`, `html` and any other key are refused. */
export const mailSendArgumentsSchema = z.strictObject({
  subject: agentMailSubjectSchema.describe(
    'Clear one-line email subject in Russian (up to 200 characters).',
  ),
  body: agentMailBodySchema.describe(
    'Email body in plain text or simple Markdown (headings, lists, bold, https links; up to 20 000 characters). No raw HTML and no secrets.',
  ),
  attachments: mailAttachmentRequestsSchema
    .optional()
    .describe(
      'Only files the client requested by email. Up to 10 files, 3 MiB total. No paths, URLs, keys or inline data.',
    ),
})
export type MailSendArguments = z.infer<typeof mailSendArgumentsSchema>

/** Stored payload of `mail_reservations.payload`. */
export const mailReservationPayloadSchema = mailSendArgumentsSchema
export type MailReservationPayload = z.infer<typeof mailReservationPayloadSchema>

/** Short safe preview of an email body for `feed.mail_sent`: one block, whole Unicode characters. */
export function agentMailPreviewOf(body: string): string {
  const flat = feedText(body.slice(0, agentMailLimits.previewChars * 4))
    .replace(/\s+/gu, ' ')
    .trim()
  const max = agentMailLimits.previewChars
  if (flat.length <= max) return flat
  let kept = ''
  for (const char of flat) {
    if (kept.length + char.length > max - 1) break
    kept += char
  }
  return `${kept.trimEnd()}…`
}
