import { Logger } from '@nestjs/common'
import {
  isDomainError,
  mailOff,
  mailSendArgumentsSchema,
  type MailReservationPayload,
} from '@repo/domain'

import type { McpTurnAccess } from '../access/mcp-access.ts'

// The letters of the agent (docs/plan/107-agent-mail.md, Пч2, Пч3): `mail_send` reserves one; core
// sends it to the verified email of the chat's author after a completed pass. No argument names a
// recipient and no answer shows the address.

export interface McpMailStore {
  /** Whether the built-in server «Почта» is on in the workspace now, its default included. */
  enabled(workspaceId: string): Promise<boolean>
  reserve(input: {
    workspaceId: string
    taskId: string
    turnNo: number
    letter: MailReservationPayload
  }): Promise<{ reservationId: string }>
}

export type McpMailAnswer =
  | { ok: true; reservationId: string; status: 'queued'; live: string }
  | { ok: false; code: string; message: string }

/** What the agent reads when the tool itself failed: no detail of the failure leaves the role. */
export const MAIL_SEND_FAILED = Object.freeze({
  ok: false,
  code: 'MAIL_SEND_FAILED',
  message:
    'The letter could not be prepared now. Tell the client it was not sent; do not retry more than once.',
} as const)

export const MAIL_ARGUMENTS_INVALID = Object.freeze({
  ok: false,
  code: 'MAIL_ARGUMENTS_INVALID',
  message:
    'subject must be a non-empty line up to 200 characters without controls, body must be non-empty text up to 20 000 characters. Optional attachments must list 1–10 distinct files by file, previousFile, attachmentId or documentId. No paths or other keys.',
} as const)

const LIVE =
  'Nothing is sent yet: the letter leaves after the end of this answer, only if the turn completes. Tell the client «Отправлю письмо на вашу почту после ответа».'

export class McpMailService {
  readonly #store: McpMailStore
  readonly #logger = new Logger('McpMail')

  constructor(deps: { store: McpMailStore }) {
    this.#store = deps.store
  }

  async send(scope: McpTurnAccess, args: unknown): Promise<McpMailAnswer> {
    const input = mailSendArgumentsSchema.safeParse(args)
    if (!input.success) return MAIL_ARGUMENTS_INVALID
    try {
      // The switch may be turned off mid-turn: the scope was admitted before it (Пч1, ВК15).
      if (!(await this.#store.enabled(scope.workspaceId))) throw mailOff()
      const { reservationId } = await this.#store.reserve({
        workspaceId: scope.workspaceId,
        taskId: scope.taskId,
        turnNo: scope.turn,
        letter: input.data,
      })
      return { ok: true, reservationId, status: 'queued', live: LIVE }
    } catch (error) {
      if (isDomainError(error)) return { ok: false, code: error.code, message: error.message }
      // The name only: a message of the database may carry the values of the letter.
      this.#logger.error(`mail_send failed: ${error instanceof Error ? error.name : typeof error}`)
      return MAIL_SEND_FAILED
    }
  }
}
