import { randomUUID } from 'node:crypto'

import { diagramDrawJobSchema, isDomainError } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import { applyArtifactOps, createArtifact, type ArtifactActor } from './artifacts.ts'
import { diagramKey, saveDiagramRender } from './diagram-renders.ts'
import { readArtifactDiagram } from './document-diagrams.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

// The diagrams of the sections of a document (docs/plan/113-document-diagrams.md, СД6): by the
// reader's role, only of the checked text, NOT_FOUND alike for no access and «not there».

const artifactId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a70'
const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a71'
const userId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a72'

const FLOW = 'flowchart LR\n  A --> B'
const SECTION = `Как идёт заказ:\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n\`\`\`mermaid\n\n\`\`\``

function fakeDb(
  block: Record<string, unknown> | null = {
    state: 'written',
    checkedTurn: null,
    writtenByUserId: userId,
    markdown: null,
    content: SECTION,
    document: { workspaceId, kind: 'document' },
  },
  role: 'owner' | 'none' = 'owner',
) {
  return {
    $queryRaw: vi.fn(async () =>
      role === 'none'
        ? []
        : [{ owner: userId, deleted: false, taken_down: false, member: true, grants: null }],
    ),
    artifactBlock: { findFirst: vi.fn(async () => block) },
    chatDiagramRender: { findUnique: vi.fn(async () => null) },
    outboxEvent: { createMany: vi.fn(async () => ({ count: 1 })) },
  }
}

const place = { artifactId, block: 'plan', index: 0, userId }

async function codeOf(act: () => Promise<unknown>): Promise<string | null> {
  try {
    await act()
    return null
  } catch (error) {
    return isDomainError(error) ? error.code : String(error)
  }
}

describe('a diagram of a section', () => {
  it('asks core to draw the checked text, and shows a kept picture without asking', async () => {
    const db = fakeDb()
    const now = new Date('2026-12-03T12:00:10.000Z')
    expect(await readArtifactDiagram(db as never, { ...place, now })).toEqual({ state: 'drawing' })
    // The block of a live artifact, by its key, not deleted — in one query.
    expect(db.artifactBlock.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          documentId: artifactId,
          sectionKey: 'plan',
          deletedRev: null,
          document: { deletedAt: null, takenDownAt: null },
        },
      }),
    )
    const written = (
      db.outboxEvent.createMany.mock.calls[0] as unknown as [
        { data: { type: string; payload: unknown; dedupeKey: string }[] },
      ]
    )[0].data[0]!
    expect(written.type).toBe('diagram.draw')
    expect(diagramDrawJobSchema.parse(written.payload)).toEqual({
      workspaceId,
      engine: 'mermaid',
      source: FLOW,
    })
    expect(written.dedupeKey).toContain(`:${workspaceId}:${diagramKey('mermaid', FLOW)}:`)

    const kept = fakeDb()
    kept.chatDiagramRender.findUnique.mockResolvedValueOnce({
      ok: false,
      svg: null,
      width: null,
      height: null,
      errorLine: 2,
    } as never)
    expect(await readArtifactDiagram(kept as never, place)).toEqual({ state: 'failed', line: 2 })
    expect(kept.outboxEvent.createMany).not.toHaveBeenCalled()
  })

  it('is ARTIFACT_NOT_FOUND alike for no access, no block, another kind, no diagram or an empty one', async () => {
    const stranger = fakeDb(undefined, 'none')
    expect(await codeOf(() => readArtifactDiagram(stranger as never, place))).toBe(
      'ARTIFACT_NOT_FOUND',
    )
    // No access is told before anything of the block is read.
    expect(stranger.artifactBlock.findFirst).not.toHaveBeenCalled()
    const cases = [
      { db: fakeDb(null), index: 0 },
      {
        db: fakeDb({
          state: 'written',
          checkedTurn: null,
          writtenByUserId: userId,
          markdown: null,
          content: SECTION,
          document: { workspaceId, kind: 'canvas' },
        }),
        index: 0,
      },
      { db: fakeDb(), index: 1 },
      { db: fakeDb(), index: 2 },
    ]
    for (const { db, index } of cases) {
      expect(await codeOf(() => readArtifactDiagram(db as never, { ...place, index }))).toBe(
        'ARTIFACT_NOT_FOUND',
      )
      expect(db.outboxEvent.createMany).not.toHaveBeenCalled()
    }
  })

  it('never reads the agent’s text before the check', async () => {
    const db = fakeDb({
      state: 'pending',
      checkedTurn: null,
      writtenByUserId: null,
      markdown: null,
      content: null,
      document: { workspaceId, kind: 'document' },
    })
    expect(await codeOf(() => readArtifactDiagram(db as never, place))).toBe('ARTIFACT_NOT_FOUND')
    const select = (
      db.artifactBlock.findFirst.mock.calls[0] as unknown as [{ select: Record<string, unknown> }]
    )[0].select
    expect(Object.keys(select).filter((name) => name.startsWith('pending'))).toEqual([])
    expect(db.outboxEvent.createMany).not.toHaveBeenCalled()
  })
})

const databaseUrl = process.env.DATABASE_URL

describe.skipIf(!databaseUrl)('PostgreSQL: the diagrams of a document (plan 113, СД6)', () => {
  let schema: MigratedSchema
  let db: PrismaClient

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'document_diagrams')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)
  }, 60_000)
  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  async function person() {
    const user = await db.user.create({
      data: { name: 'Synthetic', email: `${randomUUID()}@example.test` },
    })
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic', dataClass: 'synthetic', createdById: user.id },
    })
    await db.member.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'owner' } })
    return { user, workspace }
  }

  it('draws a section’s diagram for its owner only, and never the agent’s text before the check', async () => {
    const { user, workspace } = await person()
    const outsider = await person()
    const actor: ArtifactActor = { kind: 'user', userId: user.id }
    const { id } = await createArtifact(db, {
      workspaceId: workspace.id,
      kind: 'document',
      title: 'Процесс',
      actor,
    })
    const insert = (block: string, content: string, after: string | null) => ({
      op: 'insert',
      block,
      after,
      kind: 'section',
      content,
      props: { heading: `Раздел ${block}` },
    })
    await applyArtifactOps(db, {
      batch: {
        artifactId: id,
        opId: 'op-1',
        ops: [insert('plan', SECTION, null), insert('later', 'Пока без схемы', 'plan')],
      },
      actor,
    })
    const read = (userId: string, block = 'plan') =>
      readArtifactDiagram(db, { artifactId: id, block, index: 0, userId })

    expect(await read(user.id)).toEqual({ state: 'drawing' })
    expect(
      await db.outboxEvent.count({
        where: { type: 'diagram.draw', dedupeKey: { contains: workspace.id } },
      }),
    ).toBe(1)
    expect(await codeOf(() => read(outsider.user.id))).toBe('ARTIFACT_NOT_FOUND')
    expect(await codeOf(() => read(user.id, 'missing'))).toBe('ARTIFACT_NOT_FOUND')

    await saveDiagramRender(db, {
      workspaceId: workspace.id,
      key: diagramKey('mermaid', FLOW),
      engine: 'mermaid',
      result: { ok: true, svg: '<svg/>', width: 40, height: 30, type: 'flowchart-v2' },
    })
    expect(await read(user.id)).toEqual({ state: 'drawn', svg: '<svg/>', width: 40, height: 30 })
    expect(await codeOf(() => read(outsider.user.id))).toBe('ARTIFACT_NOT_FOUND')

    // The agent writes a diagram into another section: until core checks it, nobody sees it drawn.
    const task = await db.task.create({
      data: { id: uuidv7(), workspaceId: workspace.id, createdById: user.id },
      select: { id: true },
    })
    await applyArtifactOps(db, {
      batch: {
        artifactId: id,
        opId: 'op-2',
        ops: [{ op: 'replace', block: 'later', ifRev: 1, content: SECTION }],
      },
      actor: { kind: 'agent', taskId: task.id, turnNo: 1 },
      now: new Date(Date.now() + 60_000),
    })
    expect(await codeOf(() => read(user.id, 'later'))).toBe('ARTIFACT_NOT_FOUND')
  })
})
