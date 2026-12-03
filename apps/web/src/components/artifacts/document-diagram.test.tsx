// @vitest-environment jsdom
import { artifactSectionText } from '@repo/doc-render/markdown'
import { artifactLimits, normalizeCommentQuote } from '@repo/domain/artifacts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { diagramPictureText } from '@/components/diagram/diagram-picture'

import { selectionQuote } from './artifact-comments'
import { documentSx, SectionText } from './artifact-document-text'
import { DocumentDiagram } from './document-diagram'

// The diagrams of a «Документ» (docs/plan/113-document-diagrams.md, СД1, СД6, СД10): a picture
// asked by the place of the section — never by its text — the line of an error with the text, code
// when the server finds none or the section has no place; a note quotes a diagram by its text.

const ARTIFACT = '019f1a21-1800-7f00-8abc-000000000001'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>'

const { diagram } = vi.hoisted(() => ({
  diagram: vi.fn(async (_input: unknown): Promise<unknown> => ({ state: 'drawing' })),
}))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    artifact: {
      diagram: {
        queryKey: (input: unknown) => [['artifact', 'diagram'], { input, type: 'query' }],
      },
    },
  }),
  useTRPCClient: () => ({
    artifact: {
      diagram: {
        query: async (input: unknown) => {
          const out = await diagram(input)
          // The server's NOT_FOUND, thrown by the query and not by the mock.
          if (out === 'NOT_FOUND') throw new Error('NOT_FOUND')
          return out
        },
      },
    },
  }),
}))

const section = [
  'Как идёт заказ:',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Заявка] --> B{Оплачен?}',
  '```',
  '',
  'В списке схема остаётся кодом:',
  '',
  '- ```plantuml',
  '  Клиент -> Магазин : Заказ',
  '  ```',
].join('\n')

const place = { artifactId: ARTIFACT, block: 'dostavka', rev: 3 }

function shown(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

beforeEach(() => diagram.mockReset())

describe('a diagram of a section (СД1, СД6)', () => {
  const text = 'flowchart LR\n  A --> B\n'
  const at = { artifactId: ARTIFACT, block: 'dostavka', index: 0, rev: 3 }

  it('shows the picture the server drew, as <img> of its SVG', async () => {
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const { container } = shown(<DocumentDiagram place={at} text={text} />)
    const img = await screen.findByRole('img', { name: diagramPictureText.documentAlt })
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(diagram).toHaveBeenCalledWith(at)
    expect(container.querySelector('pre')).toBeNull()
    expect(screen.getByRole('button', { name: diagramPictureText.svg })).toBeTruthy()
  })

  it('says it draws, then shows the line of an error with the text', async () => {
    diagram.mockResolvedValueOnce({ state: 'drawing' })
    diagram.mockResolvedValueOnce({ state: 'failed', line: 2 })
    shown(<DocumentDiagram place={at} text={text} />)
    expect(await screen.findByText(diagramPictureText.drawing)).toBeTruthy()
    expect(
      await screen.findByText('Схема не нарисована: ошибка в строке 2', {}, { timeout: 3000 }),
    ).toBeTruthy()
    expect(document.querySelector('[data-error="true"]')?.textContent).toBe('  A --> B')
  })

  it('stays code when the server finds no such diagram', async () => {
    diagram.mockResolvedValue('NOT_FOUND')
    const { container } = shown(<DocumentDiagram place={at} text={text} />)
    await waitFor(() => expect(container.querySelector('pre code')?.textContent).toBe(text))
    expect(container.querySelector('img')).toBeNull()
  })

  it('carries its text for a quote, never its buttons', async () => {
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const { container } = shown(<DocumentDiagram place={at} text={text} />)
    await screen.findByRole('img')
    const box = container.querySelector('[data-quote-text]')!
    expect(box.getAttribute('data-quote-text')).toBe(text)
    expect(box.getAttribute('contenteditable')).toBe('false')
  })
})

describe('the text of a section with its diagrams (СД1)', () => {
  it('asks for a diagram by its place, and keeps a diagram in a list code', async () => {
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const { container } = shown(<SectionText text={section} place={place} />)
    await screen.findByRole('img', { name: diagramPictureText.documentAlt })
    expect(diagram).toHaveBeenCalledTimes(1)
    expect(diagram).toHaveBeenCalledWith({ ...place, index: 0 })
    // The diagram in a list is not counted by the server: its code stays.
    const code = [...container.querySelectorAll('pre code')].map((each) => each.textContent)
    expect(code).toEqual(['Клиент -> Магазин : Заказ\n'])
    expect(container.querySelector('[data-quote-text]')?.getAttribute('data-quote-text')).toBe(
      'flowchart LR\n  A[Заявка] --> B{Оплачен?}\n',
    )
  })

  it('keeps every diagram code without a place, and asks nothing', () => {
    const { container } = shown(<SectionText text={section} />)
    expect(container.querySelectorAll('pre code')).toHaveLength(2)
    expect(container.querySelector('[data-diagram]')).toBeNull()
    expect(diagram).not.toHaveBeenCalled()
  })

  it('shows the picture of the revision before while a new one is asked', async () => {
    diagram.mockResolvedValueOnce({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = (rev: number) => (
      <QueryClientProvider client={client}>
        <SectionText text={section} place={{ ...place, rev }} />
      </QueryClientProvider>
    )
    const { rerender } = render(view(3))
    await screen.findByRole('img')
    const later = Promise.withResolvers<unknown>()
    diagram.mockReturnValueOnce(later.promise)
    rerender(view(4))
    await waitFor(() => expect(diagram).toHaveBeenCalledWith({ ...place, rev: 4, index: 0 }))
    expect(screen.getByRole('img')).toBeTruthy()
    expect(screen.queryByText(diagramPictureText.drawing)).toBeNull()
    later.resolve({ state: 'drawing' })
    expect(await screen.findByText(diagramPictureText.drawing)).toBeTruthy()
  })

  it('asks again when the check puts new text into a block at the same revision', async () => {
    // The agent's write of plan 88 takes a new revision at once; its check later puts the text in
    // without another one (Ар11): the picture of the text before must not stay.
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = (text: string) => (
      <QueryClientProvider client={client}>
        <SectionText text={text} place={place} />
      </QueryClientProvider>
    )
    const { rerender } = render(view(section))
    await screen.findByRole('img')
    expect(diagram).toHaveBeenCalledTimes(1)
    rerender(view(section.replace('A[Заявка]', 'A[Новая заявка]')))
    await waitFor(() => expect(diagram).toHaveBeenCalledTimes(2))
    expect(diagram).toHaveBeenLastCalledWith({ ...place, index: 0 })
  })
})

describe('a note on a diagram quotes its text (СД10)', () => {
  function select(from: Node, fromOffset: number, to: Node, toOffset: number) {
    const range = document.createRange()
    range.setStart(from, fromOffset)
    range.setEnd(to, toOffset)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return selection
  }

  async function sectionShown() {
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const view = shown(
      <div data-testid="root">
        <div data-quote-block="dostavka" data-quote-rev="3" style={documentSx as never}>
          <SectionText text={section} place={place} />
        </div>
      </div>,
    )
    await screen.findByRole('img')
    return view.getByTestId('root')
  }

  it('quotes the whole text of a diagram a selection touches', async () => {
    const root = await sectionShown()
    const lead = screen.getByText('Как идёт заказ:').firstChild!
    const button = screen.getByRole('button', { name: diagramPictureText.png }).firstChild!
    const quote = selectionQuote(root, select(lead, 4, button, 3))
    expect(quote).toEqual({
      kind: 'quote',
      block: 'dostavka',
      rev: 3,
      quote: 'идёт заказ: flowchart LR A[Заявка] --> B{Оплачен?}',
    })
    // The server finds it in its own text of the section.
    expect(normalizeCommentQuote(artifactSectionText(section))).toContain(quote!.quote)
  })

  /** A section whose diagram is longer than a quote may be, its text kept as the server reads it. */
  async function longShown(body: string) {
    diagram.mockResolvedValue({ state: 'drawn', svg: SVG, width: 320, height: 120 })
    const text = ['Как идёт заказ:', '', '```mermaid', body, '```'].join('\n')
    const view = shown(
      <div data-testid="root">
        <div data-quote-block="dostavka" data-quote-rev="3" style={documentSx as never}>
          <SectionText text={text} place={place} />
        </div>
      </div>,
    )
    await screen.findByRole('img')
    return { root: view.getByTestId('root'), text }
  }

  it('quotes the start of a diagram longer than a quote may be', async () => {
    const lines = Array.from({ length: 120 }, (_, at) => `  N${at}[Шаг ${at}] --> N${at + 1}`)
    const { root, text } = await longShown(['flowchart TB', ...lines].join('\n'))
    const lead = screen.getByText('Как идёт заказ:').firstChild!
    const png = screen.getByRole('button', { name: diagramPictureText.png }).firstChild!
    const quote = selectionQuote(root, select(lead, 4, png, 3))
    expect(quote).not.toBeNull()
    expect(quote!.quote.length).toBeLessThanOrEqual(artifactLimits.commentChars)
    expect(quote!.quote.startsWith('идёт заказ: flowchart TB N0[Шаг 0] --> N1')).toBe(true)
    expect(normalizeCommentQuote(artifactSectionText(text))).toContain(quote!.quote)
  })

  it('never cuts a pair of surrogates in two', async () => {
    // The quote is « » and the text of the diagram: the emoji stands across the limit.
    const head = 'flowchart LR\n  A["'
    const body = `${head}${'ж'.repeat(artifactLimits.commentChars - 2 - head.length)}🙂"] --> B`
    const { root, text } = await longShown(body)
    const svg = screen.getByRole('button', { name: diagramPictureText.svg }).firstChild!
    const png = screen.getByRole('button', { name: diagramPictureText.png }).firstChild!
    const quote = selectionQuote(root, select(svg, 2, png, 4))
    expect(quote).not.toBeNull()
    expect(quote!.quote.isWellFormed()).toBe(true)
    expect(quote!.quote.endsWith('ж')).toBe(true)
    expect(normalizeCommentQuote(artifactSectionText(text))).toContain(quote!.quote)
  })

  it('quotes the whole text of a diagram for a selection inside its picture', async () => {
    const root = await sectionShown()
    const svg = screen.getByRole('button', { name: diagramPictureText.svg }).firstChild!
    const png = screen.getByRole('button', { name: diagramPictureText.png }).firstChild!
    expect(selectionQuote(root, select(svg, 2, png, 4))?.quote).toBe(
      'flowchart LR A[Заявка] --> B{Оплачен?}',
    )
  })
})
