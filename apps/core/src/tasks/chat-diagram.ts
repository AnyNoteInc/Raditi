import { chatDiagramSource, type PrismaClient } from '@repo/db'
import type { ChatDiagramJob } from '@repo/domain'

import type { DiagramRenders } from './diagram-renders.ts'

// A diagram of an answer in the chat the cabinet asked for by the old job `chat.diagram`
// (docs/plan/91-chat-diagrams.md, Д3–Д5): the text of the row of the feed, drawn and kept by
// DiagramRenders like every diagram. The cabinet's server puts `diagram.draw` with the text now
// (docs/plan/113-document-diagrams.md, СД3); this job stays one release for the jobs already queued.
// A row gone or a place with no diagram is nothing to do.

export interface ChatDiagramDeps {
  db: Pick<PrismaClient, 'taskEvent'>
  renders: Pick<DiagramRenders, 'keep'>
}

/** Plain class: the stand loads it from its sources. */
export class ChatDiagram {
  readonly #deps: ChatDiagramDeps

  constructor(deps: ChatDiagramDeps) {
    this.#deps = deps
  }

  async run(job: ChatDiagramJob): Promise<void> {
    const { db, renders } = this.#deps
    const diagram = await chatDiagramSource(db, job)
    if (diagram === null) return
    const { workspaceId, engine, source } = diagram
    await renders.keep({ workspaceId, engine, source })
  }
}
