import { randomUUID } from 'node:crypto'

import {
  forgetTelegramChat,
  moveChatToProject,
  trashChatArtifacts,
  type PrismaClient,
} from '@repo/db'
import {
  feedLimits,
  hasVisibleText,
  llmBackendIds,
  looksLikeSecret,
  chatModelOf,
  isFreeChatModel,
  defaultChatModel,
  modelClassOfEffort,
  terminalTaskStatuses,
  type ChatModel,
  type ModelClass,
  type ReasoningEffort,
} from '@repo/domain'
import { modelClassPriced } from '@repo/billing'

import { accessibleTask, lockTask, taskNotFound } from './access.ts'
import { dialogFacts } from './dialog-facts.ts'
import { quickTaskRefused, underDialogLock, WRITE } from './dialog-lock.ts'
import {
  releaseInProgress,
  taskBusy,
  taskFinished,
  taskNotAccepted,
  chatModelLocked,
  taskTextEmpty,
  taskTextHasSecret,
  taskTextTooLong,
} from './refusals.ts'
import { stopDialog } from './tasks.ts'

// What the client does to a dialog as a whole (owner's request of 26.10.2026): renames it,
// deletes it, changes how hard the model thinks. None of it is a row of the feed, and none of it
// moves the dialog in the list: the writes are SQL, which leaves `updated_at` (set by Prisma
// alone) as the dialog's own work left it.

/** A release goes on in these: the dialog is not given another class then. */
const RELEASING = ['deploying', 'verifying'] as const
/**
 * The dialog waits for the client: no pass is planned or runs, so the next one reads the new class.
 * While a pass is queued or runs, core has planned its turn with the class it read and checks the
 * key it issues against the class of the task (turn-credentials.ts): a change then would fail it.
 */
const WAITING = ['awaiting_user', 'awaiting_approval'] as const

/**
 * The new name of a dialog: one line, spaces collapsed, at most the length of `tasks.title`;
 * refused in the client's words like the words of a message — empty, too long, a password.
 */
export function dialogName(text: string): string {
  const line = text.replace(/\s+/gu, ' ').trim()
  if (!hasVisibleText(line)) throw taskTextEmpty()
  if (line.length > feedLimits.title) throw taskTextTooLong()
  if (looksLikeSecret(line)) throw taskTextHasSecret()
  return line
}

/** «Переименовать»: the title the list and the head show. A repeat writes the same title. */
export async function renameDialog(
  db: PrismaClient,
  input: { userId: string; taskId: string; title: string },
): Promise<{ title: string }> {
  const title = dialogName(input.title)
  const task = await db.task.findFirst({
    where: accessibleTask(input.userId, input.taskId),
    select: { id: true },
  })
  if (task === null) throw taskNotFound()
  await db.$executeRaw`
    UPDATE tasks SET title = ${title}, title_source = 'client'
    WHERE id = ${task.id}::uuid AND deleted_at IS NULL`
  return { title }
}

/**
 * «Закрепить» and «Открепить» (docs/plan/75-chat-input-output.md, ВВ21): the chat stands at the
 * head of the list, the last pinned first. An archived chat is not pinned: «Из архива» first.
 * A repeat changes nothing, and the list keeps the order of the chats' own work (SQL, as above).
 */
export async function pinDialog(
  db: PrismaClient,
  input: { userId: string; taskId: string; pinned: boolean; now: Date },
): Promise<{ pinned: boolean }> {
  const task = await db.task.findFirst({
    where: accessibleTask(input.userId, input.taskId),
    select: { id: true },
  })
  if (task === null) throw taskNotFound()
  if (input.pinned)
    await db.$executeRaw`
      UPDATE tasks SET pinned_at = ${input.now}
      WHERE id = ${task.id}::uuid AND deleted_at IS NULL AND pinned_at IS NULL
        AND archived_at IS NULL`
  else
    await db.$executeRaw`
      UPDATE tasks SET pinned_at = NULL WHERE id = ${task.id}::uuid AND deleted_at IS NULL`
  const row = await db.task.findFirst({ where: { id: task.id }, select: { pinnedAt: true } })
  return { pinned: row?.pinnedAt != null }
}

/**
 * «В архив» and «Из архива» (ВВ21): the chat leaves the list for «Архив», unpinned; nothing of its
 * work changes — one that goes on goes on, and a new message brings it back (`unarchiveDialog`).
 */
export async function archiveDialog(
  db: PrismaClient,
  input: { userId: string; taskId: string; archived: boolean; now: Date },
): Promise<{ archived: boolean }> {
  const task = await db.task.findFirst({
    where: accessibleTask(input.userId, input.taskId),
    select: { id: true },
  })
  if (task === null) throw taskNotFound()
  if (input.archived)
    await db.$executeRaw`
      UPDATE tasks SET archived_at = COALESCE(archived_at, ${input.now}), pinned_at = NULL
      WHERE id = ${task.id}::uuid AND deleted_at IS NULL`
  else
    await db.$executeRaw`
      UPDATE tasks SET archived_at = NULL WHERE id = ${task.id}::uuid AND deleted_at IS NULL`
  return { archived: input.archived }
}

/**
 * «Перенести в проект…» and «Убрать из проекта» (docs/plan/84-projects.md, ПР2): under the lock of
 * the chat, the one under which its next message queues it, so a pass never starts in one project
 * and goes on in another. TASK_PROJECT_BUSY while a pass is queued or runs; the project must be a
 * live one of the user out of «Архив», in the workspace of the chat. The chat keeps its place in
 * the list.
 */
export function moveDialogToProject(
  db: PrismaClient,
  input: { userId: string; taskId: string; projectId: string | null; now: Date },
): Promise<{ projectId: string | null }> {
  return underDialogLock(db, input, async (tx, task) => {
    const { projectId } = await moveChatToProject(tx, {
      task,
      projectId: input.projectId,
      userId: input.userId,
      now: input.now,
    })
    return { projectId }
  })
}

/**
 * «Размышление» and the model of a dialog that waits for the client (owner, 26.10.2026; the model —
 * docs/plan/108-chat-models.md): its profile from the agent's next turn on. The credits already set
 * aside stay as they are, and so does the step of the attempt they were set aside for — the step of
 * the next turns is the new profile's (`attemptCreditBudget`), the next reserve («Продолжить», a new
 * attempt) too. Refused while the agent works (TASK_BUSY: core has planned its turn with the profile
 * it read), while a release goes on, in a dialog that has ended, and when no priced profile of the
 * pair is enabled — the next pass would fail `unavailable` (as `task.create` refuses it).
 */
async function setDialogProfile(
  db: PrismaClient,
  input: { userId: string; taskId: string; now: Date },
  pick: (current: { modelClass: ModelClass; chatModel: ChatModel }) => {
    modelClass: ModelClass
    chatModel: ChatModel
  },
): Promise<{ modelClass: ModelClass; chatModel: ChatModel }> {
  const visible = await db.task.findFirst({
    where: accessibleTask(input.userId, input.taskId),
    select: { id: true },
  })
  if (visible === null) throw taskNotFound()
  return db.$transaction(async (tx) => {
    const task = await lockTask(tx, visible.id)
    if (task === null) throw taskNotFound()
    if (task.kind === 'quick_edits') throw quickTaskRefused()
    if (terminalTaskStatuses.includes(task.status)) throw taskFinished()
    if ((RELEASING as readonly string[]).includes(task.status)) throw releaseInProgress()
    if (!(WAITING as readonly string[]).includes(task.status)) throw taskBusy()
    const stored = await tx.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { modelClass: true, chatModel: true, billable: true },
    })
    const current = chatModelOf(stored.chatModel)
    const next = pick({
      modelClass:
        stored.modelClass === null || stored.modelClass === 'service'
          ? modelClassOfEffort('high')
          : stored.modelClass,
      chatModel: current,
    })
    // A free chat keeps the free model and a paid one does not turn to it: `billable` is the
    // chat's from its start (docs/plan/111-free-model.md, БМ4).
    if (next.chatModel !== current && isFreeChatModel(next.chatModel) === stored.billable)
      throw chatModelLocked()
    if (
      !(await modelClassPriced(tx, {
        modelClass: next.modelClass,
        chatModel: next.chatModel,
        backends: llmBackendIds,
        now: input.now,
      }))
    )
      throw taskNotAccepted('class_unavailable')
    const chatModel = next.chatModel === defaultChatModel ? null : next.chatModel
    await tx.$executeRaw`
      UPDATE tasks SET model_class = ${next.modelClass}::"ModelClass", chat_model = ${chatModel}
      WHERE id = ${task.id}::uuid`
    return next
  }, WRITE)
}

/** «Размышление» of a dialog that waits for the client: its class from the next turn on. */
export async function setDialogEffort(
  db: PrismaClient,
  input: { userId: string; taskId: string; effort: ReasoningEffort; now: Date },
): Promise<{ effort: ReasoningEffort }> {
  const modelClass = modelClassOfEffort(input.effort)
  await setDialogProfile(db, input, (current) => ({ ...current, modelClass }))
  return { effort: input.effort }
}

/** The model of a dialog that waits for the client: its profile from the next turn on. */
export async function setDialogModel(
  db: PrismaClient,
  input: { userId: string; taskId: string; model: ChatModel; now: Date },
): Promise<{ model: ChatModel }> {
  await setDialogProfile(db, input, (current) => ({ ...current, chatModel: input.model }))
  return { model: input.model }
}

/**
 * «Удалить диалог»: the dialog leaves the cabinet. One that has not ended is cancelled first, as
 * `/cancel` does it — the reserve is given back at once when it waits, core stops it when it
 * works — so nothing of it keeps running or holding credits. The row stays with all that points at
 * it (billing, calls). A repeat after a lost answer — or a second delete at the same time — finds it deleted and answers
 * the same. `withArtifacts` — «Удалить и артефакты этого чата»: the artifacts the chat made go into
 * the trash of artifacts in the same transaction (`trashChatArtifacts`).
 */
export async function removeDialog(
  db: PrismaClient,
  input: { userId: string; taskId: string; now: Date; withArtifacts?: boolean },
): Promise<{ removed: true }> {
  // Deleted or not: a repeat must find it.
  const task = await db.task.findFirst({
    where: {
      id: input.taskId,
      workspace: { members: { some: { userId: input.userId } } },
    },
    select: { id: true, deletedAt: true },
  })
  if (task === null) throw taskNotFound()
  if (task.deletedAt !== null) return { removed: true }
  return db.$transaction(async (tx) => {
    // `lockTask` finds no row deleted meanwhile: a delete at the same time came first.
    const locked = await lockTask(tx, task.id)
    if (locked === null) return { removed: true as const }
    // «Быстрые правки» are never stopped by the engine of turns: busy with an edit — refused;
    // waiting — deleted as they are, a charge put off still charged by the sweep (plan 98, БПр3).
    if (locked.kind === 'quick_edits' && locked.status !== 'awaiting_user') throw quickTaskRefused()
    if (locked.kind === 'chat' && !terminalTaskStatuses.includes(locked.status)) {
      const facts = await dialogFacts(tx, locked, input.userId)
      await stopDialog(tx, locked, facts, {
        userId: input.userId,
        // The press is the server's own: a repeat is known by the mark below, not by this id.
        requestId: randomUUID(),
        now: input.now,
      })
    }
    await tx.$executeRaw`
      UPDATE tasks SET deleted_at = ${input.now}
      WHERE id = ${locked.id}::uuid AND deleted_at IS NULL`
    if (input.withArtifacts === true)
      await trashChatArtifacts(tx, { taskId: locked.id, userId: input.userId, now: input.now })
    // A chat in Telegram goes there too: its topic is deleted (owner's request of 15.11.2026).
    await forgetTelegramChat(tx, locked.id)
    return { removed: true as const }
  }, WRITE)
}
