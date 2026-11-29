import { Module } from '@nestjs/common'
import { recordWebPageRead, type PrismaClient } from '@repo/db'
import { PRISMA } from '@repo/service-runtime'

import { AccessModule } from '../access/access.module.ts'
import { MCP_WEB_SEARCH_KEY, type WebSearchKey } from '../access/web-search-key.ts'
import { mcpProfilesOf, type McpConfig } from '../config/config.ts'
import { MCP_CONFIG } from '../config/config.module.ts'
import { McpReaderController } from './mcp-reader.controller.ts'
import { pageFetcher } from './page-fetch.ts'
import { McpPageReader } from './read-page.ts'
import { postgresAddressOrigin } from './search-hint.ts'
import { MCP_PAGE_READER } from './reader.tokens.ts'

/**
 * The page reader of the agent (`read_page`, docs/plan/101-harness-reliability.md, К1, ОН18). No
 * profile: a product path of every composition. The role fetches a page itself, so it refuses
 * every address of a private network and of the platform the same way the relay of MCP servers
 * does (`SANDBOX_EGRESS_REFUSED_SUBNETS`, required in production; MCP_SKILL_RELAY_LOOPBACK lets a
 * stand outside production reach its loopback fakes). Every read leaves a row of `web_page_reads`
 * (docs/plan/102-harness-eval.md, И2), best effort. An address not found or not reached that came
 * neither from a search of the turn nor from the client gets the advice to search for it while the
 * turn has searches left (docs/plan/106-harness-followups.md, Н1).
 */
@Module({
  imports: [AccessModule],
  controllers: [McpReaderController],
  providers: [
    {
      provide: MCP_PAGE_READER,
      inject: [MCP_CONFIG, PRISMA, MCP_WEB_SEARCH_KEY],
      useFactory: (config: McpConfig, prisma: PrismaClient, key: WebSearchKey) =>
        new McpPageReader({
          record: (row) => recordWebPageRead(prisma, row),
          addressOrigin: postgresAddressOrigin({
            db: prisma,
            turnLimit: mcpProfilesOf(config).webSearch.limits.turn,
            searchAvailable: () => key.available(),
          }),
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
