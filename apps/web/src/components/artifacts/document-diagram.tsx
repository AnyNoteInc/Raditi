'use client'

import Box from '@mui/material/Box'
import type { DiagramRender } from '@repo/doc-render/markdown'
import { artifactDiagramPlaceSchema, type ArtifactDiagramPlace } from '@repo/domain/artifacts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { diagramPictureText } from '@/components/diagram/diagram-picture'
import {
  DiagramShown,
  diagramQuery,
  latestDiagramView,
  placedDiagrams,
} from '@/components/diagram/diagram-shown'
import { useTRPC, useTRPCClient } from '@/trpc/client'

// A diagram of a section of a «Документ» (docs/plan/113-document-diagrams.md, СД1, СД6, СД10): the
// cabinet names the artifact, the block, the order of the diagram in it and the revision it shows
// (a key of its cache only); the server reads the checked text and answers with the picture core
// drew. A refusal — no access, no such block or diagram — keeps the block code.

/** A current section as the cabinet shows it: its diagrams are asked by this place. */
export interface SectionPlace {
  artifactId: string
  block: string
  rev: number
}

export function DocumentDiagram({ place, text }: { place: ArtifactDiagramPlace; text: string }) {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queries = useQueryClient()
  const { artifactId, block, index } = place
  // The text shown is part of the key, beside the block's revision: the check of an agent's write
  // puts its text into the block at the revision of the write (plan 88, Ар11), so the revision
  // alone would keep the picture of the text before it. The server still reads its own text (СД6).
  const queryKey = [...trpc.artifact.diagram.queryKey(place), { text }] as const
  const picture = useQuery({
    queryKey,
    queryFn: () => client.artifact.diagram.query(place),
    ...diagramQuery,
    // The same place at the revision before, until this one answers: a write does not flash
    // «Рисуем схему…» over the pictures a section already has.
    placeholderData: () =>
      latestDiagramView(queries, trpc.artifact.diagram.queryKey({ artifactId, block, index })),
  })
  return (
    // A note quotes the diagram by its text, as the server's text of the section has it (СД10);
    // the picture is no text to edit.
    <Box data-quote-text={text} data-document-diagram="" contentEditable={false}>
      <DiagramShown
        data={picture.data}
        isError={picture.isError}
        polls={queries.getQueryState(queryKey)?.dataUpdateCount ?? 0}
        text={text}
        fallback={
          <pre>
            <code>{text}</code>
          </pre>
        }
        alt={diagramPictureText.documentAlt}
        fileTitle={diagramPictureText.fileName}
      />
    </Box>
  )
}

/**
 * The pictures of the diagrams of a section by its place (СД1); none without a place — the by-hand
 * preview, the history, a text not yet checked: every diagram stays code.
 */
export function useSectionDiagram(
  text: string,
  place: SectionPlace | undefined,
): DiagramRender | undefined {
  const artifactId = place?.artifactId
  const block = place?.block
  const rev = place?.rev
  return useMemo(() => {
    if (artifactId === undefined || block === undefined || rev === undefined) return undefined
    return placedDiagrams(text, (index, source) => {
      const named = artifactDiagramPlaceSchema.safeParse({ artifactId, block, index, rev })
      return named.success ? <DocumentDiagram place={named.data} text={source} /> : null
    })
  }, [text, artifactId, block, rev])
}
