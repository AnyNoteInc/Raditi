import { browserToolNames, pagesToolNames, scheduleToolNames } from '@repo/domain'
import { artifactSynonymToolNames, artifactToolNames } from '@repo/domain/artifacts'

// The label `tool` of `raditi_tool_calls_total` (docs/plan/112-tech-dashboards.md, §3.6): a closed
// list — the tools of the platform's MCP gateway (apps/mcp, `@Tool`) and the built-in tools of the
// agent that other common code already names (memory/evidence.ts). Any other name — a tool of a
// skill, of a client's MCP server, a new tool of a CLI — is `other`: a name the model made up must
// never become a series of its own.

const platformTools = [
  ...artifactToolNames,
  ...artifactSynonymToolNames,
  ...browserToolNames,
  ...pagesToolNames,
  ...scheduleToolNames,
  'search_web',
  'read_page',
  'site_info',
  'mail_send',
  'memory_list',
  'memory_save',
  'memory_update',
  'memory_forget',
  'appearance_get',
  'appearance_check',
  'appearance_set',
  'appearance_reset',
  'repo_status',
  'repo_runs',
  'repo_job_log',
  'repo_request_merge',
  'vk_communities',
  'vk_posts',
  'vk_comments',
  'vk_stats',
  'vk_post_propose',
  'vk_reply_propose',
] as const

/** The built-in tools of the agent's CLI, as the common events name them. */
const agentTools = [
  'bash',
  'shell',
  'read',
  'write',
  'edit',
  'patch',
  'multiedit',
  'glob',
  'grep',
  'list',
  'ls',
  'todoread',
  'todowrite',
  'webfetch',
  'websearch',
  'task',
  'skill',
  'invalid',
] as const

export const metricToolNames: ReadonlySet<string> = new Set<string>([
  ...platformTools,
  ...agentTools,
])

/** The value of the label `tool`: the name when the list knows it, else `other`. */
export const toolLabelOf = (tool: string): string => (metricToolNames.has(tool) ? tool : 'other')
