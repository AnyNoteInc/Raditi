import type {
  ArtifactDiagramRenderRequest,
  ArtifactDiagramRenderResponse,
} from '@repo/domain/artifacts'

/**
 * One Mermaid or PlantUML picture drawn by the browser worker (`POST /v1/diagram`). A signal — the
 * deadline of a publication (docs/plan/113-document-diagrams.md, СД8) — ends the call under way: it
 * rejects with the signal's reason, the call's own timeout still holding.
 */
export type DiagramDraw = (
  request: ArtifactDiagramRenderRequest,
  options?: { signal?: AbortSignal },
) => Promise<ArtifactDiagramRenderResponse>
