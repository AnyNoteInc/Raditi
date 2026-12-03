import { Buffer } from 'node:buffer'

import { cleanDiagramSvg } from '@repo/browser-providers/render'
import { DomainError } from '@repo/domain'
import {
  artifactRenderLimits,
  diagramErrorLine,
  diagramPngLimits,
  diagramSourceFor,
  type ArtifactDiagramRenderRequest,
  type ArtifactDiagramRenderResponse,
  type DiagramPngRequest,
  type DiagramPngResponse,
} from '@repo/domain/artifacts'

import type { RenderPool } from './render-pool.ts'

// The diagrams of chat answers (docs/plan/91-chat-diagrams.md, Д2; spike 7 of plan 88; the «Схема»
// artifact was removed in plan 93, АТ3): the text normalised, drawn by Mermaid or PlantUML on the
// page of its workspace and engine in the render pool, cleaned for `<img>`, at most 512 KiB; and the
// PNG of a kept picture for Telegram (docs/plan/113-document-diagrams.md, СД15). Plain class: the
// stand loads it from its sources.

/** The author's line of an error: the engine counts the lines the platform added. */
function authorLine(line: number | null, added: number): number | null {
  return line !== null && line - added > 0 ? line - added : null
}

export class DiagramService {
  readonly #pool: Pick<RenderPool, 'run'>

  constructor(pool: Pick<RenderPool, 'run'>) {
    this.#pool = pool
  }

  async render(request: ArtifactDiagramRenderRequest): Promise<ArtifactDiagramRenderResponse> {
    const engine = request.engine ?? 'mermaid'
    const { text: source, addedLines, empty } = diagramSourceFor(engine, request.source)
    if (empty) return { ok: false, reason: 'parse', line: null, message: 'The diagram is empty' }
    const raw = await this.#pool.run((renderer) =>
      renderer.diagram({ workspaceId: request.workspaceId, source, engine }),
    )
    if (!raw.ok)
      return {
        ok: false,
        reason: raw.reason,
        line: raw.reason === 'parse' ? authorLine(diagramErrorLine(raw.message), addedLines) : null,
        message: raw.message.slice(0, 300),
      }
    const clean = cleanDiagramSvg(raw.svg)
    if (clean === null)
      return { ok: false, reason: 'render', line: null, message: 'The engine drew no picture' }
    if (Buffer.byteLength(clean.svg) > artifactRenderLimits.diagramSvgBytes)
      return {
        ok: false,
        reason: 'too_large',
        line: null,
        message: 'The picture is over 512 KiB: split the diagram',
      }
    return { ok: true, svg: clean.svg, width: clean.width, height: clean.height, type: raw.type }
  }

  /**
   * The PNG of a kept clean SVG (СД15), on a renderer of the pool. A PNG past what the answer and
   * Telegram take is RENDER_TOO_LARGE: drawing it again gives the same.
   */
  async png(request: DiagramPngRequest): Promise<DiagramPngResponse> {
    const raw = await this.#pool.run((renderer) =>
      renderer.diagramPng({ svg: request.svg, width: request.width, height: request.height }),
    )
    if (!raw.ok)
      throw raw.reason === 'timeout'
        ? new DomainError('RENDER_TIMEOUT', 'The PNG took longer than 10 s', 504)
        : new DomainError('RENDER_UNAVAILABLE', 'The renderer drew no PNG', 503)
    const png = Buffer.from(raw.png).toString('base64')
    if (png.length > diagramPngLimits.base64Chars)
      throw new DomainError('RENDER_TOO_LARGE', 'The PNG is over 10 MB', 422)
    return { png, width: raw.width, height: raw.height }
  }
}
