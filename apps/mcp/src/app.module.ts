import { Module, type DynamicModule } from '@nestjs/common'
import { DatabaseModule } from '@repo/service-runtime'

import { mcpProfilesOf, type McpConfig } from './config/config.ts'
import { McpConfigModule } from './config/config.module.ts'
import { McpHealthModule } from './health/health.module.ts'
import { InfraModule } from './infra/infra.module.ts'
import { AppearanceModule } from './appearance/appearance.module.ts'
import { ArtifactsModule } from './artifacts/artifacts.module.ts'
import { MailModule } from './mail/mail.module.ts'
import { MemoryModule } from './memory/memory.module.ts'
import { assertMcpNestToolAuthorization } from './server/mcp-runtime.ts'
import { PagesModule } from './pages/pages.module.ts'
import { ReaderModule } from './reader/reader.module.ts'
import { RepoModule } from './repo/repo.module.ts'
import { ScheduleModule } from './schedule/schedule.module.ts'
import { SearchModule } from './search/search.module.ts'
import { ServerModule } from './server/server.module.ts'
import { SiteInfoModule } from './site-info/site-info.module.ts'
import { SkillRelayModule } from './skill-relay/skill-relay.module.ts'
import { VkModule } from './vk/vk.module.ts'
import { WebModule } from './web/web.module.ts'

/**
 * The mcp role on its own port: the only orchestrator port sandboxes reach (through
 * sandbox-gw), so nothing of core — /metrics, queues, workers — is mounted here.
 * In production it has its own Vault AppRole; PostgreSQL uses the shared user raditi.
 *
 * Every composition serves site_info. The cloud browser of a chat (web_*, WebModule,
 * docs/plan/57-browser-tasks.md, Б20) is there wherever the browser worker is configured
 * (BROWSER_WORKER_URL). The web search (search_web, SearchModule) is offered while its access is
 * in Vault (`subs/search/yandex`). The page reader (read_page, ReaderModule, docs/plan/101-harness-
 * reliability.md, К1) — always. The pages of the workspace (page_*, PagesModule,
 * docs/plan/69-pages.md) — where PAGES_BASE_DOMAIN is set; its artifacts (artifact_*, ArtifactsModule,
 * docs/plan/88-artifacts.md, with the synonyms doc_* of plan 69) and
 * the scheduled tasks of the chat's author (schedule_*, ScheduleModule,
 * docs/plan/82-scheduled-tasks.md) — always. The memory of a chat (memory_*, MemoryModule,
 * docs/plan/84-projects.md, ПР18) — always, offered to a turn whose chat has its memory on. The look
 * of the cabinet of the chat's author (appearance_*, AppearanceModule, docs/plan/109-appearance.md) —
 * always, offered to a turn whose author lets the agent change it and whose client watches. The
 * repository of a chat's project (repo_*, RepoModule, §4.4) — always, offered to a turn whose plan
 * names one. The built-in server «ВКонтакте» (vk_*, VkModule, docs/plan/99-vk-community.md) — always,
 * offered to a turn whose workspace has it on; so is the built-in server «Почта» (mail_send,
 * MailModule, docs/plan/107-agent-mail.md), on by default. The modules come in this order —
 * site_info, web, search, reader, artifacts, pages, memory, appearance, repo, schedule, vk, mail —
 * and so do their tools.
 */
@Module({})
export class AppModule {
  static forRoot(config: McpConfig): DynamicModule {
    const { worker } = mcpProfilesOf(config)
    // Before Nest exists, so this refusal is main.ts's line alone; ServerModule makes the
    // runtime itself.
    assertMcpNestToolAuthorization()
    return {
      module: AppModule,
      imports: [
        McpConfigModule.forRoot(config),
        DatabaseModule.forRoot(config.db),
        InfraModule,
        McpHealthModule,
        ServerModule,
        SkillRelayModule,
        SiteInfoModule,
        ...(worker ? [WebModule] : []),
        SearchModule,
        ReaderModule,
        ArtifactsModule,
        ...(config.pages ? [PagesModule] : []),
        MemoryModule,
        AppearanceModule,
        RepoModule,
        ScheduleModule,
        VkModule,
        MailModule,
      ],
    }
  }
}
