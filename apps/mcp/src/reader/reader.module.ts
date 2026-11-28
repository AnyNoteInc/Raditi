import { Module } from '@nestjs/common'
import { recordWebPageRead, type PrismaClient } from '@repo/db'
import { PRISMA } from '@repo/service-runtime'

import type { McpConfig } from '../config/config.ts'
import { MCP_CONFIG } from '../config/config.module.ts'
import { McpReaderController } from './mcp-reader.controller.ts'
import { pageFetcher } from './page-fetch.ts'
import { McpPageReader } from './read-page.ts'
import { MCP_PAGE_READER } from './reader.tokens.ts'

/**
 * The page reader of the agent (`read_page`, docs/plan/101-harness-reliability.md, К1, ОН18). No
 * profile: a product path of every composition. The role fetches a page itself, so it refuses
 * every address of a private network and of the platform the same way the relay of MCP servers
 * does (`SANDBOX_EGRESS_REFUSED_SUBNETS`, required in production; MCP_SKILL_RELAY_LOOPBACK lets a
 * stand outside production reach its loopback fakes). Every read leaves a row of `web_page_reads`
 * (docs/plan/102-harness-eval.md, И2), best effort.
 */
@Module({
  controllers: [McpReaderController],
  providers: [
    {
      provide: MCP_PAGE_READER,
      inject: [MCP_CONFIG, PRISMA],
      useFactory: (config: McpConfig, prisma: PrismaClient) =>
        new McpPageReader({
          record: (row) => recordWebPageRead(prisma, row),
          fetch: pageFetcher({
            refusedSubnets: config.skillRelay?.refusedSubnets ?? [],
            allowLoopback:
              config.appEnv !== 'production' && config.skillRelay?.allowLoopback === true,
          }),
        }),
    },
  ],
})
export class ReaderModule {}
