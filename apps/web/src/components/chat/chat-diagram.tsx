'use client'

import type { ChatDiagramJob } from '@repo/domain'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { DiagramShown, diagramQuery } from '@/components/diagram/diagram-shown'
import { useTRPC } from '@/trpc/client'

import { chatDiagramText } from './chat-texts'
import { CodeBlock } from './code-block'

// A diagram in an answer of the agent (docs/plan/91-chat-diagrams.md, Д1): the picture the server
// drew of the text — Mermaid or PlantUML in the render pool, an SVG cleaned by DOMPurify, shown as
// `<img>`; no engine runs in the cabinet. The chat names the row and the place of the diagram, the
// server reads its text. While it draws — «Рисуем схему…», after a minute its text until the
// picture comes (`diagramPollDelay`); a text that did not parse shows its line and the text; a
// diagram the server cannot find stays code. The states are the shared `DiagramShown`.

export function ChatDiagram({
  place,
  language,
  text,
}: {
  place: ChatDiagramJob
  language: string
  text: string
}) {
  const trpc = useTRPC()
  const queries = useQueryClient()
  const options = trpc.task.diagram.queryOptions(place)
  const picture = useQuery({ ...options, ...diagramQuery })
  return (
    <DiagramShown
      data={picture.data}
      isError={picture.isError}
      polls={queries.getQueryState(options.queryKey)?.dataUpdateCount ?? 0}
      text={text}
      fallback={<CodeBlock language={language} text={text} />}
      alt={chatDiagramText.alt}
      fileTitle={chatDiagramText.fileName}
      slow={chatDiagramText.slow}
      drawnProps={{ 'data-chat-diagram': '' }}
    />
  )
}
