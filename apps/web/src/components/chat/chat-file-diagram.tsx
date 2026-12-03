'use client'

import type { DiagramRender } from '@repo/doc-render/markdown'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { diagramPictureText } from '@/components/diagram/diagram-picture'
import { DiagramShown, diagramQuery, placedDiagrams } from '@/components/diagram/diagram-shown'
import { useTRPC } from '@/trpc/client'

// A diagram of a `.md` file of a chat (docs/plan/113-document-diagrams.md, СД1, СД6): the cabinet
// names the chat, the file and the order of the diagram in the text `document.text` gave; the server
// reads the file itself — by the access to the chat — and answers with the picture core drew. A file
// never changes, so its place is its key. A refusal keeps the block code.

interface FilePlace {
  taskId: string
  fileId: string
  index: number
}

export function ChatFileDiagram({ place, text }: { place: FilePlace; text: string }) {
  const trpc = useTRPC()
  const queries = useQueryClient()
  const options = trpc.document.diagram.queryOptions(place)
  const picture = useQuery({ ...options, ...diagramQuery })
  return (
    <DiagramShown
      data={picture.data}
      isError={picture.isError}
      polls={queries.getQueryState(options.queryKey)?.dataUpdateCount ?? 0}
      text={text}
      fallback={
        <pre>
          <code>{text}</code>
        </pre>
      }
      alt={diagramPictureText.documentAlt}
      fileTitle={diagramPictureText.fileName}
    />
  )
}

/** The pictures of the diagrams of a `.md` file of the chat, by its text as `document.text` gave it. */
export function useChatFileDiagram(
  text: string | null,
  file: { taskId: string; fileId: string },
): DiagramRender | undefined {
  const { taskId, fileId } = file
  return useMemo(
    () =>
      text === null
        ? undefined
        : placedDiagrams(text, (index, source) => (
            <ChatFileDiagram place={{ taskId, fileId, index }} text={source} />
          )),
    [text, taskId, fileId],
  )
}
