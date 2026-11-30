// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BackdropMotionContext,
  type BackdropMotionControl,
} from '@/components/appearance/backdrop-motion'

import { useClientCommands } from './client-commands'

const THEME = '0199a000-0000-7000-8000-0000000000c1'

const api = vi.hoisted(() => ({
  current: vi.fn(),
  themes: vi.fn(),
  save: vi.fn(),
  reset: vi.fn(),
  applySaved: vi.fn(),
  setPreference: vi.fn(),
  setAppearance: vi.fn(),
  push: vi.fn(),
}))

const query = (key: string[], fn: () => unknown) => ({
  queryOptions: () => ({ queryKey: key, queryFn: fn }),
  queryKey: () => key,
})
const mutation = (fn: (input: unknown) => unknown) => ({
  mutationOptions: (options: object = {}) => ({
    ...options,
    mutationFn: (input: unknown) => fn(input),
  }),
})

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: api.push }) }))
vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      current: query(['appearance', 'current'], api.current),
      save: mutation(api.save),
      reset: mutation(api.reset),
      images: { list: query(['appearance', 'images'], async () => []) },
      themes: {
        list: query(['appearance', 'themes'], api.themes),
        applySaved: mutation(api.applySaved),
      },
    },
  }),
}))
vi.mock('@repo/ui/providers', () => ({
  useThemePreference: () => ({ preference: 'light', setPreference: api.setPreference }),
  useAppearance: () => ({ version: 3, setAppearance: api.setAppearance, preview: vi.fn() }),
}))

const row = (version: number, spec: object, themeId: string | null = null) => ({
  version,
  spec,
  agentMayChange: true,
  updatedBy: 'user',
  updatedAt: null,
  themeId,
})

function Place() {
  const anchor = useRef<HTMLDivElement>(null)
  const { run, menu } = useClientCommands({ anchor })
  return (
    <div ref={anchor}>
      <button type="button" onClick={() => run('themes')}>
        /themes
      </button>
      {menu}
    </div>
  )
}

function show(motion: BackdropMotionControl | null = null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <BackdropMotionContext value={motion}>{children}</BackdropMotionContext>
    </QueryClientProvider>
  )
  render(wrap(<Place />))
  fireEvent.click(screen.getByRole('button', { name: '/themes' }))
  return within(screen.getByRole('menu', { name: 'Оформление' }))
}

beforeEach(() => {
  api.current.mockResolvedValue(row(3, { v: 1 }))
  api.themes.mockResolvedValue([
    { id: THEME, name: 'Офис', spec: { v: 1, preset: 'forest' }, updatedAt: '' },
  ])
})
afterEach(() => vi.clearAllMocks())

describe('`/themes` and the look of the account (docs/plan/109, §E.7)', () => {
  it('lists the schemes, up to six looks with the saved ones first, and the way to the settings', async () => {
    const menu = show()
    await menu.findByRole('menuitemradio', { name: 'Офис' })
    const radios = menu.getAllByRole('menuitemradio').map((item) => item.textContent)
    expect(radios.slice(0, 3)).toEqual(['Светлая', 'Тёмная', 'Как в системе'])
    expect(radios.slice(3)).toHaveLength(6)
    expect(radios[3]).toBe('Офис')
    expect(radios).not.toContain('Радити')
    expect(menu.getByRole('menuitem', { name: 'Настроить оформление…' })).toBeVisible()
    // The look is the platform's already: nothing to give back.
    expect(menu.queryByRole('menuitem', { name: 'Вернуть оформление Радити' })).toBeNull()
    // No living background moves: no pause.
    expect(menu.queryByText('Остановить движение фона')).toBeNull()
  })

  it('a scheme of the device is its cookie; a pinned one is saved on the account', async () => {
    let menu = show()
    await menu.findByRole('menuitemradio', { name: 'Офис' })
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Тёмная' }))
    expect(api.setPreference).toHaveBeenCalledWith('dark')
    expect(api.save).not.toHaveBeenCalled()
    document.body.innerHTML = ''

    api.current.mockResolvedValue(row(3, { v: 1, scheme: 'light' }))
    api.save.mockResolvedValue({ version: 4 })
    menu = show()
    await menu.findByRole('menuitemradio', { name: 'Офис' })
    await waitFor(() =>
      expect(menu.getByRole('menuitemradio', { name: 'Светлая' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    )
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Тёмная' }))
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({ spec: { v: 1, scheme: 'dark' }, expectedVersion: 3 }),
    )
  })

  it('applies a ready look and gives it back with «Вернуть как было»', async () => {
    api.save.mockResolvedValueOnce({ version: 4 }).mockResolvedValueOnce({ version: 5 })
    const menu = show()
    const graphite = await menu.findByRole('menuitemradio', { name: 'Графит' })
    await waitFor(() => expect(graphite).not.toHaveAttribute('aria-disabled'))
    fireEvent.click(graphite)
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        spec: { v: 1, preset: 'graphite' },
        expectedVersion: 3,
      }),
    )
    expect(await screen.findByText('Оформление «Графит» применено')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть как было' }))
    await waitFor(() =>
      expect(api.save).toHaveBeenLastCalledWith({ spec: { v: 1 }, expectedVersion: 4 }),
    )
    expect(await screen.findByText('Вернули как было')).toBeVisible()
  })

  it('applies a saved look and gives back the look of Радити', async () => {
    api.applySaved.mockResolvedValue({ version: 4 })
    const menu = show()
    fireEvent.click(await menu.findByRole('menuitemradio', { name: 'Офис' }))
    await waitFor(() =>
      expect(api.applySaved).toHaveBeenCalledWith({ id: THEME, expectedVersion: 3 }),
    )
    document.body.innerHTML = ''

    api.current.mockResolvedValue(row(4, { v: 1, preset: 'forest' }, THEME))
    api.reset.mockResolvedValue({ version: 5 })
    const again = show()
    fireEvent.click(await again.findByRole('menuitem', { name: 'Вернуть оформление Радити' }))
    await waitFor(() => expect(api.reset).toHaveBeenCalledWith({ expectedVersion: 4 }))
  })

  it('pauses a living background while one moves', async () => {
    const setPaused = vi.fn()
    const menu = show({ running: true, paused: false, setPaused })
    fireEvent.click(await menu.findByRole('menuitem', { name: 'Остановить движение фона' }))
    expect(setPaused).toHaveBeenCalledWith(true)
  })

  it('leads to the settings', async () => {
    const menu = show()
    fireEvent.click(await menu.findByRole('menuitem', { name: 'Настроить оформление…' }))
    expect(api.push).toHaveBeenCalledWith('/settings/appearance')
  })
})
