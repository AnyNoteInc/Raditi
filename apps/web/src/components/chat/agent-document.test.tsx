// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  agentDocEntry,
  agentDocOfEntry,
  agentDocumentIdsOf,
  AgentDocumentView,
  DocRevisions,
  docRevisionsOf,
  framedPage,
  pagePollDelay,
  useAgentDocumentArrivals,
} from './agent-document'
import { docId, sampleDoc } from './doc-test-fixtures'

const { readDoc, readPage, publishDoc, readDiagram, readVersions, readVersion } = vi.hoisted(
  () => ({
    readDoc: vi.fn(),
    readPage: vi.fn(),
    publishDoc: vi.fn(),
    readDiagram: vi.fn(),
    readVersions: vi.fn(),
    readVersion: vi.fn(),
  }),
)

vi.mock('@/trpc/client', async () =>
  (await import('./doc-test-fixtures')).trpcMock({
    readDoc,
    readPage,
    publishDoc,
    readDiagram,
    readVersions,
    readVersion,
  }),
)

const viewOf = (
  client: QueryClient,
  revisions: ReadonlyMap<string, number>,
  props: { onFullscreen?: (on: boolean) => void } = {},
) => (
  <QueryClientProvider client={client}>
    <DocRevisions.Provider value={revisions}>
      <AgentDocumentView docId={docId} {...props} />
    </DocRevisions.Provider>
  </QueryClientProvider>
)

function show(props: { onFullscreen?: (on: boolean) => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(viewOf(client, new Map(), props))
}

beforeEach(() => vi.clearAllMocks())

describe('a document of the agent in the tab «Документы» (plan 74)', () => {
  it('shows the sections as they come: checked ones in full, the next marked, the rest quiet', async () => {
    readDoc.mockResolvedValue(sampleDoc(0))
    show()
    const view = await screen.findByLabelText('Документ «Аудит скорости сайта»')
    expect(
      within(view).getByRole('heading', { level: 1, name: 'Аудит скорости сайта' }),
    ).toBeTruthy()
    expect(within(view).getByRole('heading', { level: 2, name: 'Итог' })).toBeTruthy()
    expect(within(view).getByText('главные')).toBeTruthy()
    expect(within(view).getByText('Проверяем раздел…')).toBeTruthy()
    expect(within(view).getByText('Пишется')).toBeTruthy()
    expect(within(view).getByRole('status').textContent).toBe('Пишется · 2 из 3')
    expect(within(view).getByRole('progressbar', { name: 'Разделы: 2 из 3' })).toBeTruthy()
    // No version yet: nothing to download or publish.
    expect(within(view).queryByRole('link', { name: /Скачать/ })).toBeNull()
  })

  it('shows a finished text document as text, with «Скачать .md»', async () => {
    readDoc.mockResolvedValue(sampleDoc(2))
    show()
    const download = await screen.findByRole('link', { name: 'Скачать .md' })
    expect(download.getAttribute('href')).toBe(`/api/documents/${docId}/markdown`)
    expect(screen.getByRole('status').textContent).toBe('v2')
    expect(screen.getByRole('heading', { level: 2, name: 'Как мерили' })).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(readPage).not.toHaveBeenCalled()
  })

  it('shows a finished page as its page to read, framed without scripts', async () => {
    readDoc.mockResolvedValue(sampleDoc(1, { view: 'page' }))
    readPage.mockResolvedValue({ html: '<!doctype html><title>Аудит</title>', version: 1 })
    show()
    const frame = await screen.findByTitle('Документ «Аудит скорости сайта»')
    expect(frame.getAttribute('srcdoc')).toBe('<!doctype html><title>Аудит</title>')
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
    expect(screen.getByRole('link', { name: 'Скачать .html' })).toBeTruthy()
  })

  it('keeps showing the sections while a finished document is changed again', async () => {
    readDoc.mockResolvedValue(sampleDoc(1, { view: 'page', draft: true }))
    show()
    await screen.findByText('Пишется')
    expect(screen.queryByTitle('Документ «Аудит скорости сайта»')).toBeNull()
    expect(screen.getByRole('link', { name: 'Скачать .html' })).toBeTruthy()
  })

  it('publishes a version by link to its owner (Ст25) and goes full screen', async () => {
    readDoc.mockResolvedValue(sampleDoc(2, { canPublish: true }))
    publishDoc.mockResolvedValue({
      pageId: '0199a3f2-0000-7000-8000-0000000000e1',
      url: 'https://abcdefghijklmnopqrstuvwxyz.pages.raditi.ru/',
      version: 1,
    })
    const onFullscreen = vi.fn()
    show({ onFullscreen })
    fireEvent.click(await screen.findByRole('button', { name: 'На весь экран' }))
    expect(onFullscreen).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать по ссылке' }))
    const dialog = await screen.findByRole('dialog', { name: 'Страница опубликована' })
    expect(publishDoc).toHaveBeenCalledWith({ docId })
    expect(
      within(dialog).getByRole('link', {
        name: 'https://abcdefghijklmnopqrstuvwxyz.pages.raditi.ru/',
      }),
    ).toBeTruthy()
  })

  it('says a published page still waits for some of its diagrams (docs/plan/113, СД8)', async () => {
    readDoc.mockResolvedValue(sampleDoc(2, { canPublish: true }))
    publishDoc.mockResolvedValue({
      pageId: '0199a3f2-0000-7000-8000-0000000000e1',
      url: 'https://abcdefghijklmnopqrstuvwxyz.pages.raditi.ru/',
      version: 1,
      diagramsPending: 2,
    })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Опубликовать по ссылке' }))
    const dialog = await screen.findByRole('dialog', { name: 'Страница опубликована' })
    expect(
      within(dialog).getByText(
        'Часть схем ещё рисуется — на странице они пока текстом. Опубликуйте ещё раз через минуту.',
      ),
    ).toBeTruthy()
  })

  it('offers no publication to a member', async () => {
    readDoc.mockResolvedValue(sampleDoc(2))
    show()
    await screen.findByRole('link', { name: 'Скачать .md' })
    expect(screen.queryByRole('button', { name: 'Опубликовать по ссылке' })).toBeNull()
  })
})

describe('the diagrams of a document of the agent (docs/plan/113-document-diagrams.md, СД9)', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>'
  const withDiagram = (version: number, options: Parameters<typeof sampleDoc>[1] = {}) => {
    const doc = sampleDoc(version, options)
    return {
      ...doc,
      sections: doc.sections.map((section) =>
        section.key === 'summary'
          ? { ...section, markdown: 'Как мерили:\n\n```mermaid\nflowchart LR\n  A --> B\n```' }
          : section,
      ),
    }
  }

  it('draws a diagram of a section as it comes, asked by the place of the section', async () => {
    readDoc.mockResolvedValue(withDiagram(0))
    readDiagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    show()
    expect(await screen.findByRole('img', { name: 'Схема из документа' })).toBeTruthy()
    // By the block's own revision, not the document's (СД9).
    expect(readDiagram).toHaveBeenCalledWith({
      artifactId: docId,
      block: 'summary',
      rev: 2,
      index: 0,
    })
  })

  it('keeps the pictures of a section while another section is written', async () => {
    readDoc.mockResolvedValue(withDiagram(0))
    readDiagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { rerender } = render(viewOf(client, new Map()))
    const img = await screen.findByRole('img', { name: 'Схема из документа' })
    // The next section is checked: the document has a new revision, the section with the diagram
    // keeps its own.
    const next = withDiagram(0)
    readDoc.mockResolvedValue({
      ...next,
      revision: 5,
      sections: next.sections.map((section) =>
        section.key === 'method'
          ? { ...section, state: 'shown', heading: 'Как мерили', markdown: 'Пять замеров.', rev: 2 }
          : section,
      ),
    })
    rerender(viewOf(client, new Map([[docId, 5]])))
    expect(await screen.findByText('Пять замеров.')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Схема из документа' })).toBe(img)
    expect(readDiagram).toHaveBeenCalledTimes(1)
  })

  it('draws the diagrams of a finished text version by the place of each section', async () => {
    readDoc.mockResolvedValue(withDiagram(2))
    readDiagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const { container } = show()
    expect(await screen.findByRole('img', { name: 'Схема из документа' })).toBeTruthy()
    expect(readDiagram).toHaveBeenCalledWith({
      artifactId: docId,
      block: 'summary',
      rev: 2,
      index: 0,
    })
    expect(container.querySelector('pre code')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Аудит скорости сайта' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Как мерили' })).toBeTruthy()
  })

  it('keeps the diagrams of an earlier version shown as text code', async () => {
    readDoc.mockResolvedValue(withDiagram(2))
    readDiagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    readVersions.mockResolvedValue([
      { no: 1, kept: true },
      { no: 2, kept: true },
    ])
    readVersion.mockResolvedValue({
      version: 1,
      markdown: '# Аудит\n\n```mermaid\nflowchart LR\n  A --> C\n```',
      html: null,
      diagramsPending: 0,
    })
    const { container } = show()
    await screen.findByRole('img', { name: 'Схема из документа' })
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Версия документа' }))
    fireEvent.click(await screen.findByRole('option', { name: 'v1' }))
    await waitFor(() =>
      expect(container.querySelector('pre code')?.textContent).toBe('flowchart LR\n  A --> C\n'),
    )
    expect(screen.queryByRole('img', { name: 'Схема из документа' })).toBeNull()
    expect(readDiagram).toHaveBeenCalledTimes(1)
  })

  it('keeps the page in its frame while its pictures come, and frames it once all are on it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      readDoc.mockResolvedValue(sampleDoc(1, { view: 'page' }))
      readPage
        .mockResolvedValueOnce({
          html: '<pre>код</pre><pre>код</pre>',
          version: 1,
          diagramsPending: 2,
        })
        .mockResolvedValueOnce({
          html: '<figure data-diagram></figure><pre>код</pre>',
          version: 1,
          diagramsPending: 1,
        })
        .mockResolvedValue({
          html: '<figure data-diagram></figure><figure data-diagram></figure>',
          version: 1,
          diagramsPending: 0,
        })
      show()
      const frame = await screen.findByTitle('Документ «Аудит скорости сайта»')
      expect(frame.getAttribute('srcdoc')).toBe('<pre>код</pre><pre>код</pre>')
      // One picture came: the reader keeps their place, the frame its page.
      await act(() => vi.advanceTimersByTimeAsync(5100))
      await waitFor(() => expect(readPage).toHaveBeenCalledTimes(2))
      expect(screen.getByTitle('Документ «Аудит скорости сайта»')).toBe(frame)
      expect(frame.getAttribute('srcdoc')).toBe('<pre>код</pre><pre>код</pre>')
      // Every picture is on it: the frame shows it, and no more asks come.
      await act(() => vi.advanceTimersByTimeAsync(5100))
      await waitFor(() =>
        expect(screen.getByTitle('Документ «Аудит скорости сайта»').getAttribute('srcdoc')).toBe(
          '<figure data-diagram></figure><figure data-diagram></figure>',
        ),
      )
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      expect(readPage).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a page whose last pictures never come (СД9)', () => {
  it('frames the pictures that came once the asks are over, though the last answers were the same', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      readDoc.mockResolvedValue(sampleDoc(1, { view: 'page' }))
      const partly = {
        html: '<figure data-diagram></figure><pre>код</pre>',
        version: 1,
        diagramsPending: 1,
      }
      readPage
        .mockResolvedValueOnce({
          html: '<pre>код</pre><pre>код</pre>',
          version: 1,
          diagramsPending: 2,
        })
        // The second picture is never drawn: every answer after the first is this same page.
        .mockImplementation(() => Promise.resolve({ ...partly }))
      show()
      const frame = await screen.findByTitle('Документ «Аудит скорости сайта»')
      expect(frame.getAttribute('srcdoc')).toBe('<pre>код</pre><pre>код</pre>')
      for (let poll = 1; pagePollDelay(poll) !== false; poll += 1) {
        await act(() => vi.advanceTimersByTimeAsync(pagePollDelay(poll) as number))
        await waitFor(() => expect(readPage).toHaveBeenCalledTimes(poll + 1))
      }
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      await waitFor(() =>
        expect(screen.getByTitle('Документ «Аудит скорости сайта»').getAttribute('srcdoc')).toBe(
          partly.html,
        ),
      )
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the page a frame shows while its pictures come (СД9)', () => {
  const page = (
    version: number,
    diagramsPending: number,
    html = `${version}:${diagramsPending}`,
  ) => ({
    version,
    html,
    diagramsPending,
  })

  it('shows the first answer, and keeps it while more pictures come', () => {
    const first = page(1, 3)
    expect(framedPage(undefined, first, true)).toBe(first)
    expect(framedPage(first, page(1, 2), true)).toBe(first)
  })

  it('takes the latest once every picture is on it, the asks are over or the version changed', () => {
    const first = page(1, 3)
    const done = page(1, 0)
    expect(framedPage(first, done, false)).toBe(done)
    const last = page(1, 1)
    expect(framedPage(first, last, false)).toBe(last)
    const next = page(2, 2)
    expect(framedPage(first, next, true)).toBe(next)
    expect(framedPage(first, undefined, true)).toBeUndefined()
  })
})

describe('the pace of asking for a page that waits for pictures (СД9)', () => {
  it('asks every 5 s for a minute, then every 30 s for half an hour, then stops', () => {
    expect(pagePollDelay(0)).toBe(5_000)
    expect(pagePollDelay(11)).toBe(5_000)
    expect(pagePollDelay(12)).toBe(30_000)
    expect(pagePollDelay(71)).toBe(30_000)
    expect(pagePollDelay(72)).toBe(false)
  })
})

describe('the documents of the agent in the rows of the chat', () => {
  it('lists each document once, oldest first, and names it in the tab’s history', () => {
    expect(
      agentDocumentIdsOf([
        { type: 'feed.doc', docId: 'a' },
        { type: 'feed.request' },
        { type: 'feed.doc', docId: 'b' },
        { type: 'feed.doc', docId: 'a' },
      ]),
    ).toEqual(['a', 'b'])
    // The artifacts of plan 88 (Ар46): a document by its row after the answer or the signal of a
    // turn under way; an artifact not shown as Markdown is not a document of the tab.
    expect(
      agentDocumentIdsOf([
        { type: 'feed.doc', docId: 'a' },
        { type: 'feed.doc_touch', docId: 'c' },
        { type: 'feed.artifact', artifactId: 'd', kind: 'document' },
        { type: 'feed.artifact', artifactId: 'e', kind: 'canvas' },
        { type: 'feed.artifact', artifactId: 'c', kind: 'document' },
      ]),
    ).toEqual(['a', 'c', 'd'])
    expect(agentDocOfEntry(agentDocEntry('a'))).toBe('a')
    expect(agentDocOfEntry('report.md')).toBeNull()
  })

  it('keeps the latest revision of every document of the feed', () => {
    expect(
      docRevisionsOf([
        { type: 'feed.doc_touch', docId: 'a', revision: 2 },
        { type: 'feed.doc_touch', docId: 'a', revision: 5 },
        { type: 'feed.doc_touch', docId: 'b', revision: 1 },
        { type: 'feed.request' },
      ]),
    ).toEqual(
      new Map([
        ['a', 5],
        ['b', 1],
      ]),
    )
  })

  it('tells a document begun while the client looks, never one of the history', () => {
    const onArrive = vi.fn()
    const { rerender } = renderHook(
      ({ ids, ready }: { ids: string[]; ready: boolean }) =>
        useAgentDocumentArrivals(ids, ready, onArrive),
      { initialProps: { ids: ['a'], ready: false } },
    )
    rerender({ ids: ['a'], ready: true })
    expect(onArrive).not.toHaveBeenCalled()
    rerender({ ids: ['a', 'b'], ready: true })
    expect(onArrive).toHaveBeenCalledExactlyOnceWith('b')
    rerender({ ids: ['a', 'b'], ready: true })
    expect(onArrive).toHaveBeenCalledTimes(1)
  })
})
