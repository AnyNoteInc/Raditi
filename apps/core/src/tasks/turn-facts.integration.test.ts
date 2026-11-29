import { randomUUID } from 'node:crypto'

import { applyArtifactOps, createArtifact, createPrismaClient, type PrismaClient } from '@repo/db'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { sampleDriverId } from '../testing/ids.ts'
import { TurnFacts, webSearchResultHash } from './turn-facts.ts'

// The facts of the platform below an answer on PostgreSQL (docs/plan/101-harness-reliability.md,
// С2): the frames the agent changed in its turn against the checks of `artifact_layout`, the links
// of the answer against the hosts the agent opened. Rows of its own, removed at the end.

const databaseUrl = process.env.DATABASE_URL

describe.skipIf(!databaseUrl)('the facts of a turn with PostgreSQL', () => {
  let db: PrismaClient
  let userId: string
  let workspaceId: string

  beforeAll(async () => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
    userId = (
      await db.user.create({ data: { name: 'Synthetic', email: `${randomUUID()}@example.test` } })
    ).id
    workspaceId = (
      await db.workspace.create({
        data: { name: 'Synthetic turn facts', dataClass: 'synthetic', createdById: userId },
      })
    ).id
    await db.member.create({ data: { workspaceId, userId, role: 'owner' } })
  })
  afterAll(async () => {
    if (!db) return
    await db.artifact.deleteMany({ where: { workspaceId } })
    await db.task.deleteMany({ where: { workspaceId } })
    await db.member.deleteMany({ where: { workspaceId } })
    await db.workspace.delete({ where: { id: workspaceId } })
    await db.user.delete({ where: { id: userId } })
    await db.$disconnect()
  })

  it('writes one row: frames changed and checked since, links whose host was not opened', async () => {
    const actor = { kind: 'user' as const, userId }
    const { id: artifactId } = await createArtifact(db, {
      workspaceId,
      kind: 'slides',
      title: 'Презентация',
      actor,
    })
    await applyArtifactOps(db, {
      batch: {
        artifactId,
        opId: randomUUID(),
        ops: ['a', 'b', 'c', 'd'].flatMap((key) => [
          {
            op: 'insert',
            block: key,
            after: null,
            kind: 'frame',
            content: '',
            props: { name: key },
          },
          {
            op: 'insert',
            block: `${key}-html`,
            after: null,
            parent: key,
            kind: 'html',
            content: `<section><a href="https://source-${key}.example.org/r">Источник</a><img src="https://img.example.org/${key}.png"></section>`,
          },
        ]),
      },
      actor,
    })
    const task = await db.task.create({
      data: { workspaceId, createdById: userId, status: 'awaiting_user' },
    })
    const image = `registry.invalid/raditi/${sampleDriverId}@sha256:${'a'.repeat(64)}`
    await db.agentDriver.upsert({
      where: { id: sampleDriverId },
      update: {},
      create: { id: sampleDriverId, image, capabilities: {}, enabled: true },
    })
    const turn = await db.taskTurn.create({
      data: { taskId: task.id, turnNo: 1, status: 'completed', driverId: sampleDriverId, image },
    })
    // As the agent writes (Ар19): its write is `checking`, and the check of its text at the end of
    // the turn adds a `check` line — after every `artifact_layout` of the turn.
    const op = (block: string, kind: string, result: string, createdAt: Date) => db.$executeRaw`
        INSERT INTO artifact_ops (artifact_id, seq, actor, task_id, turn_no, kind, block_key,
          result, created_at)
        SELECT ${artifactId}::uuid, COALESCE(max(seq), 0) + 1, 'agent', ${task.id}::uuid, 1,
          ${kind}, ${block}, ${result}, ${createdAt}
        FROM artifact_ops WHERE artifact_id = ${artifactId}::uuid`
    // The agent's turn changed a (in a frame), b (in a frame) and the frame c; d it only moved
    // among the others, and its write in d-html the check refused.
    const changedAt = new Date(Date.now() - 60_000)
    const settledAt = new Date()
    for (const block of ['a-html', 'b-html', 'c']) {
      await op(block, 'replace', 'checking', changedAt)
      await op(block, 'check', 'checked', settledAt)
    }
    await op('d', 'move', 'applied', changedAt)
    await op('d-html', 'replace', 'checking', changedAt)
    await op('d-html', 'check', 'refused', settledAt)
    // What the check passed is the turn's text: a-html and b-html (d-html kept the client's).
    await db.$executeRaw`
      UPDATE chat_document_sections
      SET written_task_id = ${task.id}::uuid, written_turn = 1, written_by_user_id = NULL
      WHERE document_id = ${artifactId}::uuid AND section_key IN ('a-html', 'b-html', 'c')`
    // a was checked after its change, b before it, c never; d was checked before its move.
    const check = (frame: string, checkedAt: Date, problems = 0) =>
      db.artifactLayoutCheck.create({
        data: {
          taskId: task.id,
          turnNo: 1,
          artifactId,
          frame,
          thumbKey: 'k'.repeat(26),
          outcome: problems > 0 ? 'problems' : 'ok',
          problems,
          checkedAt,
        },
      })
    await check('a', new Date(changedAt.getTime() + 1_000), 2)
    await check('b', new Date(changedAt.getTime() - 1_000))
    await check('d', new Date(changedAt.getTime() - 1_000))
    await db.taskEvent.create({
      data: {
        taskId: task.id,
        turnId: turn.id,
        type: 'feed.result',
        clientVisible: true,
        payload: {
          v: 1,
          turn: 1,
          message:
            'Готово. Данные: https://www.iea.org/x, https://wef.org/y и ваш https://kofe.example.ru/menu.',
        },
      },
    })
    // The address the client gave is the client's own (plan 102, И3): never unopened.
    await db.taskEvent.create({
      data: {
        taskId: task.id,
        type: 'feed.request',
        clientVisible: true,
        payload: { v: 1, kind: 'first', text: 'Возьмите меню с https://kofe.example.ru/menu' },
      },
    })
    await db.taskEvent.create({
      data: {
        taskId: task.id,
        turnId: turn.id,
        type: 'turn.output',
        payload: {
          events: [
            { type: 'tool_call', tool: 'webfetch', ok: true, host: 'iea.org' },
            { type: 'tool_call', tool: 'webfetch', ok: true, host: 'wef.org', code: 'captcha' },
            {
              type: 'command',
              command: 'curl -s https://source-a.example.org/r',
              exitCode: 0,
            },
          ],
        },
      },
    })
    // The search of this turn found wef.org/y (as its hash, plan 102, finding B); the search of
    // another turn found source-b: it says nothing of this one.
    const search = (turnNo: number, url: string) =>
      db.webSearchCall.create({
        data: {
          workspaceId,
          taskId: task.id,
          sessionId: 'synthetic',
          turnNo,
          firstEpoch: 1,
          status: 'ok',
          latencyMs: 5,
          finishedAt: new Date(),
          resultUrlHashes: [webSearchResultHash(url)!],
        },
      })
    await search(1, 'https://wef.org/y/')
    await search(2, 'https://source-b.example.org/r')

    const warn = vi.fn()
    const facts = new TurnFacts({ db, ownHosts: ['raditi.ru'], logger: { warn } })
    await facts.tell(task.id, 1)
    await facts.tell(task.id, 1)
    expect(warn).not.toHaveBeenCalled()
    const rows = await db.taskEvent.findMany({
      where: { taskId: task.id, type: 'feed.facts' },
      select: { turnId: true, payload: true, clientVisible: true },
    })
    // Links not opened: wef.org (its fetch met a CAPTCHA, but the search of the turn found it: a
    // snippet) and source-b of the block b (found only by another turn's search); iea.org was
    // fetched, source-a downloaded, kofe.example.ru the client gave, the pictures are no sources, d
    // and its link were not written.
    expect(rows).toEqual([
      {
        turnId: turn.id,
        clientVisible: true,
        payload: {
          v: 1,
          layout: { unit: 'slide', changed: 3, checked: 1, flagged: 1 },
          sources: { unopened: 1, snippet: 1 },
          turn: 1,
        },
      },
    ])
    await db.artifactLayoutCheck.deleteMany({ where: { taskId: task.id } })
    await db.webSearchCall.deleteMany({ where: { taskId: task.id } })
  })
})
