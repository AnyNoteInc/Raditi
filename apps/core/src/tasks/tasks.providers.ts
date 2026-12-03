import { Counter, type Registry } from '@prometheus-io/client'
import { Logger, type Provider } from '@nestjs/common'
import type { AgentDriverRegistry } from '@repo/agent-drivers'
import { createBrowserWorkerClient } from '@repo/browser-link'
import type { PrismaClient } from '@repo/db'
import type {
  JobQueue,
  ObjectStorage,
  SiteLeaseStore,
  TurnCredentialSource,
  TurnExecutor,
} from '@repo/domain'
import { llmBackends } from '@repo/llm-backends'
import { PRISMA } from '@repo/service-runtime'

import { ArtifactChecks } from '../artifacts/artifact-checks.ts'
import { ArtifactOutbox } from '../artifacts/artifact-outbox.ts'
import { BrowserSessions } from '../browser/browser-sessions.ts'
import type { CoreConfig } from '../config/config.ts'
import { BACKGROUND_JOBS, CORE_CONFIG } from '../config/config.tokens.ts'
import { AGENT_DRIVERS } from '../drivers/drivers.tokens.ts'
import { OBJECT_STORAGE } from '../infra/infra.tokens.ts'
import { SITE_LEASES } from '../leases/leases.tokens.ts'
import { POOL_PROBE, TURN_CREDENTIALS } from '../llm/llm.tokens.ts'
import type { PoolProbeClient } from '../llm/pool-probe-client.ts'
import { JOB_QUEUE } from '../queue/queue.tokens.ts'
import { TaskEventTurnJournal } from '../turns/turn-journal.ts'
import { turnRuntimeOf } from '../turns/turn-runtime.ts'
import { TurnSupervisor } from '../turns/turn-supervisor.ts'
import { TURN_EXECUTOR } from '../turns/turns.tokens.ts'
import { ChatFiles } from './chat-files.ts'
import { AppearanceChanges } from './appearance-changes.ts'
import { MemoryChanges } from './memory-changes.ts'
import { RepoChanges, RepoTurnPreparer } from './repo-turns.ts'
import { VkChanges } from './vk-turns.ts'
import { AgentMailChanges } from './agent-mail-changes.ts'
import type { GitJobs } from '../git/git-jobs.ts'
import { GIT_JOBS } from '../git/git.tokens.ts'
import type { GitWorkspaceService } from '../git-workspace/git-workspace.service.ts'
import { GIT_WORKSPACE } from '../git-workspace/git-workspace.tokens.ts'
import { PageChanges } from './page-changes.ts'
import { PageMetrics } from '../pages/page-metrics.ts'
import { ProjectTrash } from '../projects/project-trash.ts'
import { PagePublications } from './page-publications.ts'
import { LivePasses } from './live-passes.ts'
import { PassRunner } from './pass-runner.ts'
import { PASS_METRICS, passMetrics, type PassMetrics } from './pass-metrics.ts'
import { PassSettlement } from './pass-settlement.ts'
import { QueueDrain } from './queue-drain.ts'
import { ArtifactNotify } from './artifact-notify.ts'
import { ChatDiagram } from './chat-diagram.ts'
import type { DiagramDraw } from './diagram-draw.ts'
import { DiagramRenders } from './diagram-renders.ts'
import { ChatNotify } from './chat-notify.ts'
import { NotificationDelivery, notificationDeliveryOf } from './notification-delivery.ts'
import { ScheduleChanges } from './schedule-changes.ts'
import { ScheduleNotify } from '../schedules/schedule-notify.ts'
import { TaskSweep, TaskSweepRuntime } from './task-sweep.ts'
import { TurnCapacity } from './turn-capacity.ts'
import { TurnsProcessor } from './turns.processor.ts'
import { DiagramDrawProcessor } from './diagram-draw.processor.ts'
import { TurnFacts } from './turn-facts.ts'
import { createClaimsAudit, type ClaimsAudit } from '../claims-audit/claims-audit.ts'
import { CLAIMS_AUDIT } from '../claims-audit/claims-audit.tokens.ts'
import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'

/** The letters of the built-in MCP «Почта» (plan 107): links under the cabinet's APP_URL. */
function agentMailChangesOf(prisma: PrismaClient, config: CoreConfig): AgentMailChanges {
  return new AgentMailChanges({
    db: prisma,
    appUrl: config.billing.appUrl,
    logger: new Logger('AgentMailChanges'),
  })
}

/** The facts of a turn below its answer (plan 101, С2): the cabinet's host and its pages are ours. */
function turnFactsOf(prisma: PrismaClient, config: CoreConfig): TurnFacts {
  let ownHosts: string[] = []
  try {
    ownHosts = [new URL(config.billing.appUrl).hostname.toLowerCase().replace(/^www\./, '')]
  } catch {
    // No cabinet address: every link is compared.
  }
  return new TurnFacts({ db: prisma, ownHosts, logger: new Logger('TurnFacts') })
}

/**
 * The browser worker drawing the diagrams of chat answers, documents and pages (plan 91, Д5;
 * plan 113, СД3); null — it is not configured.
 */
function diagramDrawOf(config: CoreConfig): DiagramDraw | null {
  if (!config.browser) return null
  const client = createBrowserWorkerClient({
    baseUrl: config.browser.url,
    token: config.browser.token,
  })
  // A publication passes its deadline (docs/plan/113-document-diagrams.md, СД8).
  return (request, options) => client.diagram(request, options)
}

/**
 * The passes of chats, the worker of `agent-turns` and the sweep of chats, over the turn engine
 * (TurnsModule).
 */
export const taskProviders: Provider[] = [
  LivePasses,
  {
    // The pictures of diagrams (docs/plan/113-document-diagrams.md, СД3–СД5, СД8): one for the
    // process — the jobs of the queue and the pages the agent publishes share its places.
    provide: DiagramRenders,
    useFactory: (prisma: PrismaClient, config: CoreConfig) =>
      new DiagramRenders({
        db: prisma,
        draw: diagramDrawOf(config),
        logger: new Logger('DiagramRenders'),
      }),
    inject: [PRISMA, CORE_CONFIG],
  },
  {
    // The audit of the claims of a completed turn, paid by the platform (plan 101, К3, ОН20); a
    // provider of its own so that core's shutdown drains the audits under way (onModuleDestroy).
    provide: CLAIMS_AUDIT,
    useFactory: (prisma: PrismaClient, config: CoreConfig, registry: Registry) =>
      createClaimsAudit({
        db: prisma,
        enabled: config.claimsAudit,
        gatewayOrigin: config.llmControlUrl,
        backends: llmBackends,
        logger: new Logger('ClaimsAudit'),
        registry,
      }),
    inject: [PRISMA, CORE_CONFIG, METRICS_REGISTRY],
  },
  {
    provide: PassSettlement,
    useFactory: (prisma: PrismaClient, browser: BrowserSessions | null, registry: Registry) => {
      // A pass a window of its workspace stopped (plan 71, §4.4); no id in a label.
      const refusals = new Counter({
        name: 'raditi_workspace_window_refusals_total',
        help: 'Passes and calls refused by a usage window of their workspace',
        labelNames: ['tier', 'window', 'point'],
        registers: [registry],
      })
      return new PassSettlement({
        db: prisma,
        browser,
        onUsageLimit: ({ window, tier }) => refusals.inc({ tier, window, point: 'pass' }),
      })
    },
    inject: [PRISMA, BrowserSessions, METRICS_REGISTRY],
  },
  {
    // The histograms of the passes (docs/plan/112-tech-dashboards.md, §3.6): no id in a label.
    provide: PASS_METRICS,
    useFactory: (registry: Registry): PassMetrics => passMetrics(registry),
    inject: [METRICS_REGISTRY],
  },
  {
    provide: PassRunner,
    useFactory: (
      prisma: PrismaClient,
      supervisor: TurnSupervisor | null,
      drivers: AgentDriverRegistry,
      leases: SiteLeaseStore,
      config: CoreConfig,
      settlement: PassSettlement,
      live: LivePasses,
      queue: JobQueue,
      browser: BrowserSessions | null,
      storage: ObjectStorage,
      registry: Registry,
      executor: TurnExecutor | null,
      gitJobs: GitJobs | null,
      workspace: GitWorkspaceService | null,
      poolProbe: PoolProbeClient | null,
      claimsAudit: ClaimsAudit,
      metrics: PassMetrics,
      diagrams: DiagramRenders,
    ) => {
      // What the pool told a pass (plan 71, §4.4): the limits of the agent out.
      const limitsOut = new Counter({
        name: 'raditi_pass_limits_out_total',
        help: 'Passes the pool ended because its limits are out',
        registers: [registry],
      })
      return new PassRunner({
        pool: { limitsOut: () => limitsOut.inc() },
        metrics,
        db: prisma,
        supervisor,
        browser,
        drivers,
        backends: llmBackends,
        ...(poolProbe ? { poolProbe } : {}),
        leases,
        runtime: turnRuntimeOf(config),
        settlement,
        live,
        queue,
        chatFiles: new ChatFiles({
          db: prisma,
          storage,
          logger: new Logger('ChatFiles'),
          pages: new PagePublications({ db: prisma, logger: new Logger('Pages'), diagrams }),
        }),
        // The files and imports a turn put from its outbox into artifacts (88-artifacts, §7.5).
        artifactOutbox: new ArtifactOutbox({
          db: prisma,
          storage,
          logger: new Logger('ArtifactOutbox'),
        }),
        // The agent's writes in artifacts (docs/plan/88-artifacts.md, Ар16, Ар19), the versions of
        // the turn and the publications of documents after them (Ар3).
        artifacts: new ArtifactChecks({
          db: prisma,
          logger: new Logger('ArtifactChecks'),
          pages: new PagePublications({ db: prisma, logger: new Logger('Pages'), diagrams }),
        }),
        // What the platform found unchecked in a completed turn (docs/plan/101, С2, ОН13).
        turnFacts: turnFactsOf(prisma, config),
        // The audit of the claims of a completed turn, paid by the platform (plan 101, К3, ОН20);
        // not on the sweep's recovery path.
        claimsAudit,
        // What a turn asked of its pages besides versions (docs/plan/73-pages-sites.md, Дер23).
        pageChanges: new PageChanges({
          db: prisma,
          logger: new Logger('PageChanges'),
          diagrams,
        }),
        // What a turn asked of the memory of its chat (docs/plan/84-projects.md, ПР18).
        memoryChanges: new MemoryChanges({ db: prisma, logger: new Logger('MemoryChanges') }),
        // What a turn asked of the look of its author's cabinet (docs/plan/109-appearance.md, §C.3).
        appearanceChanges: new AppearanceChanges({
          db: prisma,
          logger: new Logger('AppearanceChanges'),
        }),
        // The repository of the chat's project (docs/plan/84-projects.md, ПР12, ПР26).
        ...(gitJobs && workspace
          ? {
              repositories: new RepoTurnPreparer({ db: prisma, git: gitJobs, workspace }),
              repoChanges: new RepoChanges({
                db: prisma,
                storage,
                logger: new Logger('RepoChanges'),
              }),
            }
          : {}),
        // What a turn asked of the scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп33).
        scheduleChanges: new ScheduleChanges({ db: prisma, logger: new Logger('ScheduleChanges') }),
        // The posts and replies a turn proposed for VK (docs/plan/99-vk-community.md, §3.3).
        vkChanges: new VkChanges({ db: prisma, logger: new Logger('VkChanges') }),
        // The letters a turn reserved by `mail_send` (docs/plan/107-agent-mail.md, Пч3).
        agentMailChanges: agentMailChangesOf(prisma, config),
        // Docs/plan/70-turn-without-time-limit.md, ВР13 and ВР17.
        workspaceTurnLimit: config.workspaceTurnLimit,
        capacity: new TurnCapacity(executor),
      })
    },
    inject: [
      PRISMA,
      TurnSupervisor,
      AGENT_DRIVERS,
      SITE_LEASES,
      CORE_CONFIG,
      PassSettlement,
      LivePasses,
      JOB_QUEUE,
      BrowserSessions,
      OBJECT_STORAGE,
      METRICS_REGISTRY,
      { token: TURN_EXECUTOR, optional: true },
      { token: GIT_JOBS, optional: true },
      { token: GIT_WORKSPACE, optional: true },
      { token: POOL_PROBE, optional: true },
      CLAIMS_AUDIT,
      PASS_METRICS,
      DiagramRenders,
    ],
  },
  {
    // The channels of a notice: Web Push, letters, the bot (docs/plan/82-scheduled-tasks.md, Зп41).
    provide: NotificationDelivery,
    useFactory: (prisma: PrismaClient, config: CoreConfig, registry: Registry) =>
      notificationDeliveryOf(prisma, config, registry),
    inject: [PRISMA, CORE_CONFIG, METRICS_REGISTRY],
  },
  {
    // A chat that waits for its client who is not looking (docs/plan/75-chat-input-output.md, ВВ6),
    // and a pass of a scheduled run without its client (docs/plan/82, Зп38, Зп39).
    provide: ChatNotify,
    useFactory: (prisma: PrismaClient, delivery: NotificationDelivery) =>
      new ChatNotify({
        db: prisma,
        delivery,
        schedules: new ScheduleNotify({ db: prisma, delivery }),
      }),
    inject: [PRISMA, NotificationDelivery],
  },
  {
    // A notice of an artifact (docs/plan/88-artifacts.md, Ар54).
    provide: ArtifactNotify,
    useFactory: (prisma: PrismaClient, delivery: NotificationDelivery) =>
      new ArtifactNotify({ db: prisma, delivery }),
    inject: [PRISMA, NotificationDelivery],
  },
  {
    // A diagram of an answer in the chat by the old job (docs/plan/91-chat-diagrams.md, Д5), one
    // release more (docs/plan/113-document-diagrams.md, СД3).
    provide: ChatDiagram,
    useFactory: (prisma: PrismaClient, renders: DiagramRenders) =>
      new ChatDiagram({ db: prisma, renders }),
    inject: [PRISMA, DiagramRenders],
  },
  {
    // The queue of a chat after its pass ended (docs/plan/75-chat-input-output.md, ВВ2).
    provide: QueueDrain,
    useFactory: (prisma: PrismaClient) => new QueueDrain({ db: prisma }),
    inject: [PRISMA],
  },
  TurnsProcessor,
  // The texts of diagrams to draw, apart from the passes (docs/plan/113-document-diagrams.md, СД3).
  DiagramDrawProcessor,
  {
    provide: TaskSweep,
    useFactory: (
      prisma: PrismaClient,
      settlement: PassSettlement,
      live: LivePasses,
      journal: TaskEventTurnJournal,
      drivers: AgentDriverRegistry,
      queue: JobQueue,
      browser: BrowserSessions | null,
      inbox: ObjectStorage,
      registry: Registry,
      workspace: GitWorkspaceService | null,
      credentials: TurnCredentialSource,
      config: CoreConfig,
      diagrams: DiagramRenders,
    ) => {
      const pageMetrics = new PageMetrics(prisma)
      pageMetrics.register(registry)
      return new TaskSweep({
        db: prisma,
        settlement,
        live,
        journal,
        drivers,
        queue,
        browser,
        inbox,
        pages: new PagePublications({ db: prisma, logger: new Logger('Pages'), diagrams }),
        pageMetrics,
        projects: new ProjectTrash({ db: prisma, storage: inbox }),
        memory: new MemoryChanges({ db: prisma, logger: new Logger('MemoryChanges') }),
        appearance: new AppearanceChanges({ db: prisma, logger: new Logger('AppearanceChanges') }),
        schedules: new ScheduleChanges({ db: prisma, logger: new Logger('ScheduleChanges') }),
        // The changes of a turn whose end recovery reached (docs/plan/84-projects.md, §10).
        pageChanges: new PageChanges({
          db: prisma,
          logger: new Logger('PageChanges'),
          diagrams,
        }),
        // The writes in artifacts of turns the sweep ends, and their collector (Ар16, Ар50) with
        // the objects of the files and exports it removes.
        artifacts: new ArtifactChecks({
          db: prisma,
          storage: inbox,
          logger: new Logger('ArtifactChecks'),
          pages: new PagePublications({ db: prisma, logger: new Logger('Pages'), diagrams }),
        }),
        values: credentials,
        turnFacts: turnFactsOf(prisma, config),
        // The cards of what a recovered turn proposed for VK (docs/plan/99-vk-community.md).
        vk: new VkChanges({ db: prisma, logger: new Logger('VkChanges') }),
        // The letters of a turn the sweep ends (docs/plan/107-agent-mail.md, Пч8).
        mail: agentMailChangesOf(prisma, config),
        // The card of a commit recovery published (docs/plan/84-projects.md, ПР12).
        repositories: workspace
          ? {
              workspace,
              // The object storage of the platform: the diff goes to raditi-artifacts.
              changes: new RepoChanges({
                db: prisma,
                storage: inbox,
                logger: new Logger('RepoChanges'),
              }),
            }
          : null,
      })
    },
    inject: [
      PRISMA,
      PassSettlement,
      LivePasses,
      TaskEventTurnJournal,
      AGENT_DRIVERS,
      JOB_QUEUE,
      BrowserSessions,
      OBJECT_STORAGE,
      METRICS_REGISTRY,
      { token: GIT_WORKSPACE, optional: true },
      TURN_CREDENTIALS,
      CORE_CONFIG,
      DiagramRenders,
    ],
  },
  {
    provide: TaskSweepRuntime,
    useFactory: (sweep: TaskSweep, background: boolean) => new TaskSweepRuntime(sweep, background),
    inject: [TaskSweep, BACKGROUND_JOBS],
  },
]
