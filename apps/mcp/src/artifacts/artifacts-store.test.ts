import { diagramKey, type PrismaClient } from '@repo/db'
import { describe, expect, it, vi } from 'vitest'

import { postgresArtifactsStore } from './artifacts-store.ts'

// The diagrams of a write in the store of the family (docs/plan/113-document-diagrams.md, СД2,
// СД11): the cache of the artifact's workspace read by `diagramKey`, never written — the text of a
// write is not checked yet (Ар19, rule 2) — and only a document's sections read.

const workspaceId = '01960000-0000-7000-8000-0000000000c1'
const otherWorkspace = '01960000-0000-7000-8000-0000000000c3'
const artifactId = '01960000-0000-7000-8000-0000000000c2'
const flow = { engine: 'mermaid' as const, source: 'flowchart LR\n  A --> B' }
const broken = { engine: 'plantuml' as const, source: 'Alice -> Bob(' }
const elsewhere = { engine: 'mermaid' as const, source: 'flowchart LR\n  C --> D' }

function fakeDb(kind = 'document') {
  const rows = [
    {
      workspaceId,
      sourceSha256: diagramKey(flow.engine, flow.source),
      engine: 'mermaid',
      ok: true,
      svg: '<svg/>',
      width: 10,
      height: 10,
      reason: null,
      errorLine: null,
      errorMessage: null,
      createdAt: new Date(),
    },
    {
      workspaceId,
      sourceSha256: diagramKey(broken.engine, broken.source),
      engine: 'plantuml',
      ok: false,
      svg: null,
      width: null,
      height: null,
      reason: 'parse',
      errorLine: 1,
      errorMessage: 'Syntax Error?',
      createdAt: new Date(),
    },
    // Drawn in another workspace: its picture is not this workspace's (СД2).
    {
      workspaceId: otherWorkspace,
      sourceSha256: diagramKey(elsewhere.engine, elsewhere.source),
      engine: 'mermaid',
      ok: true,
      svg: '<svg/>',
      width: 10,
      height: 10,
      reason: null,
      errorLine: null,
      errorMessage: null,
      createdAt: new Date(),
    },
  ]
  const db = {
    chatDiagramRender: {
      findMany: vi.fn(
        async ({ where }: { where: { workspaceId: string; sourceSha256: { in: string[] } } }) =>
          rows.filter(
            (row) =>
              row.workspaceId === where.workspaceId &&
              where.sourceSha256.in.includes(row.sourceSha256),
          ),
      ),
      // Traps: the store of mcp writes nothing to the cache (СД11).
      createMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(async () => ({})),
      upsert: vi.fn(async () => ({})),
    },
    artifact: { findUnique: vi.fn(async () => ({ workspaceId, kind })) },
    $transaction: vi.fn(async () => {
      throw new Error('readArtifact is not reached here')
    }),
  }
  return { db, store: postgresArtifactsStore(db as unknown as PrismaClient) }
}

describe('the diagrams of a write in the store (plan 113, СД11)', () => {
  it('answers the kept picture or error of each diagram by its key, in one query', async () => {
    const { db, store } = fakeDb()
    const kept = await store.keptDiagrams(workspaceId, [
      // A trailing newline is the same text (СД2).
      { ...flow, source: `${flow.source}\n` },
      broken,
      { engine: 'mermaid', source: 'flowchart LR\n  E --> F' },
    ])
    expect(kept).toEqual([{ ok: true }, { ok: false, line: 1, message: 'Syntax Error?' }, null])
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledTimes(1)
  })

  it('reads the cache of the workspace it is given only, never a picture of another (СД2)', async () => {
    const { db, store } = fakeDb()
    expect(await store.keptDiagrams(workspaceId, [elsewhere])).toEqual([null])
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId,
        sourceSha256: { in: [diagramKey(elsewhere.engine, elsewhere.source)] },
      },
    })
    expect(await store.keptDiagrams(otherWorkspace, [elsewhere])).toEqual([{ ok: true }])
  })

  it('writes nothing to the cache: a write’s text is not checked yet (СД11, rule 2)', async () => {
    const { db, store } = fakeDb()
    await store.keptDiagrams(workspaceId, [flow, broken])
    expect(store).not.toHaveProperty('saveDiagram')
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
    expect(db.chatDiagramRender.create).not.toHaveBeenCalled()
    expect(db.chatDiagramRender.upsert).not.toHaveBeenCalled()
  })

  it('reads the sections of no artifact that is not a document', async () => {
    const { db, store } = fakeDb('canvas')
    const actor = { kind: 'agent' as const, taskId: artifactId, turnNo: 1 }
    expect(await store.sectionTexts(actor, artifactId, ['home-html'])).toBeNull()
    expect(db.$transaction).not.toHaveBeenCalled()
  })
})
