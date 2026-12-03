import {
  addAgentCommentReply,
  artifactAddressees,
  artifactNamedByRun,
  admitInWindow,
  countInWindow,
  markArtifactReadOther,
  applyArtifactOps,
  artifactBlocksChangedSince,
  artifactChatNews,
  artifactPlaceholders,
  chatArtifactAccess,
  chatLastRevOf,
  claimArtifactBlock,
  createArtifact,
  diagramKey,
  diagramRendersOf,
  discardAgentArtifact,
  insertFeedEvent,
  keptDiagramView,
  listChatArtifacts,
  readArtifact,
  readChatArtifactComments,
  reserveArtifactFile,
  reserveArtifactImport,
  saveArtifactVersion,
  setArtifactView,
  trashArtifact,
  type PrismaClient,
} from '@repo/db'
import { artifactKindSpecOf, artifactNotFound } from '@repo/domain/artifacts'

import type { McpArtifactsStore } from './artifacts-service.ts'

// Without decorators: the stand `verify:artifacts` loads it from the sources.

const DAY_MS = 24 * 60 * 60 * 1000

/** The store of the family: the functions of @repo/db over the role's database. */
export function postgresArtifactsStore(
  db: PrismaClient,
  now: () => number = Date.now,
): McpArtifactsStore {
  return {
    projectOf: async (taskId) =>
      (await db.task.findUnique({ where: { id: taskId }, select: { projectId: true } }))
        ?.projectId ?? null,
    access: async (taskId, artifactId) => {
      const access = await chatArtifactAccess(db, { taskId, artifactId })
      if (access === null) return null
      // Named in the window of the run's scheduled task (Ар24, 88.20б): the run may change it.
      return { ...access, named: await artifactNamedByRun(db, { taskId, artifactId }) }
    },
    list: (input) => listChatArtifacts(db, input),
    read: async (actor, artifactId) => {
      const artifact = await readArtifact(db, { artifactId, actor })
      const intents = await db.artifactBlock.findMany({
        where: { documentId: artifactId, deletedRev: null },
        select: {
          sectionKey: true,
          intent: true,
          leaseIntent: true,
          pendingTaskId: true,
          writtenByUserId: true,
          writtenTaskId: true,
        },
      })
      // Who wrote each block last (Ар25): another person, or another person's agent, is `other`.
      const client = (
        await db.task.findUnique({ where: { id: actor.taskId }, select: { createdById: true } })
      )?.createdById
      const writerChats = [
        ...new Set(intents.flatMap((each) => (each.writtenTaskId ? [each.writtenTaskId] : []))),
      ]
      const chatOwners = new Map(
        (
          await db.task.findMany({
            where: { id: { in: writerChats } },
            select: { id: true, createdById: true },
          })
        ).map((task) => [task.id, task.createdById]),
      )
      const other = new Set(
        intents
          .filter(
            (each) =>
              (each.writtenByUserId !== null && each.writtenByUserId !== client) ||
              (each.writtenTaskId !== null && chatOwners.get(each.writtenTaskId) !== client),
          )
          .map((each) => each.sectionKey),
      )
      // The chat reads the intent it wrote before the check, others only the checked one (Ар19).
      const intentOf = new Map(
        intents.map((each) => [
          each.sectionKey,
          each.intent ||
            (each.pendingTaskId === actor.taskId ? (each.leaseIntent ?? '') : each.intent),
        ]),
      )
      return {
        ...artifact,
        blocks: artifact.blocks.map((block) => ({
          ...block,
          intent: intentOf.get(block.key) ?? '',
          ...(other.has(block.key) ? { by: 'other' as const } : {}),
        })),
      }
    },
    news: (taskId, artifactId, readSeq) =>
      artifactChatNews(db, { taskId, artifactId, ...(readSeq === undefined ? {} : { readSeq }) }),
    changedSince: (artifactId, sinceSeq) =>
      artifactBlocksChangedSince(db, { artifactId, sinceSeq }),
    discard: (artifactId, taskId, turnNo) =>
      discardAgentArtifact(db, { artifactId, taskId, turnNo }),
    create: (input) => createArtifact(db, input),
    apply: (batch, actor) => applyArtifactOps(db, { batch, actor }),
    // The diagrams a write of the chat gave its sections (docs/plan/113-document-diagrams.md, СД11):
    // read as the chat reads them, looked up in the cache of the artifact's workspace — the one its
    // readers' pictures come from (СД2, СД6), whichever workspace the chat is of. Nothing is written
    // to the cache from here: that text is not checked yet (Ар19, rule 2).
    sectionTexts: async (actor, artifactId, blocks) => {
      const artifact = await db.artifact.findUnique({
        where: { id: artifactId },
        select: { workspaceId: true, kind: true },
      })
      if (!artifact || artifactKindSpecOf(artifact.kind)?.view !== 'markdown') return null
      const wanted = new Set(blocks)
      const { blocks: read } = await readArtifact(db, { artifactId, actor })
      return {
        workspaceId: artifact.workspaceId,
        texts: read.flatMap((block) =>
          block.kind === 'section' && wanted.has(block.key) && block.content !== null
            ? [{ block: block.key, text: block.content }]
            : [],
        ),
      }
    },
    keptDiagrams: async (workspaceId, diagrams) => {
      const keys = diagrams.map(({ engine, source }) => diagramKey(engine, source))
      const kept = await diagramRendersOf(db, { workspaceId, keys })
      return keys.map((key) => {
        const row = kept.get(key) ?? null
        const view = keptDiagramView(row)
        if (view?.state === 'drawn') return { ok: true as const }
        if (view?.state === 'failed')
          return { ok: false as const, line: view.line, message: row?.errorMessage ?? '' }
        return null
      })
    },
    claim: (input) => claimArtifactBlock(db, input),
    saveVersion: (artifactId, actor) => saveArtifactVersion(db, { artifactId, actor }),
    placeholders: (artifactId) => artifactPlaceholders(db, artifactId),
    setView: (artifactId, view) => setArtifactView(db, { artifactId, view }),
    lastRev: (taskId, artifactId, block) => chatLastRevOf(db, { taskId, artifactId, block }),
    revision: async (artifactId) =>
      (await db.artifact.findUnique({ where: { id: artifactId }, select: { revision: true } }))
        ?.revision ?? 1,
    reserveFile: (input) => reserveArtifactFile(db, input),
    reserveImport: async (input) => ({
      artifactId: (await reserveArtifactImport(db, input)).artifactId,
    }),
    kindOf: async (artifactId) =>
      (await db.artifact.findUnique({ where: { id: artifactId }, select: { kind: true } }))?.kind ??
      null,
    admit: (key, limit) => admitInWindow(db, { key, limit, windowMs: DAY_MS, now: now() }),
    take: (key, limit) => countInWindow(db, { key, limit, windowMs: DAY_MS, now: now() }),
    counted: async (key) => {
      const row = await db.rateLimit.findUnique({
        where: { key },
        select: { count: true, lastRequest: true },
      })
      // As `countInWindow`: a window that ended counts from nothing again.
      return row === null || row.lastRequest <= BigInt(now()) ? 0 : row.count
    },
    layoutChecks: (taskId, turnNo, artifactId) =>
      db.artifactLayoutCheck.findMany({
        where: { taskId, turnNo, artifactId },
        select: { frame: true, thumbKey: true, problems: true },
      }),
    recordLayoutCheck: async ({ taskId, turnNo, artifactId, frame, thumbKey, problems }) => {
      const found = {
        thumbKey,
        problems,
        outcome: problems > 0 ? 'problems' : 'ok',
        checkedAt: new Date(now()),
      }
      await db.artifactLayoutCheck.upsert({
        where: { taskId_turnNo_artifactId_frame: { taskId, turnNo, artifactId, frame } },
        create: { taskId, turnNo, artifactId, frame, ...found },
        update: found,
      })
    },
    feed: async (taskId, turnNo, row) => {
      const turn = await db.taskTurn.findFirst({ where: { taskId, turnNo }, select: { id: true } })
      await insertFeedEvent(db, { taskId, turnId: turn?.id ?? null, row })
    },
    markReadOther: async (taskId, turnNo) => {
      await markArtifactReadOther(db, { taskId, turnNo, now: now() })
    },
    readOther: async (taskId, turnNo) =>
      (await db.rateLimit.findUnique({
        where: { key: `artifact-read-other:${taskId}:${turnNo}` },
        select: { key: true },
      })) !== null,
    sharedWithOthers: async (taskId, artifactId) => {
      const client = (
        await db.task.findUnique({ where: { id: taskId }, select: { createdById: true } })
      )?.createdById
      const { owner, others } = await artifactAddressees(db, artifactId)
      return [owner, ...others].some((id) => id !== null && id !== client)
    },
    namedThisPass: async (taskId, turnNo, artifactId) => {
      const turn = await db.taskTurn.findFirst({
        where: { taskId, turnNo },
        select: { startedAt: true, createdAt: true },
      })
      const since = turn?.startedAt ?? turn?.createdAt
      if (!since) return false
      // The client's mention of this request attaches it as the pass begins (Ар47).
      const link = await db.artifactChat.findUnique({
        where: { artifactId_taskId: { artifactId, taskId } },
        select: { how: true, lastAt: true },
      })
      return (
        link !== null &&
        ['attached', 'mentioned'].includes(link.how) &&
        link.lastAt >= new Date(since.getTime() - 60_000)
      )
    },
    comments: (taskId, artifactId) =>
      readChatArtifactComments(db, { taskId, ...(artifactId === undefined ? {} : { artifactId }) }),
    reply: (input) => addAgentCommentReply(db, { ...input, now: new Date(now()) }),
    trash: async (taskId, artifactId) => {
      // The chat acts with the rights of its client (Ар21): the owner check is the client's.
      const task = await db.task.findUnique({
        where: { id: taskId },
        select: { createdById: true },
      })
      if (!task?.createdById) throw artifactNotFound()
      return trashArtifact(db, {
        artifactId,
        userId: task.createdById,
        by: 'agent',
        now: new Date(now()),
      })
    },
  }
}
