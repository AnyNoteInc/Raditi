import { Module } from '@nestjs/common'
import { openBrowserSessionOfTask, type PrismaClient } from '@repo/db'
import { PRISMA } from '@repo/service-runtime'

import {
  MCP_BROWSER_TASKS,
  McpToolsController,
  type McpBrowserTasks,
} from './mcp-tools.controller.ts'

/**
 * The browser of a chat as PostgreSQL tells it: the session starts with the agent's first
 * `web_*` call (docs/plan/61-chats-first.md, К11).
 */
export function mcpBrowserTasksOf(deps: {
  db: Pick<PrismaClient, 'browserSession'>
}): McpBrowserTasks {
  return {
    controller: async (taskId) =>
      (await openBrowserSessionOfTask(deps.db, taskId))?.controller ?? null,
  }
}

/** site_info, the one tool of every composition: what the chat has and who drives its browser. */
@Module({
  controllers: [McpToolsController],
  providers: [
    {
      provide: MCP_BROWSER_TASKS,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) => mcpBrowserTasksOf({ db: prisma }),
    },
  ],
})
export class SiteInfoModule {}
