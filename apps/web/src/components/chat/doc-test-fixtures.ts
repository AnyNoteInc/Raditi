// The document of the agent the tests of its card and of its view read (docs/plan/74).

export const docId = '0199a3f2-0000-7000-8000-0000000000d1'

export const sampleDoc = (
  version: number,
  { draft = version === 0, view = 'text' as 'page' | 'text', canPublish = false } = {},
) => ({
  docId,
  title: 'Аудит скорости сайта',
  view,
  version,
  revision: 4,
  progress: { written: draft ? 2 : 3, total: 3 },
  draft,
  sections: draft
    ? [
        {
          key: 'summary',
          intent: 'Итог',
          state: 'shown',
          heading: 'Итог',
          markdown: 'Три **главные** причины.',
          rev: 2,
        },
        {
          key: 'method',
          intent: 'Как мерили',
          state: 'unchecked',
          heading: null,
          markdown: null,
          rev: 1,
        },
        {
          key: 'sources',
          intent: 'Источники',
          state: 'pending',
          heading: null,
          markdown: null,
          rev: 0,
        },
      ]
    : [
        {
          key: 'summary',
          intent: 'Итог',
          state: 'shown',
          heading: 'Итог',
          markdown: 'Три **главные** причины.',
          rev: 2,
        },
        {
          key: 'method',
          intent: 'Как мерили',
          state: 'shown',
          heading: 'Как мерили',
          markdown: 'Пять замеров.',
          rev: 2,
        },
        {
          key: 'sources',
          intent: 'Источники',
          state: 'shown',
          heading: 'Источники',
          markdown: 'PageSpeed.',
          rev: 2,
        },
      ],
  page: null,
  canPublish,
})

type Call = (input: { docId: string }) => unknown

export const trpcMock = (fns: {
  readDoc: Call
  readPage?: Call
  publishDoc?: Call
  readVersions?: Call
  readVersion?: Call
  /** The picture of a diagram of a section (docs/plan/113-document-diagrams.md, СД9). */
  readDiagram?: (input: unknown) => unknown
}) => ({
  useTRPCClient: () => ({
    artifact: {
      diagram: {
        query: async (input: unknown) => fns.readDiagram?.(input) ?? { state: 'drawing' },
      },
    },
  }),
  useTRPC: () => ({
    artifact: {
      diagram: {
        queryKey: (input: unknown) => ['artifact', 'diagram', input],
      },
    },
    pages: {
      doc: {
        queryKey: (input: { docId: string }) => ['pages', 'doc', input.docId],
        queryOptions: (input: { docId: string }) => ({
          queryKey: ['pages', 'doc', input.docId],
          queryFn: () => fns.readDoc(input),
        }),
      },
      docPage: {
        queryOptions: (input: { docId: string; version?: number }) => ({
          queryKey: ['pages', 'docPage', input.docId, input.version],
          queryFn: () => fns.readPage?.(input) ?? null,
        }),
      },
      docVersions: {
        queryKey: (input: { docId: string }) => ['pages', 'docVersions', input.docId],
        queryOptions: (input: { docId: string }) => ({
          queryKey: ['pages', 'docVersions', input.docId],
          queryFn: () => fns.readVersions?.(input) ?? [],
        }),
      },
      docVersion: {
        queryOptions: (input: { docId: string; version: number }) => ({
          queryKey: ['pages', 'docVersion', input.docId, input.version],
          queryFn: () => fns.readVersion?.(input) ?? null,
        }),
      },
      publishDoc: {
        mutationOptions: () => ({
          mutationFn: (input: { docId: string }) => fns.publishDoc?.(input),
        }),
      },
      list: { queryKey: () => ['pages', 'list'] },
    },
  }),
})
