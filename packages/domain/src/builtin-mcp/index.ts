import { z } from 'zod'

// The built-in MCP servers of Raditi (docs/plan/99-vk-community.md, ВК15): tool families of the
// server `raditi` that a workspace turns on in «Настройки → Встроенные MCP». One that is off is not
// in a turn at all — not in `tools/list`, not in `tools/call`. The list grows: a new server is a row
// here, a family of mcp and its card in the cabinet, never a comparison of names elsewhere.

export const builtinMcpServers = ['vk', 'mail'] as const
export type BuiltinMcpServer = (typeof builtinMcpServers)[number]
export const builtinMcpServerSchema = z.enum(builtinMcpServers)

export interface BuiltinMcpServerInfo {
  /** The name the client reads. */
  title: string
  /** One line of what the agent can do with it. */
  summary: string
  /** It is turned on only with a key the client gives (the key's own form opens). */
  needsKey: boolean
  /** On out of the box when `workspace_builtin_mcp` has no row for the workspace yet. */
  defaultEnabled: boolean
}

export const builtinMcpServerInfo: Readonly<Record<BuiltinMcpServer, BuiltinMcpServerInfo>> =
  Object.freeze({
    vk: Object.freeze({
      title: 'ВКонтакте',
      summary:
        'Агент готовит посты и ответы на комментарии в вашей группе, читает комментарии и считает статистику записей. Публикует только ваша кнопка.',
      needsKey: true,
      defaultEnabled: false,
    }),
    mail: Object.freeze({
      title: 'Почта',
      summary:
        'Агент формирует письмо и отправляет его на вашу подтверждённую почту по вашей просьбе в чате или в запланированной задаче.',
      needsKey: false,
      defaultEnabled: true,
    }),
  })

/** Built-in MCP servers that are on by default before a workspace explicitly switches them. */
export const defaultEnabledBuiltinMcpServers: readonly BuiltinMcpServer[] = Object.freeze(
  builtinMcpServers.filter((server) => builtinMcpServerInfo[server].defaultEnabled),
)

/**
 * The built-in servers a workspace has on, in the order of `builtinMcpServers`: a row of
 * `workspace_builtin_mcp` decides for its server; a server without a row is on when it is on by
 * default (`defaultEnabled`, docs/plan/107-agent-mail.md, Пч1). Unknown servers are ignored.
 */
export function builtinMcpEnabledOf(
  rows: readonly { server: string; enabled: boolean }[],
): BuiltinMcpServer[] {
  const decided = new Map(rows.map((row) => [row.server, row.enabled]))
  return builtinMcpServers.filter(
    (server) => decided.get(server) ?? builtinMcpServerInfo[server].defaultEnabled,
  )
}
