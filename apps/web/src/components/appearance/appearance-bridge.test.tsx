// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppearanceBridge, appearanceTokensOf } from './appearance-bridge'

const USER = '0199a000-0000-7000-8000-0000000000a1'
const IMAGE = '0199a000-0000-7000-8000-0000000000b1'

const state = vi.hoisted(() => ({
  current: vi.fn(),
  images: vi.fn(),
  setAppearance: vi.fn(),
  setPreference: vi.fn(),
  painted: 0,
  previewing: false,
  preference: 'system' as string,
}))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      current: {
        queryOptions: () => ({ queryKey: ['appearance', 'current'], queryFn: state.current }),
        queryKey: () => ['appearance', 'current'],
      },
      images: {
        list: {
          queryOptions: () => ({ queryKey: ['appearance', 'images'], queryFn: state.images }),
        },
      },
    },
  }),
}))

vi.mock('@repo/ui/providers', () => ({
  useAppearance: () => ({
    version: state.painted,
    setAppearance: state.setAppearance,
    previewing: state.previewing,
  }),
  useThemePreference: () => ({
    preference: state.preference,
    setPreference: state.setPreference,
  }),
}))

const row = (version: number, spec: object) => ({
  version,
  spec,
  agentMayChange: true,
  updatedBy: 'agent',
  updatedAt: null,
  themeId: null,
})

function show(props: { safe?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <AppearanceBridge userId={USER} {...props} />
    </QueryClientProvider>,
  )
  return { client, view }
}

beforeEach(() => {
  state.painted = 0
  state.previewing = false
  state.preference = 'system'
})
afterEach(() => vi.clearAllMocks())

describe('AppearanceBridge (docs/plan/109, §C.5)', () => {
  it('paints a newer version and keeps a scheme pinned on the account', async () => {
    state.painted = 1
    state.current.mockResolvedValue(row(2, { v: 1, scheme: 'dark', preset: 'forest' }))
    show()
    await waitFor(() => expect(state.setAppearance).toHaveBeenCalledOnce())
    expect(state.setAppearance.mock.calls[0]?.[0]).toMatchObject({ version: 2 })
    expect(state.setPreference).toHaveBeenCalledWith('dark')
  })

  it('keeps the dark scheme a ready look sets', async () => {
    state.current.mockResolvedValue(row(1, { v: 1, preset: 'midnight' }))
    show()
    await waitFor(() => expect(state.setAppearance).toHaveBeenCalledOnce())
    expect(state.setPreference).toHaveBeenCalledWith('dark')
  })

  it('never paints a version not newer than the one painted', async () => {
    state.painted = 3
    state.current.mockResolvedValue(row(3, { v: 1, scheme: 'dark' }))
    show()
    await waitFor(() => expect(state.current).toHaveBeenCalled())
    await act(async () => {})
    expect(state.setAppearance).not.toHaveBeenCalled()
    expect(state.setPreference).not.toHaveBeenCalled()
  })

  it('leaves the cookie alone while the scheme follows the device', async () => {
    state.current.mockResolvedValue(row(1, { v: 1, preset: 'forest' }))
    show()
    await waitFor(() => expect(state.setAppearance).toHaveBeenCalledOnce())
    expect(state.setPreference).not.toHaveBeenCalled()
  })

  it('applies nothing over a draft being previewed', async () => {
    state.previewing = true
    state.current.mockResolvedValue(row(5, { v: 1, preset: 'forest' }))
    show()
    await waitFor(() => expect(state.current).toHaveBeenCalled())
    await act(async () => {})
    expect(state.setAppearance).not.toHaveBeenCalled()
  })

  it('reads nothing in the safe mode', async () => {
    show({ safe: true })
    await act(async () => {})
    expect(state.current).not.toHaveBeenCalled()
    expect(state.setAppearance).not.toHaveBeenCalled()
  })

  it('reads the look again when another tab names a newer version', async () => {
    // A channel of one browser in memory: delivers to every other object of the same name.
    const open = new Set<FakeChannel>()
    class FakeChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      readonly name: string
      constructor(name: string) {
        this.name = name
        open.add(this)
      }
      postMessage(data: unknown) {
        for (const channel of open)
          if (channel !== this && channel.name === this.name)
            channel.onmessage?.(new MessageEvent('message', { data }))
      }
      close() {
        open.delete(this)
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    Object.assign(window, { BroadcastChannel: FakeChannel })
    state.painted = 2
    state.current.mockResolvedValue(row(2, { v: 1 }))
    show()
    await waitFor(() => expect(state.current).toHaveBeenCalledOnce())
    const other = new FakeChannel('raditi-appearance')
    other.postMessage({ version: 1 })
    other.postMessage('<script>')
    await act(async () => {})
    expect(state.current).toHaveBeenCalledOnce()
    other.postMessage({ version: 3 })
    await waitFor(() => expect(state.current).toHaveBeenCalledTimes(2))
    other.close()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'BroadcastChannel')
  })

  it('paints the user’s picture by its address and someone else’s as a solid ground', async () => {
    state.current.mockResolvedValue(row(1, { v: 1, background: { kind: 'image', imageId: IMAGE } }))
    state.images.mockResolvedValue([{ id: IMAGE, swatches: ['#335577'], average: '#556677' }])
    show()
    await waitFor(() => expect(state.setAppearance).toHaveBeenCalledOnce())
    expect(state.setAppearance.mock.calls[0]?.[0].tokens.backdrop).toMatchObject({
      kind: 'image',
      src: `/api/appearance/images/${USER}/${IMAGE}.webp`,
    })
    const foreign = appearanceTokensOf(
      { v: 1, background: { kind: 'image', imageId: IMAGE } },
      USER,
      new Map(),
    )
    expect(foreign?.backdrop.kind).toBe('solid')
  })

  it('reads the pictures again when the look names one uploaded in another tab', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    // This tab read its pictures before the other tab uploaded one.
    client.setQueryData(['appearance', 'images'], [], { updatedAt: 1 })
    state.current.mockResolvedValue(row(1, { v: 1, background: { kind: 'image', imageId: IMAGE } }))
    state.images.mockResolvedValue([{ id: IMAGE, swatches: ['#335577'], average: '#556677' }])
    render(
      <QueryClientProvider client={client}>
        <AppearanceBridge userId={USER} />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(state.setAppearance).toHaveBeenCalledOnce())
    expect(state.images).toHaveBeenCalled()
    expect(state.setAppearance.mock.calls[0]?.[0].tokens.backdrop).toMatchObject({
      kind: 'image',
      src: `/api/appearance/images/${USER}/${IMAGE}.webp`,
    })
  })
})
