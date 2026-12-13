import { Inject } from '@nestjs/common'
import { Ctx, Payload } from '@nestjs/microservices'
import { mailSendArgumentsSchema } from '@repo/domain'
import { McpController, Tool, ToolScopes, type McpContext } from '@rekog/mcp-nest'

import { mcpAnswerResult, runMcpTool } from '../access/mcp-tool-helpers.ts'
import type { McpMailService } from './mail-service.ts'
import { MCP_MAIL } from './mail.tokens.ts'

/**
 * The built-in server «Почта» (docs/plan/107-agent-mail.md, Пч1, Пч2): the family `mail`, only for
 * a turn whose workspace has it on (`@ToolScopes`, mcpToolFamiliesOf). The model sees the tool as
 * `raditi_mail_send`; the description is the model's, in English.
 */
@McpController()
export class McpMailController {
  constructor(@Inject(MCP_MAIL) private readonly mail: McpMailService) {}

  @ToolScopes(['mail'])
  @Tool({
    name: 'mail_send',
    description: [
      "Send a letter to the client's own verified email: the address is never shown to you and cannot be chosen.",
      'Use it only when the client asked to send them something by email, or when the instructions of a scheduled task say so.',
      'The letter leaves after the end of this answer, and only if the turn completes — after the call tell the client «Отправлю письмо на вашу почту после ответа», never that it is sent.',
      'Never put secrets, passwords, keys or tokens in it.',
      'subject — one line; body — plain text or simple Markdown (headings, lists, bold, https links), no HTML. Write in Russian, addressing the client as «вы».',
      'Optional attachments, only as requested: {attachmentId} for client uploads in this inbox, {file} for a new outbox file, {previousFile} for a unique earlier chat file name, or {documentId} for a linked document as .md.',
      'Up to 10 files and 3 MiB total. If any file cannot be attached, the whole letter is refused. Do not include secrets in files or names.',
      'At most 3 letters a turn.',
      'A refusal comes back as ok: false with a code: explain it to the client in your own words (MAIL_EMAIL_UNVERIFIED — ask them to confirm their email in the account settings; MAIL_OFF — sending letters is turned off in «Настройки → Встроенные MCP»).',
    ].join(' '),
    parameters: mailSendArgumentsSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  })
  async send(@Payload() args: unknown, @Ctx() context: McpContext) {
    return runMcpTool(context, mcpAnswerResult, (scope) => this.mail.send(scope, args))
  }
}
