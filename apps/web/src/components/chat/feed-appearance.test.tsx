// @vitest-environment jsdom
import { feedAppearanceChangePayloadSchema, RADITI_RESOLVED } from '@repo/domain/appearance'
import { readFeedRow } from '@repo/domain'
import { defaultAppThemeTokens } from '@repo/ui/theme'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AppearanceChangeIds,
  appearanceCardText,
  appearanceChangeIdsOf,
  FeedAppearanceChange,
  proposalTokensOf,
  type AppearanceChangeRow,
} from './feed-appearance'

// The card of a change of the look (docs/plan/109-appearance.md, §C.4): every state of the table,
// read from the change the service returns, and the payload's own line for anyone else.

const APPLIED_ID = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de1'
const PROPOSED_ID = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de2'

// The two samples of `client-feed-fixtures.ts`, checked by the domain's schema and reader.
const appliedPayload = feedAppearanceChangePayloadSchema.parse({
  v: 1,
  changeId: APPLIED_ID,
  outcome: 'applied',
  areas: ['scheme', 'colors', 'background'],
  preset: null,
  scheme: 'dark',
  background: { kind: 'motion', preset: 'aurora' },
  swatches: {
    light: ['#fff8ec', '#fffcf5', '#2fd4a3', '#241710'],
    dark: ['#241710', '#352217', '#2fd4a3', '#fff1de'],
  },
  adjusted: 1,
})
const proposedPayload = feedAppearanceChangePayloadSchema.parse({
  v: 1,
  changeId: PROPOSED_ID,
  outcome: 'proposed',
  reason: 'not_asked',
  areas: ['preset'],
  preset: 'sea',
  scheme: null,
  background: { kind: 'gradient' },
  swatches: null,
  adjusted: 0,
})

function rowOf(payload: unknown): AppearanceChangeRow {
  const row = readFeedRow('feed.appearance_change', payload)
  if (row.type !== 'feed.appearance_change') throw new Error('not read')
  const { type: _type, ...rest } = row
  return rest as AppearanceChangeRow
}
const applied = rowOf(appliedPayload)
const proposed = rowOf(proposedPayload)

type View = {
  id: string
  status: string
  reason: string | null
  areas: string[]
  current: boolean
  preview: unknown
}

const state = vi.hoisted(() => ({
  changes: vi.fn<(input: { ids: string[] }) => Promise<unknown>>(),
  images: vi.fn<() => Promise<unknown>>(),
  applyProposal: vi.fn<(input: unknown) => Promise<unknown>>(),
  decline: vi.fn<(input: unknown) => Promise<unknown>>(),
  revert: vi.fn<(input: unknown) => Promise<unknown>>(),
  preview: vi.fn(),
  previewing: false,
}))

vi.mock('@/trpc/client', () => {
  const mutation = (fn: (input: unknown) => Promise<unknown>) => ({
    mutationOptions: (options: object = {}) => ({ ...options, mutationFn: fn }),
  })
  return {
    useTRPC: () => ({
      appearance: {
        changes: {
          queryOptions: (input: { ids: string[] }) => ({
            queryKey: ['appearance', 'changes', input],
            queryFn: () => state.changes(input),
          }),
          pathKey: () => ['appearance', 'changes'],
        },
        current: { queryKey: () => ['appearance', 'current'] },
        images: {
          list: {
            queryOptions: () => ({ queryKey: ['appearance', 'images'], queryFn: state.images }),
          },
        },
        applyProposal: mutation((input) => state.applyProposal(input)),
        decline: mutation((input) => state.decline(input)),
        revert: mutation((input) => state.revert(input)),
      },
    }),
  }
})

vi.mock('@repo/ui/providers', () => ({
  useAppearance: () => ({
    version: 3,
    tokens: defaultAppThemeTokens,
    isDefault: true,
    setAppearance: vi.fn(),
    preview: (tokens: unknown) => {
      state.preview(tokens)
      state.previewing = tokens !== null
    },
    previewing: state.previewing,
  }),
}))

function view(patch: Partial<View> & Pick<View, 'id' | 'status'>): View {
  return { reason: null, areas: [], current: false, preview: null, ...patch }
}

function show(node: ReactNode, ids: readonly string[] = [APPLIED_ID, PROPOSED_ID]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const tree = () => (
    <QueryClientProvider client={client}>
      <AppearanceChangeIds.Provider value={ids}>{node}</AppearanceChangeIds.Provider>
    </QueryClientProvider>
  )
  const rendered = render(tree())
  // Draws again: the mocked provider is read anew (the draft painted or not).
  const again = () => rendered.rerender(tree())
  return { ...rendered, again }
}

const button = (name: string) => screen.getByRole('button', { name })
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()

beforeEach(() => {
  for (const fn of [state.changes, state.images, state.applyProposal, state.decline, state.revert])
    fn.mockReset()
  state.preview.mockReset()
  state.previewing = false
  state.images.mockResolvedValue([])
})

describe('the card of a change of the look', () => {
  it('reads every change of the chat in one request', async () => {
    state.changes.mockResolvedValue([])
    show(
      <>
        <FeedAppearanceChange row={applied} />
        <FeedAppearanceChange row={proposed} />
      </>,
    )
    await waitFor(() => expect(state.changes).toHaveBeenCalled())
    expect(state.changes).toHaveBeenCalledTimes(1)
    expect(state.changes).toHaveBeenCalledWith({ ids: [APPLIED_ID, PROPOSED_ID] })
  })

  it('shows the payload line and no button to someone who is not the author', async () => {
    state.changes.mockResolvedValue([])
    show(<FeedAppearanceChange row={applied} />)
    await waitFor(() => expect(state.changes).toHaveBeenCalled())
    expect(
      screen.getByText('Оформление кабинета изменено: тёмная схема, цвета и фон «Сияние».'),
    ).toBeInTheDocument()
    expect(screen.getByText(appearanceCardText.adjusted)).toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('applied and current: the swatches, the note and «Вернуть как было» at once', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: true })])
    state.revert.mockResolvedValue({ version: 5 })
    const { container } = show(<FeedAppearanceChange row={applied} />)
    await screen.findByRole('button', { name: appearanceCardText.revert })
    expect(
      screen.getByText('Оформление кабинета изменено: тёмная схема, цвета и фон «Сияние».'),
    ).toBeInTheDocument()
    expect(screen.getByText(appearanceCardText.adjusted)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: appearanceCardText.configure })).toHaveAttribute(
      'href',
      '/settings/appearance',
    )
    expect(container.querySelector('[data-appearance-locked]')).not.toBeNull()
    expect(container.querySelector('[data-swatch="#2fd4a3"]')).not.toBeNull()
    fireEvent.click(button(appearanceCardText.revert))
    await waitFor(() => expect(state.revert).toHaveBeenCalled())
    expect(state.revert.mock.calls[0]![0]).toEqual({ changeId: APPLIED_ID })
  })

  it('applied and changed since: asks before a forced revert', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: false })])
    state.revert.mockResolvedValue({ version: 6 })
    show(<FeedAppearanceChange row={applied} />)
    fireEvent.click(await screen.findByRole('button', { name: appearanceCardText.revert }))
    expect(await screen.findByText(appearanceCardText.forceQuestion)).toBeInTheDocument()
    expect(state.revert).not.toHaveBeenCalled()
    noButton(appearanceCardText.configure)
    const dialog = screen.getByRole('dialog')
    expect(dialog.closest('[data-appearance-locked]')).not.toBeNull()
    fireEvent.click(
      screen
        .getAllByRole('button', { name: appearanceCardText.revert })
        .find((b) => dialog.contains(b))!,
    )
    await waitFor(() => expect(state.revert).toHaveBeenCalled())
    expect(state.revert.mock.calls[0]![0]).toEqual({ changeId: APPLIED_ID, force: true })
  })

  it('a failed forced revert is told inside the question, where it was asked', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: false })])
    state.revert.mockRejectedValue({ message: 'Сервис недоступен', data: {} })
    show(<FeedAppearanceChange row={applied} />)
    fireEvent.click(await screen.findByRole('button', { name: appearanceCardText.revert }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(
      screen
        .getAllByRole('button', { name: appearanceCardText.revert })
        .find((b) => dialog.contains(b))!,
    )
    await waitFor(() => expect(state.revert).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toMatch(/\S/))
    const alerts = await screen.findAllByRole('alert')
    expect(alerts.every((alert) => screen.getByRole('dialog').contains(alert))).toBe(true)
  })

  it('every button of the card is a 44 px target', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: true })])
    show(<FeedAppearanceChange row={applied} />)
    const revert = await screen.findByRole('button', { name: appearanceCardText.revert })
    expect(getComputedStyle(revert).minHeight).toBe('44px')
  })

  it('a refusal that the look changed since opens the question', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: true })])
    state.revert.mockRejectedValue({
      message: 'После этого оформление меняли ещё раз',
      data: { domainCode: 'APPEARANCE_CHANGED_SINCE' },
    })
    show(<FeedAppearanceChange row={applied} />)
    fireEvent.click(await screen.findByRole('button', { name: appearanceCardText.revert }))
    expect(await screen.findByText(appearanceCardText.forceQuestion)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('proposed: the reason, a local preview with its bar, «Применить» and «Не нужно»', async () => {
    state.changes.mockResolvedValue([
      view({
        id: PROPOSED_ID,
        status: 'proposed',
        reason: 'not_asked',
        areas: ['preset'],
        preview: { v: 1, preset: 'sea' },
      }),
    ])
    state.applyProposal.mockResolvedValue({ version: 4 })
    const { again } = show(<FeedAppearanceChange row={proposed} />)
    await screen.findByRole('button', { name: appearanceCardText.look })
    expect(
      screen.getByText('Агент предлагает новое оформление кабинета: готовое оформление «Море».'),
    ).toBeInTheDocument()
    expect(screen.getByText(appearanceCardText.notAsked)).toBeInTheDocument()
    expect(button(appearanceCardText.decline)).toBeInTheDocument()
    expect(screen.getAllByText(appearanceCardText.before).length).toBeGreaterThan(0)

    fireEvent.click(button(appearanceCardText.look))
    expect(state.preview).toHaveBeenCalledWith(
      expect.objectContaining({ light: expect.anything() }),
    )
    again()
    const bar = await screen.findByRole('region', { name: appearanceCardText.previewRegion })
    expect(bar).toHaveAttribute('data-appearance-locked')
    expect(bar).toHaveTextContent(appearanceCardText.previewBar)
    fireEvent.click(screen.getByRole('button', { name: appearanceCardText.cancel }))
    expect(state.preview).toHaveBeenLastCalledWith(null)
  })

  it('keeps the keyboard on the preview: into the bar, back to «Посмотреть», then to the card', async () => {
    state.changes.mockResolvedValue([
      view({ id: PROPOSED_ID, status: 'proposed', preview: { v: 1, preset: 'sea' } }),
    ])
    state.applyProposal.mockResolvedValue({ version: 4 })
    const { again, container } = show(<FeedAppearanceChange row={proposed} />)
    const look = await screen.findByRole('button', { name: appearanceCardText.look })
    look.focus()
    fireEvent.click(look)
    again()
    const bar = await screen.findByRole('region', { name: appearanceCardText.previewRegion })
    // «Посмотреть» stays enabled, the keyboard moves to «Применить» of the bar.
    expect(look).not.toBeDisabled()
    expect(document.activeElement).toBe(
      within(bar).getByRole('button', { name: appearanceCardText.apply }),
    )
    fireEvent.click(within(bar).getByRole('button', { name: appearanceCardText.cancel }))
    again()
    expect(screen.queryByRole('region', { name: appearanceCardText.previewRegion })).toBeNull()
    expect(document.activeElement).toBe(look)

    fireEvent.click(look)
    again()
    const shown = await screen.findByRole('region', { name: appearanceCardText.previewRegion })
    fireEvent.click(within(shown).getByRole('button', { name: appearanceCardText.apply }))
    again()
    await waitFor(() => expect(state.applyProposal).toHaveBeenCalled())
    expect(document.activeElement).toBe(container.querySelector('[data-feed-appearance]'))
  })

  it('reads the swatches out to nobody: the sentence says what changed', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'applied', current: true })])
    const { container } = show(<FeedAppearanceChange row={applied} />)
    await screen.findByRole('button', { name: appearanceCardText.revert })
    const rows = container.querySelectorAll('[data-swatches]')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toHaveAttribute('aria-hidden', 'true')
  })

  it('proposed: «Применить» and «Не нужно» call the service', async () => {
    state.changes.mockResolvedValue([
      view({ id: PROPOSED_ID, status: 'proposed', reason: 'not_asked', preview: null }),
    ])
    state.applyProposal.mockResolvedValue({ version: 4 })
    state.decline.mockResolvedValue({})
    show(<FeedAppearanceChange row={proposed} />)
    fireEvent.click(await screen.findByRole('button', { name: appearanceCardText.apply }))
    await waitFor(() => expect(state.applyProposal).toHaveBeenCalled())
    expect(state.applyProposal.mock.calls[0]![0]).toEqual({ changeId: PROPOSED_ID })
    // No look to show: nothing to preview.
    noButton(appearanceCardText.look)
    fireEvent.click(button(appearanceCardText.decline))
    await waitFor(() => expect(state.decline).toHaveBeenCalled())
    expect(state.decline.mock.calls[0]![0]).toEqual({ changeId: PROPOSED_ID })
  })

  it('accepted: «Оформление применено.» and «Вернуть как было»', async () => {
    state.changes.mockResolvedValue([view({ id: PROPOSED_ID, status: 'accepted', current: true })])
    show(<FeedAppearanceChange row={proposed} />)
    expect(await screen.findByText(appearanceCardText.accepted)).toBeInTheDocument()
    expect(button(appearanceCardText.revert)).toBeInTheDocument()
    noButton(appearanceCardText.apply)
  })

  it.each([
    ['reverted', appearanceCardText.reverted],
    ['declined', appearanceCardText.declined],
  ])('%s: its line and no button', async (status, text) => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status })])
    show(<FeedAppearanceChange row={applied} />)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it.each([
    ['failed', 'Оформление не изменено: ответ агента оборвался.'],
    ['invalid', 'Оформление не изменено: настройки не прошли проверку.'],
    ['image_gone', 'Оформление не изменено: картинку фона удалили.'],
    ['other_person', 'Оформление не изменено: менять его может только автор чата.'],
  ])('left/%s: the reason and no button', async (reason, text) => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'left', reason })])
    // The payload says «applied»: only the change read again tells the reason.
    show(<FeedAppearanceChange row={applied} />)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('left/off: the reason and «Настроить»', async () => {
    state.changes.mockResolvedValue([view({ id: APPLIED_ID, status: 'left', reason: 'off' })])
    show(<FeedAppearanceChange row={{ ...applied, outcome: 'left', reason: 'off' }} />)
    expect(
      await screen.findByText('Оформление не изменено: вы запретили агенту его менять.'),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('link', { name: appearanceCardText.configure }),
    ).toBeInTheDocument()
  })

  it('drops its draft when it leaves the screen', async () => {
    state.changes.mockResolvedValue([
      view({ id: PROPOSED_ID, status: 'proposed', preview: { v: 1, preset: 'sea' } }),
    ])
    const { again, unmount } = show(<FeedAppearanceChange row={proposed} />)
    fireEvent.click(await screen.findByRole('button', { name: appearanceCardText.look }))
    again()
    await screen.findByRole('region', { name: appearanceCardText.previewRegion })
    state.preview.mockClear()
    unmount()
    expect(state.preview).toHaveBeenCalledWith(null)
  })
  it('shows one preview bar when a second proposal is looked at', async () => {
    const OTHER_ID = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de3'
    state.changes.mockResolvedValue([
      view({ id: PROPOSED_ID, status: 'proposed', preview: { v: 1, preset: 'sea' } }),
      view({ id: OTHER_ID, status: 'proposed', preview: { v: 1, scheme: 'dark' } }),
    ])
    const { again } = show(
      <>
        <FeedAppearanceChange row={proposed} />
        <FeedAppearanceChange row={{ ...proposed, changeId: OTHER_ID }} />
      </>,
      [PROPOSED_ID, OTHER_ID],
    )
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: appearanceCardText.look })).toHaveLength(2),
    )
    const [first, second] = screen.getAllByRole('button', { name: appearanceCardText.look })
    fireEvent.click(first!)
    again()
    await screen.findByRole('region', { name: appearanceCardText.previewRegion })
    fireEvent.click(second!)
    again()
    expect(screen.getAllByRole('region', { name: appearanceCardText.previewRegion })).toHaveLength(
      1,
    )
    fireEvent.click(screen.getByRole('button', { name: appearanceCardText.cancel }))
    expect(state.preview).toHaveBeenLastCalledWith(null)
    again()
    expect(screen.queryByRole('region', { name: appearanceCardText.previewRegion })).toBeNull()
  })
})

describe('the helpers of the card', () => {
  it('collects the changes of the rows once each, in order', () => {
    expect(
      appearanceChangeIdsOf([
        { type: 'feed.appearance_change', changeId: APPLIED_ID },
        { type: 'feed.answer' },
        { type: 'feed.appearance_change', changeId: PROPOSED_ID },
        { type: 'feed.appearance_change', changeId: APPLIED_ID },
      ]),
    ).toEqual([APPLIED_ID, PROPOSED_ID])
  })

  it('makes the tokens of a proposal, and refuses a picture at a foreign address', () => {
    expect(proposalTokensOf({ v: 1 }, new Map())).toEqual(defaultAppThemeTokens)
    expect(RADITI_RESOLVED.isDefault).toBe(true)
    const image = '0199a000-0000-7000-8000-0000000000b1'
    const spec = { v: 1 as const, background: { kind: 'image' as const, imageId: image } }
    const tokens = proposalTokensOf(
      spec,
      new Map([[image, { swatches: ['#112233'], average: '#112233', url: 'https://evil/x.webp' }]]),
    )
    expect(tokens?.backdrop.kind).not.toBe('image')
  })
})
