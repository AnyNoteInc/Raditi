import { z } from 'zod'

import type { ModelClass } from './model-class.ts'

/**
 * The models a client picks for a chat (docs/plan/108-chat-models.md): ids of the provider's API,
 * the same on the plan and on the pay-per-token API. The level of reasoning stays the chat's class
 * (`modelClassOfEffort`): a profile is the pair of a model and a class.
 */
export const chatModels = ['glm-5.3', 'glm-5.3-flashx', 'glm-5.3-flash', 'glm-4.7-flash'] as const
export const chatModelSchema = z.enum(chatModels)
export type ChatModel = z.infer<typeof chatModelSchema>

/** The model of a chat that never picked one: every chat before plan 108. */
export const defaultChatModel: ChatModel = 'glm-5.3'

/** The model of a chat as the database keeps it: NULL is the default model. */
export const chatModelOf = (stored: string | null | undefined): ChatModel => {
  const parsed = chatModelSchema.safeParse(stored ?? defaultChatModel)
  return parsed.success ? parsed.data : defaultChatModel
}

/** The slug of the profile of a model at a class: `glm-5.3-flash-standard`. */
export const chatProfileSlug = (model: ChatModel, modelClass: ModelClass): string =>
  `${model}-${modelClass}`

/** How a model is named to the client and in the catalogue. */
export const chatModelNames = Object.freeze({
  'glm-5.3': 'GLM-5.3',
  'glm-5.3-flashx': 'GLM-5.3-FlashX',
  'glm-5.3-flash': 'GLM-5.3-Flash',
  'glm-4.7-flash': 'GLM-4.7-Flash',
} satisfies Record<ChatModel, string>)

/**
 * The free model (docs/plan/111-free-model.md, БМ1): Z.ai does not charge for it, and a chat on it
 * is not billable — no reserve, no charge — for every client. Without credits it is the only model
 * a new chat is taken on (БМ2).
 */
export const freeChatModel: ChatModel = 'glm-4.7-flash'

export const isFreeChatModel = (model: ChatModel): boolean => model === freeChatModel

/**
 * Requests to the agent — first words, answers, «Продолжить», commands, queued words — the free
 * chats of a workspace may write within a Moscow day (БМ5): the sandbox and the browser cost the
 * platform money in a free chat too.
 */
export const freeModelRequestsPerDay = 20

/**
 * Web searches one turn of a free chat may make (БМ9), under the turn limit of the service when
 * that is lower: with БМ5 a workspace's free chats search at most 60 times a Moscow day, and the
 * service's month ceiling, shared with paid chats, is not spent by a few free workspaces.
 */
export const freeChatSearchesPerTurn = 3
