import { z } from 'zod'

import { feedText, hasVisibleText, isFeedText } from '../tasks/client-feed-text.ts'
import { agentMailSubjectSchema } from './arguments.ts'
import { mailAttachmentNameSchema } from './attachments.ts'
import { agentMailLimits } from './limits.ts'

// Feed rows of the built-in MCP «Почта» (docs/plan/107-agent-mail.md, Пч4, Пч5):
// - `feed.mail_sent`: confirms an email was queued for delivery to the chat author's verified email
//   (no email address stored in the feed row).
// - `feed.mail_left`: tells why a reserved email was not sent (never carries subject or body, since
//   the refusal reason may be a secret).

export const mailLeftReasons = [
  'secret',
  'unverified',
  'limit',
  'off',
  'attachment',
  'attachment_size',
  'failed',
] as const
export type MailLeftReason = (typeof mailLeftReasons)[number]

const previewSchema = z
  .string()
  .min(1)
  .max(agentMailLimits.previewChars)
  .refine(isFeedText, 'expected text passed through feedText()')
  .refine(hasVisibleText, 'preview has no visible characters')

/** `feed.mail_sent` v1 — an email the agent composed and core queued to the author's address. */
export const feedMailSentPayloadSchema = z.strictObject({
  v: z.literal(1),
  reservedId: z.uuid(),
  subject: agentMailSubjectSchema.refine(
    (value) => feedText(value) === value,
    'expected subject passed through feedText()',
  ),
  preview: previewSchema,
  attachmentNames: z
    .array(mailAttachmentNameSchema)
    .min(1)
    .max(agentMailLimits.attachments)
    .optional(),
})
export type FeedMailSentPayload = z.infer<typeof feedMailSentPayloadSchema>

/** `feed.mail_left` v1 — an email the agent reserved was not sent; never repeats its words. */
export const feedMailLeftPayloadSchema = z.strictObject({
  v: z.literal(1),
  reason: z.enum(mailLeftReasons),
})
export type FeedMailLeftPayload = z.infer<typeof feedMailLeftPayloadSchema>
