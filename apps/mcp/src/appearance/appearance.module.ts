import { Module } from '@nestjs/common'
import type { PrismaClient } from '@repo/db'
import { PRISMA } from '@repo/service-runtime'

import { McpAppearanceService } from './appearance-service.ts'
import { postgresAppearanceStore } from './appearance-store.ts'
import { MCP_APPEARANCE } from './appearance.tokens.ts'
import { McpAppearanceController } from './mcp-appearance.controller.ts'

/**
 * The look of the cabinet of the chat's author (docs/plan/109-appearance.md, §C.1): no profile and
 * no configuration — every composition has it; a turn is offered it while its chat has an author
 * who lets the agent change the look and the client watches.
 */
@Module({
  controllers: [McpAppearanceController],
  providers: [
    {
      provide: MCP_APPEARANCE,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) =>
        new McpAppearanceService({ store: postgresAppearanceStore(prisma) }),
    },
  ],
})
export class AppearanceModule {}
