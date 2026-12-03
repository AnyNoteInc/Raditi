// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FeedRow } from './chat-types'
import { FeedList } from './feed-list'
import { feedReducer, initialFeedState, type FeedHeadState } from './feed-state'
import { feedAnswer } from './testing'

// The agent's questions and its message in a question about the browser are its Markdown, as its
// answer (docs/plan/113-document-diagrams.md, СД13): a diagram of the intro is asked by the row and
// its place, never by the text; a question of the list has no place, and its diagram stays code.

const TASK = '0199a3f2-5d1c-7b3e-9c41-2f6a8d0e4b17'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>'

const { diagram } = vi.hoisted(() => ({
  diagram: vi.fn(async (_input: unknown): Promise<unknown> => ({ state: 'drawing' })),
}))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    task: {
      diagram: {
        queryOptions: (input: unknown) => ({
          queryKey: ['task.diagram', input],
          queryFn: () => diagram(input),
        }),
      },
    },
  }),
  useTRPCClient: () => ({}),
}))

const flowchart = ['```mermaid', 'flowchart LR', '  A[Заявка] --> B{Оплачено?}', '```'].join('\n')

function headOf(patch: Parameters<typeof feedAnswer>[0]): FeedHeadState {
  const head = feedReducer(initialFeedState, {
    type: 'answer',
    answer: feedAnswer(patch),
    after: '0',
  }).head
  if (head === null) throw new Error('no head')
  return head
}

function question(intro: string, questions: string[]): FeedRow {
  return {
    id: '42',
    at: '2026-12-03T09:00:00.000Z',
    type: 'feed.question',
    kind: 'agent',
    turn: 1,
    intro,
    questions: questions.map((text) => ({ text, options: [] })),
  }
}

/** `taskId` null: the feed stands outside a chat, with no place for a diagram. */
function showFeed(row: FeedRow, taskId: string | null = TASK) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <FeedList
        head={headOf({ status: 'awaiting_user' })}
        rows={[row]}
        openQuestionId={row.id}
        actions={{ onStop: vi.fn(), busy: false, ...(taskId ? { taskId } : {}) }}
      />
    </QueryClientProvider>,
  )
  return screen.getByRole('list', { name: 'Сообщения чата' })
}

describe('the words of the agent in its question (plan 113, СД13)', () => {
  beforeEach(() => {
    diagram.mockReset()
    diagram.mockImplementation(async () => ({ state: 'drawing' }))
  })

  it('sets the intro as Markdown: a table, emphasis and a list', () => {
    const intro = [
      'Сравните **два** тарифа:',
      '',
      '| Тариф | Цена |',
      '| --- | ---: |',
      '| Старт | 990 ₽ |',
      '',
      '- первый',
      '- второй',
    ].join('\n')
    const feed = showFeed(question(intro, ['Какой выбрать?']))
    const table = within(feed).getByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Тариф' })).toBeTruthy()
    expect(within(table).getByRole('cell', { name: '990 ₽' })).toBeTruthy()
    expect(feed.querySelector('strong')?.textContent).toBe('два')
    expect(feed.textContent).not.toContain('**')
    expect(feed.textContent).not.toContain('| Тариф |')
    expect(within(feed).getByText('Какой выбрать?')).toBeTruthy()
  })

  it('asks the server for a diagram of the intro by the row and its place', async () => {
    diagram.mockImplementation(async () => ({ state: 'drawn', svg: SVG, width: 320, height: 120 }))
    const feed = showFeed(question(`Вот как идёт заказ:\n\n${flowchart}`, ['Так верно?']))
    await waitFor(() => expect(feed.querySelectorAll('[data-chat-diagram] img')).toHaveLength(1))
    expect(diagram).toHaveBeenCalledExactlyOnceWith({ taskId: TASK, row: '42', index: 0 })
    expect(feed.querySelector('pre')).toBeNull()
  })

  it('keeps a diagram of the intro code without the place of the chat', () => {
    const feed = showFeed(question(`Вот схема:\n\n${flowchart}`, ['Так верно?']), null)
    expect(feed.querySelector('pre')?.textContent).toContain('flowchart LR')
    expect(diagram).not.toHaveBeenCalled()
  })

  it('sets each question as Markdown, its diagram code: a question has no place', () => {
    const feed = showFeed(
      question('Уточните, пожалуйста.', [
        'Цена **за килограмм** или за штуку?',
        `Схема заказа такая?\n\n${flowchart}`,
      ]),
    )
    // The items of the card's own list, not the rows of the feed.
    const asked = [...feed.querySelectorAll('li ol > li')]
    expect(asked).toHaveLength(2)
    expect(asked[0]!.querySelector('strong')?.textContent).toBe('за килограмм')
    // A question of one line is one paragraph of its item.
    expect(asked[0]!.querySelectorAll('p')).toHaveLength(1)
    expect(asked[1]!.querySelector('pre')?.textContent).toContain('B{Оплачено?}')
    expect(diagram).not.toHaveBeenCalled()
  })

  it('sets the one question as Markdown too', () => {
    const feed = showFeed(question('Уточните, пожалуйста.', ['Цена `290 ₽` или `300 ₽`?']))
    expect([...feed.querySelectorAll('p code')].map((code) => code.textContent)).toEqual([
      '290 ₽',
      '300 ₽',
    ])
  })

  it('sets the message of the agent under a question about the browser as Markdown', async () => {
    diagram.mockImplementation(async () => ({ state: 'drawn', svg: SVG, width: 320, height: 120 }))
    const row: FeedRow = {
      id: '43',
      at: '2026-12-03T09:00:00.000Z',
      type: 'feed.question',
      kind: 'browser',
      turn: 1,
      reason: 'other',
      message: `Нажмите **«Войти»**, затем:\n\n${flowchart}`,
    }
    const feed = showFeed(row)
    expect(feed.querySelector('strong')?.textContent).toBe('«Войти»')
    await waitFor(() => expect(feed.querySelectorAll('[data-chat-diagram] img')).toHaveLength(1))
    expect(diagram).toHaveBeenCalledExactlyOnceWith({ taskId: TASK, row: '43', index: 0 })
  })
})
