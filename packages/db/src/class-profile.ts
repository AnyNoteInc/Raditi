import { defaultChatModel, type ChatModel } from '@repo/domain'

import type { ModelClass, Prisma } from './generated/prisma/client.ts'

/** The model a pass of a class runs on (spec §9: a class is a profile). */
export interface ClassProfile<Backend extends string = string> {
  /** The backend of the model's provider: one of those the caller named. */
  backend: Backend
  modelId: string
  modelSlug: string
  providerModelId: string
}

/**
 * The profile a pass of the class gets (spec §9): an enabled model of the class with a provider
 * model id, under an enabled subscription provider whose slug is one of `backends` — the backends
 * the caller runs, in the order it prefers them —, the first by that order and then by slug.
 * `chatModel` — the model the client picked for the chat (docs/plan/108-chat-models.md): a class
 * has a profile of each model, so the class alone names none; the default model when absent.
 * null — none: the planner refuses such a pass `unavailable`, and «Попробовать ещё» into the class
 * is refused before anything moves. One query for both, so that they never disagree. Read
 * without a lock.
 */
export async function classProfile<Backend extends string>(
  db: Pick<Prisma.TransactionClient, 'llmModel'>,
  input: { modelClass: ModelClass; backends: readonly Backend[]; chatModel?: ChatModel },
): Promise<ClassProfile<Backend> | null> {
  const { modelClass, backends } = input
  const chatModel = input.chatModel ?? defaultChatModel
  const models = await db.llmModel.findMany({
    where: {
      enabled: true,
      modelClass,
      // The profile that sees images is the helper's, never the main model (plan 88, Ар32).
      vision: false,
      // A profile of quick edits is never a turn's (docs/plan/98-quick-edits.md, БПр3).
      quick: false,
      providerModelId: chatModel,
      provider: { enabled: true, kind: 'subscription', slug: { in: [...backends] } },
    },
    select: { id: true, slug: true, providerModelId: true, provider: { select: { slug: true } } },
  })
  const rank = (slug: string) => backends.findIndex((backend) => backend === slug)
  const [first] = models.sort(
    (a, b) =>
      rank(a.provider.slug) - rank(b.provider.slug) ||
      (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  )
  const backend = backends.find((id) => id === first?.provider.slug)
  if (first === undefined || first.providerModelId === null || backend === undefined) return null
  return {
    backend,
    modelId: first.id,
    modelSlug: first.slug,
    providerModelId: first.providerModelId,
  }
}
