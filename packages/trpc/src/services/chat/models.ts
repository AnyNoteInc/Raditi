import { modelClassPriced, newTaskCheck } from '@repo/billing'
import { findPersonalWorkspace, type Prisma } from '@repo/db'
import {
  chatModels,
  isFreeChatModel,
  llmBackendIds,
  modelClassOfEffort,
  reasoningEfforts,
  refusedForCredits,
  type AppEnv,
  type ChatModel,
  type ReasoningEffort,
} from '@repo/domain'

/** A model a client may pick and the levels of reasoning it runs at now. */
export interface ChatModelChoice {
  model: ChatModel
  efforts: ReasoningEffort[]
  /** The free model (docs/plan/111-free-model.md, БМ1): a chat on it is never charged. */
  free: boolean
  /**
   * A paid model a new chat would be refused on now: the personal workspace of the client has no
   * credits to start with (БМ2). The menu switches it off and says a tariff opens it.
   */
  needsCredits: boolean
}

/**
 * The models of a chat that could run now (docs/plan/108-chat-models.md): for each model and
 * level, the question `task.create` and `task.setModel` ask before anything is written — an
 * enabled profile of the pair under an enabled provider, with a price in force. The menu shows
 * the others switched off, so a client never picks a pair the next pass would refuse. A model
 * with no level that could run is listed with none. Read only, in the order of `chatModels`.
 *
 * Whether the paid models need credits (docs/plan/111-free-model.md) is asked of the personal
 * workspace, as a new chat without a project goes there; a user without one yet gets the gift of
 * the registration with it, so nothing needs credits for them.
 */
export async function readChatModelChoices(
  db: Prisma.TransactionClient,
  owner: { userId: string; appEnv: AppEnv },
  now: Date,
): Promise<ChatModelChoice[]> {
  const workspace = await findPersonalWorkspace(db, owner)
  const noCredits =
    workspace !== null &&
    refusedForCredits((await newTaskCheck(db, { workspaceId: workspace.id, now })).reason)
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
      const free = isFreeChatModel(model)
      return { model, efforts, free, needsCredits: !free && noCredits }
    }),
  )
}
