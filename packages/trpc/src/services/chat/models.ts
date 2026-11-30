import { modelClassPriced } from '@repo/billing'
import type { PrismaClient } from '@repo/db'
import {
  chatModels,
  llmBackendIds,
  modelClassOfEffort,
  reasoningEfforts,
  type ChatModel,
  type ReasoningEffort,
} from '@repo/domain'

/** A model a client may pick and the levels of reasoning it runs at now. */
export interface ChatModelChoice {
  model: ChatModel
  efforts: ReasoningEffort[]
}

/**
 * The models of a chat that could run now (docs/plan/108-chat-models.md): for each model and
 * level, the question `task.create` and `task.setModel` ask before anything is written — an
 * enabled profile of the pair under an enabled provider, with a price in force. The menu shows
 * the others switched off, so a client never picks a pair the next pass would refuse. A model
 * with no level that could run is listed with none. Read only, in the order of `chatModels`.
 */
export async function readChatModelChoices(
  db: Pick<PrismaClient, 'llmModel' | 'llmModelPrice'>,
  now: Date,
): Promise<ChatModelChoice[]> {
  return Promise.all(
    chatModels.map(async (model) => {
      const efforts: ReasoningEffort[] = []
      for (const effort of reasoningEfforts)
        if (
          await modelClassPriced(db, {
            modelClass: modelClassOfEffort(effort),
            chatModel: model,
            backends: llmBackendIds,
            now,
          })
        )
          efforts.push(effort)
      return { model, efforts }
    }),
  )
}
