// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCommitAppearance } from './appearance-account'

const USER = '0199a000-0000-7000-8000-0000000000a1'

const state = vi.hoisted(() => ({
  setAppearance: vi.fn(),
  setPreference: vi.fn(),
  preference: 'light' as string,
}))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      current: { queryKey: () => ['appearance', 'current'] },
      images: { list: { queryKey: () => ['appearance', 'images'] } },
    },
  }),
}))

vi.mock('@repo/ui/providers', () => ({
  useAppearance: () => ({ setAppearance: state.setAppearance }),
  useThemePreference: () => ({
    preference: state.preference,
    setPreference: state.setPreference,
  }),
}))

function commit() {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useCommitAppearance(USER), { wrapper }).result.current
}

beforeEach(() => {
  state.preference = 'light'
})
afterEach(() => vi.clearAllMocks())

describe('useCommitAppearance (docs/plan/109, §E.7, Оф6)', () => {
  it('paints a saved look and sets the scheme it keeps at once', () => {
    commit()(4, { v: 1, preset: 'midnight' })
    expect(state.setAppearance.mock.calls[0]?.[0]).toMatchObject({ version: 4 })
    expect(state.setPreference).toHaveBeenCalledWith('dark')
  })

  it('leaves this device’s scheme alone when the look follows the device', () => {
    commit()(5, { v: 1, preset: 'forest' })
    expect(state.setAppearance).toHaveBeenCalledOnce()
    expect(state.setPreference).not.toHaveBeenCalled()
  })
})
