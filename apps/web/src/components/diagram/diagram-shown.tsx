'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { DiagramRender } from '@repo/doc-render/markdown'
import {
  artifactDiagramPlaceSchema,
  diagramErrorRu,
  messageDiagrams,
  type DiagramView,
} from '@repo/domain/artifacts'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { ReactElement, ReactNode } from 'react'

import {
  DIAGRAM_FAST_POLLS,
  DiagramDrawing,
  DiagramImage,
  DiagramText,
  diagramPictureText,
  diagramPollDelay,
} from './diagram-picture'

// A diagram the server draws, wherever the cabinet shows one (docs/plan/91-chat-diagrams.md, Д1;
// docs/plan/113-document-diagrams.md, СД1): an answer of the chat, a section of a «Документ», a
// `.md` file of a chat. Each names its place and asks the server; this is what it then shows —
// «Рисуем схему…», after a minute the text until the picture comes, the line of an error with the
// text, the picture; a diagram the server cannot find stays code.

/**
 * What every ask for a picture shares: an answer is kept for good, a refusal is not asked again,
 * and while core draws the cabinet asks again by `diagramPollDelay`.
 */
export const diagramQuery = {
  staleTime: Infinity,
  retry: false,
  refetchInterval: (query: {
    state: { data: DiagramView | undefined; dataUpdateCount: number }
  }) =>
    query.state.data?.state === 'drawing' ? diagramPollDelay(query.state.dataUpdateCount) : false,
} as const

/**
 * The latest answer of the cache among the keys `partial` matches — the same place at another
 * revision: shown while the new revision is asked, so a write of a section does not flash
 * «Рисуем схему…» over every picture it already has (docs/plan/113-document-diagrams.md, СД9).
 */
export function latestDiagramView(
  queries: QueryClient,
  partial: QueryKey,
): DiagramView | undefined {
  let latest: { at: number; view: DiagramView } | null = null
  for (const query of queries.getQueryCache().findAll({ queryKey: partial })) {
    const view = query.state.data as DiagramView | undefined
    if (view !== undefined && (latest === null || query.state.dataUpdatedAt > latest.at))
      latest = { at: query.state.dataUpdatedAt, view }
  }
  return latest?.view
}

/**
 * The picture of each diagram of a text by its place (plan 91, Д4; plan 113, СД1): the order of the
 * block among `messageDiagrams` of the very text the server reads. A block the server would not
 * count — in a list or a quote, past the last place it takes — stays code (null).
 */
export function placedDiagrams(
  text: string,
  show: (index: number, source: string) => ReactElement | null,
): DiagramRender {
  const diagrams = messageDiagrams(text)
  return ({ engine, source }) => {
    // A fenced block keeps the line ends of its text, `messageDiagrams` makes them `\n`: a `.md`
    // file with CRLF lines is a picture here as it is on its published page (СД1).
    const body = source.replace(/\r\n?/g, '\n').trimEnd()
    const index = diagrams.findIndex(
      (diagram) => diagram.engine === engine && diagram.source.trimEnd() === body,
    )
    if (index < 0 || !artifactDiagramPlaceSchema.shape.index.safeParse(index).success) return null
    return show(index, source)
  }
}

/** The state of a picture as the cabinet shows it. */
export function DiagramShown({
  data,
  isError,
  polls,
  text,
  fallback,
  alt,
  fileTitle,
  slow = diagramPictureText.slow,
  drawnProps,
}: {
  /** The server's answer; none yet — it is asked. */
  data: DiagramView | undefined
  /** The server found no such diagram, or could not be asked: the code. */
  isError: boolean
  /** The answers of «drawing» so far: after the fast ones, the text is shown while it draws. */
  polls: number
  /** The text of the diagram, its last newline included or not. */
  text: string
  /** The diagram as code: the chat's block, or the plain block of a document. */
  fallback: ReactNode
  alt: string
  /** The name of the downloaded files, without the extension. */
  fileTitle: string
  slow?: string
  /** Attributes of the box of a drawn picture: the chat marks its own. */
  drawnProps?: Record<`data-${string}`, string>
}) {
  if (isError) return <>{fallback}</>
  const body = text.replace(/\n$/, '')
  if (!data || data.state === 'drawing') {
    if (data && polls >= DIAGRAM_FAST_POLLS)
      return (
        <Box>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {slow}
          </Typography>
          {fallback}
        </Box>
      )
    return (
      <Box sx={{ my: 1.5 }}>
        <DiagramDrawing />
      </Box>
    )
  }
  if (data.state === 'failed')
    return (
      <Box sx={{ my: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Alert severity="warning">{diagramErrorRu(data.line)}</Alert>
        <DiagramText text={body} line={data.line} />
      </Box>
    )
  return (
    <Box {...drawnProps} sx={{ my: 1.5 }}>
      <DiagramImage
        svg={data.svg}
        width={data.width}
        height={data.height}
        alt={alt}
        fileTitle={fileTitle}
        text={body}
      />
    </Box>
  )
}
