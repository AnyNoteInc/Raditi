import {
  artifactKindSpecOf,
  artifactNotFound,
  artifactRoleCan,
  messageDiagrams,
  type ArtifactDiagramPlace,
  type DiagramView,
} from '@repo/domain/artifacts'

import { artifactRole } from './artifacts.ts'
import {
  diagramKey,
  diagramRenderOf,
  drawableDiagram,
  enqueueDiagramDraw,
  keptDiagramView,
} from './diagram-renders.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import type { OutboxWriter } from './outbox.ts'
import { blockCheckedText } from './pages.ts'

// The diagrams of the sections of a document (docs/plan/113-document-diagrams.md, СД1, СД6): the
// cabinet names the artifact, the block and the order of a diagram in it — never the text. The
// server reads the checked text of the block, the one others read (Ар19), and draws it into the
// cache all diagrams share (СД2).

/**
 * The picture of a diagram of a section for a reader of the artifact (СД6): by `artifactRole`, as
 * `artifact.read`; only of the checked text — never the agent's text before the check — of a live
 * block of a kind shown as Markdown. Kept — shown; none yet — core is asked to draw it, and the
 * cabinet asks again. No access, no such block, no checked text or no diagram there is
 * ARTIFACT_NOT_FOUND alike: no access and «not there» are never told apart.
 */
export async function readArtifactDiagram(
  db: Pick<PrismaClient, '$queryRaw' | 'artifactBlock' | 'chatDiagramRender'> & OutboxWriter,
  input: ArtifactDiagramPlace & { userId: string; now?: Date },
): Promise<DiagramView> {
  // `rev` is a key of the cabinet's cache only: the server reads the block as it is now.
  const { artifactId, block, index, userId, now = new Date() } = input
  const role = await artifactRole(db, { artifactId, userId })
  if (!artifactRoleCan(role, 'read')) throw artifactNotFound()
  const row = await db.artifactBlock.findFirst({
    where: {
      documentId: artifactId,
      sectionKey: block,
      deletedRev: null,
      document: { deletedAt: null, takenDownAt: null },
    },
    select: {
      state: true,
      checkedTurn: true,
      writtenByUserId: true,
      markdown: true,
      content: true,
      document: { select: { workspaceId: true, kind: true } },
    },
  })
  if (!row || artifactKindSpecOf(row.document.kind)?.view !== 'markdown') throw artifactNotFound()
  const text = blockCheckedText(row)
  const diagram = text === null ? undefined : messageDiagrams(text)[index]
  if (!diagram || diagram.source.trim() === '') throw artifactNotFound()
  // A block holds at most 32 KiB, below the bound of the renderer: a text past it is wrong for good.
  if (!drawableDiagram(diagram.source)) return { state: 'failed', line: null }
  const { workspaceId } = row.document
  const key = diagramKey(diagram.engine, diagram.source)
  const kept = keptDiagramView(await diagramRenderOf(db, { workspaceId, key }))
  if (kept) return kept
  await enqueueDiagramDraw(db, { workspaceId, key, now, ...diagram })
  return { state: 'drawing' }
}
