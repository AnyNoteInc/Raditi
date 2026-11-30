import { Module } from '@nestjs/common'
import { agentMailEnabled, reserveAgentMail, type PrismaClient } from '@repo/db'
import { PRISMA } from '@repo/service-runtime'

import { McpMailController } from './mcp-mail.controller.ts'
import { McpMailService, type McpMailStore } from './mail-service.ts'
import { MCP_MAIL } from './mail.tokens.ts'

/** The store of the letters: rows of the role's database only, never an address or a key. */
export function postgresMailStore(db: PrismaClient): McpMailStore {
  return {
    enabled: (workspaceId) => agentMailEnabled(db, workspaceId),
    reserve: (input) => reserveAgentMail(db, input),
  }
}

/**
 * The built-in server «Почта» (docs/plan/107-agent-mail.md, Пч1–Пч3): the family `mail`, offered to
 * a turn whose workspace has it on (on by default). It only reserves a letter in
 * `mail_reservations`; core sends it after a completed pass — this role never holds the key of the
 * mail provider nor imports `@repo/mail` (`mcp-minimal-packages`).
 */
@Module({
  controllers: [McpMailController],
  providers: [
    {
      provide: MCP_MAIL,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) =>
        new McpMailService({ store: postgresMailStore(prisma) }),
    },
  ],
})
export class MailModule {}
