// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, type UseMutationOptions } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsPanel } from './settings-panel'

type Consent = {
  slug: string
  title: string
  version: string
  required: boolean
  accepted: boolean
  acceptedVersion: string | null
}

const { listConsents, setMarketing, currentAppearance } = vi.hoisted(() => ({
  listConsents: vi.fn<() => Promise<Consent[]>>(),
  setMarketing: vi.fn<(input: { granted: boolean }) => Promise<{ changed: boolean }>>(),
  currentAppearance: vi.fn(),
}))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    // «Оформление» moved to its own section (docs/plan/109-appearance.md, §E.7): a row remains.
    appearance: {
      current: {
        queryOptions: () => ({ queryKey: ['appearance', 'current'], queryFn: currentAppearance }),
      },
      themes: {
        list: {
          queryOptions: () => ({
            queryKey: ['appearance', 'themes'],
            queryFn: async () => [{ id: 't1', name: 'Офис' }],
          }),
        },
      },
    },
    consent: {
      list: {
        queryOptions: () => ({ queryKey: ['consent', 'list'], queryFn: listConsents }),
      },
      setMarketing: {
        mutationOptions: (
          options: UseMutationOptions<{ changed: boolean }, Error, { granted: boolean }>,
        ) => ({
          ...options,
          mutationFn: setMarketing,
        }),
      },
    },
    // «Инструкции агенту» (docs/plan/76, И1).
    user: {
      agentInstructions: {
        queryOptions: () => ({
          queryKey: ['user', 'agentInstructions'],
          queryFn: async () => ({ text: '' }),
        }),
        queryKey: () => ['user', 'agentInstructions'],
      },
      setAgentInstructions: { mutationOptions: () => ({ mutationFn: async () => ({ text: '' }) }) },
      setAgentMemory: { mutationOptions: () => ({ mutationFn: async () => ({ on: true }) }) },
    },
    // «Память агента» (docs/plan/84-projects.md, ПР18): its own test covers it.
    projectMemory: {
      list: {
        queryOptions: () => ({
          queryKey: ['projectMemory', 'list'],
          queryFn: async () => ({
            entries: [],
            useAccountMemory: null,
            agentMemory: true,
            limit: 40,
          }),
        }),
      },
      pathKey: () => ['projectMemory'],
      add: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      clear: { mutationOptions: () => ({ mutationFn: async () => ({ removed: 0 }) }) },
    },
    project: {
      pathKey: () => ['project'],
      update: { mutationOptions: () => ({ mutationFn: async () => ({ updated: true }) }) },
    },
    // «Уведомления» of the settings (docs/plan/75, ВВ10): its own test covers it.
    notification: {
      settings: {
        queryOptions: () => ({
          queryKey: ['notification', 'settings'],
          queryFn: async () => ({
            push: false,
            email: true,
            browsers: 0,
            otherBrowsers: 0,
            publicKey: null,
          }),
        }),
        queryKey: () => ['notification', 'settings'],
      },
      setSettings: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      subscribe: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      resubscribe: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      unsubscribe: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
    },
    // «Telegram» (docs/plan/80-telegram.md): its own test covers it.
    telegram: {
      status: {
        queryOptions: () => ({
          queryKey: ['telegram', 'status'],
          queryFn: async () => ({ available: false, bot: null, linked: null, notifications: true }),
        }),
        queryKey: () => ['telegram', 'status'],
      },
      link: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      unlink: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
      setNotifications: { mutationOptions: () => ({ mutationFn: async () => ({}) }) },
    },
  }),
}))

function marketingConsent(accepted: boolean): Consent[] {
  return [
    {
      slug: 'marketing-consent',
      title: 'Согласие на рассылку',
      version: '1',
      required: false,
      accepted,
      acceptedVersion: accepted ? '1' : null,
    },
  ]
}

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsPanel email="user@example.com" />
    </QueryClientProvider>,
  )
  return queryClient
}

beforeEach(() => {
  vi.clearAllMocks()
  listConsents.mockResolvedValue(marketingConsent(false))
  currentAppearance.mockResolvedValue({
    version: 1,
    spec: { v: 1, preset: 'forest', text: { body: 'lora' } },
    agentMayChange: true,
    updatedBy: 'user',
    updatedAt: null,
    themeId: null,
  })
})

describe('SettingsPanel marketing preference', () => {
  it('names the look of the account and leads to its section', async () => {
    renderSettings()

    expect(screen.queryByRole('radiogroup', { name: 'Тема оформления' })).toBeNull()
    expect(await screen.findByText('Лес, со своими настройками')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Настроить оформление' })).toHaveAttribute(
      'href',
      '/settings/appearance',
    )
  })

  it('names a saved look by its own name', async () => {
    currentAppearance.mockResolvedValue({
      version: 2,
      spec: { v: 1, preset: 'forest' },
      agentMayChange: true,
      updatedBy: 'user',
      updatedAt: null,
      themeId: 't1',
    })
    renderSettings()

    expect(await screen.findByText('Офис')).toBeInTheDocument()
  })

  it('waits for persistence and updates the saved choice and query cache', async () => {
    let finishSave!: (result: { changed: boolean }) => void
    setMarketing.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve
        }),
    )
    const queryClient = renderSettings()
    const toggle = await screen.findByRole('switch', { name: 'Новости и предложения' })

    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(setMarketing).toHaveBeenCalledWith({ granted: true }, expect.anything()),
    )
    expect(toggle).toBeDisabled()
    expect(toggle).not.toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('Сохраняем…')

    listConsents.mockResolvedValue(marketingConsent(true))
    await act(async () => finishSave({ changed: true }))

    await waitFor(() => expect(toggle).toBeChecked())
    expect(toggle).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('Рассылка включена.')
    expect(queryClient.getQueryData<Consent[]>(['consent', 'list'])?.[0]?.accepted).toBe(true)
  })

  it('preserves the saved choice when persistence fails and allows retry', async () => {
    setMarketing.mockRejectedValueOnce(new Error('Network unavailable'))
    renderSettings()
    const toggle = await screen.findByRole('switch', { name: 'Новости и предложения' })

    fireEvent.click(toggle)

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сохранить настройку')
    expect(toggle).not.toBeChecked()
    expect(toggle).toBeEnabled()

    setMarketing.mockResolvedValue({ changed: true })
    listConsents.mockResolvedValue(marketingConsent(true))
    fireEvent.click(toggle)

    await waitFor(() => expect(toggle).toBeChecked())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(setMarketing).toHaveBeenCalledTimes(2)
  })

  it('offers a retry instead of an editable setting when the initial query fails', async () => {
    listConsents.mockRejectedValueOnce(new Error('Network unavailable'))
    renderSettings()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось загрузить настройку рассылки',
    )
    expect(screen.getByRole('switch', { name: 'Новости и предложения' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Новости и предложения' })).toBeEnabled(),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(setMarketing).not.toHaveBeenCalled()
  })
})
