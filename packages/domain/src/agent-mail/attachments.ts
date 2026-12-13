import { z } from 'zod'

import {
  attachmentExtension,
  attachmentFileName,
  attachmentLimits,
  attachmentTypeByName,
} from '../attachments/rules.ts'
import { isFeedText } from '../tasks/client-feed-text.ts'
import { outboxFileNameSchema } from '../tasks/chat-files.ts'
import { agentMailLimits } from './limits.ts'

/** Chat uploads plus the Markdown files and document exports the agent makes. */
export function mailAttachmentType(name: string) {
  if (attachmentExtension(name) === 'md')
    return { mime: 'text/markdown', signature: 'text' } as const
  return attachmentTypeByName(name)
}

/** Only canonical names, safe in the chat card and in MIME headers. Never strip a path. */
export const mailAttachmentNameSchema = z
  .string()
  .min(1)
  .max(attachmentLimits.nameBytes)
  .refine(
    (name) =>
      attachmentFileName(name) === name && isFeedText(name) && mailAttachmentType(name) !== null,
    'expected a safe document or image name with an allowed extension',
  )

/** SendSay reserves a leading underscore and treats equal names as the same attachment.
 * The chat and the transport must show the same final names. */
export function mailAttachmentNames(names: readonly string[]): string[] {
  const used = new Set<string>()
  return names.map((original) => {
    let name = original
    for (let i = 1; name.startsWith('_') || used.has(name.toLowerCase()); i++)
      name = attachmentFileName(`${i}-${original}`)!
    used.add(name.toLowerCase())
    return name
  })
}

const file = outboxFileNameSchema.pipe(mailAttachmentNameSchema)
const attachment = z.union([
  z.strictObject({ file: file.describe('Exact name of a new file in this turn’s outbox.') }),
  z.strictObject({
    previousFile: file.describe(
      'Exact, unique name of a file the agent delivered earlier in this chat.',
    ),
  }),
  z.strictObject({
    attachmentId: z.uuid().describe('Client upload ID from the inbox path of this turn.'),
  }),
  z.strictObject({
    documentId: z
      .uuid()
      .describe('ID of a document artifact linked to this chat, to export as Markdown.'),
  }),
])
export type MailAttachmentRequest = z.infer<typeof attachment>

export const mailAttachmentRequestsSchema = z
  .array(attachment)
  .min(1)
  .max(agentMailLimits.attachments)
  .refine(
    (items) =>
      new Set(items.map((item) => JSON.stringify(item).toLowerCase())).size === items.length,
    'duplicate attachment',
  )
