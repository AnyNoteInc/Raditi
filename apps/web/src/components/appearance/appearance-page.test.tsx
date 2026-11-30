// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppearancePage } from './appearance-page'

const USER = '0199a000-0000-7000-8000-0000000000a1'
const THEME = '0199a000-0000-7000-8000-0000000000c1'

const api = vi.hoisted(() => ({
  current: vi.fn(),
  themes: vi.fn(),
  images: vi.fn(),
  removeImage: vi.fn(),
  save: vi.fn(),
  reset: vi.fn(),
  setAgentAccess: vi.fn(),
  saveTheme: vi.fn(),
  renameTheme: vi.fn(),
  removeTheme: vi.fn(),
  applySaved: vi.fn(),
  preview: vi.fn(),
  setAppearance: vi.fn(),
  setPreference: vi.fn(),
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

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      current: query(['appearance', 'current'], api.current),
      save: mutation(api.save),
      reset: mutation(api.reset),
      setAgentAccess: mutation(api.setAgentAccess),
      images: {
        list: query(['appearance', 'images'], api.images),
        remove: mutation(api.removeImage),
      },
      themes: {
        list: query(['appearance', 'themes'], api.themes),
        save: mutation(api.saveTheme),
        rename: mutation(api.renameTheme),
        remove: mutation(api.removeTheme),
        applySaved: mutation(api.applySaved),
      },
    },
  }),
}))

vi.mock('@repo/ui/providers', () => ({
  useAppearance: () => ({
    version: 3,
    preview: api.preview,
    setAppearance: api.setAppearance,
    previewing: false,
  }),
  useThemePreference: () => ({ preference: 'light', setPreference: api.setPreference }),
}))

const row = (version: number, spec: object, extra: object = {}) => ({
  version,
  spec,
  agentMayChange: true,
  updatedBy: 'user',
  updatedAt: null,
  themeId: null,
  ...extra,
})

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <AppearancePage userId={USER} />
    </QueryClientProvider>,
  )
}

const accentField = () => screen.getByRole('textbox', { name: 'Акцент: код цвета' })
const typeAccent = (hex: string) => {
  fireEvent.change(accentField(), { target: { value: hex } })
  fireEvent.blur(accentField())
}
const lastPreview = () => api.preview.mock.calls.at(-1)?.[0]

beforeEach(() => {
  api.current.mockResolvedValue(row(3, { v: 1 }))
  api.themes.mockResolvedValue([])
  api.images.mockResolvedValue([])
})
afterEach(() => vi.clearAllMocks())

describe('«Настройки → Оформление» (docs/plan/109, §E.7)', () => {
  it('builds its controls from the catalog of the domain', async () => {
    show()
    expect(await screen.findByRole('heading', { level: 1, name: 'Оформление' })).toBeVisible()
    await screen.findByRole('heading', { level: 2, name: 'Схема' })
    for (const name of [
      'Схема',
      'Готовые оформления',
      'Цвета',
      'Текст',
      'Форма',
      'Движение',
      'Чат',
    ])
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    // A colour is a picker and a code, an enumeration is buttons or a list, a number a Slider.
    expect(screen.getByLabelText('Акцент: выбрать цвет')).toHaveAttribute('type', 'color')
    expect(accentField()).toHaveValue('#ff6b24')
    expect(screen.getByRole('group', { name: 'Форма кнопок' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Овальные' })).toHaveAttribute('aria-pressed', 'true')
    const tint = screen.getByRole('slider', { name: 'Насыщенность оттенка' })
    expect(tint).toHaveAttribute('aria-valuetext', '100 %')
    expect(screen.getByRole('combobox', { name: 'Шрифт текста' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Лес/ })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Агент может менять оформление' })).toBeChecked()
    // Nothing is a draft yet.
    expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull()
  })

  it('paints a draft on the whole cabinet and keeps it until «Сохранить»', async () => {
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('#2F6FEB')
    const bar = await screen.findByRole('region', { name: 'Черновик оформления' })
    expect(bar).toHaveAttribute('data-appearance-locked')
    await waitFor(() => expect(lastPreview()).toMatchObject({ light: { accent: '#2f6feb' } }))
    expect(api.save).not.toHaveBeenCalled()
  })

  it('says in words what a wrong code takes and keeps it out of the draft', async () => {
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('синий')
    expect(await screen.findByText('Введите цвет как #RRGGBB, например #FF6B24')).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull()
  })

  it('saves on the version the draft started from and offers «Вернуть как было»', async () => {
    api.save.mockResolvedValueOnce({ version: 4 }).mockResolvedValueOnce({ version: 5 })
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('#2f6feb')
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }))
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        spec: { v: 1, colors: { accent: '#2f6feb' } },
        expectedVersion: 3,
      }),
    )
    await waitFor(() => expect(api.setAppearance).toHaveBeenCalled())
    expect(api.setAppearance.mock.calls[0]?.[0]).toMatchObject({ version: 4 })
    expect(await screen.findByText('Оформление сохранено')).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Вернуть как было' }))
    await waitFor(() =>
      expect(api.save).toHaveBeenLastCalledWith({ spec: { v: 1 }, expectedVersion: 4 }),
    )
  })

  it('on a newer look offers to load it, and loading drops the draft', async () => {
    api.save.mockRejectedValue(
      Object.assign(new Error('changed'), { data: { domainCode: 'APPEARANCE_VERSION_CHANGED' } }),
    )
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('#2f6feb')
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }))
    expect(
      await screen.findByText(
        'Оформление изменилось в другом окне или его поменял агент. Загрузить новое?',
      ),
    ).toBeVisible()

    api.current.mockResolvedValue(row(4, { v: 1, preset: 'forest' }))
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить новое' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull(),
    )
    await waitFor(() => expect(screen.getByRole('radio', { name: /Лес/ })).toBeChecked())
    expect(lastPreview()).toBeNull()
  })

  it('«Отменить изменения» drops the draft and repaints the saved look', async () => {
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    fireEvent.click(screen.getByRole('radio', { name: /Графит/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить изменения' }))
    expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull()
    expect(lastPreview()).toBeNull()
    expect(screen.getByRole('radio', { name: /Радити/ })).toBeChecked()
  })

  it('drops the draft when the page is left', async () => {
    const { unmount } = show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('#2f6feb')
    await waitFor(() => expect(lastPreview()).not.toBeNull())
    api.preview.mockClear()
    // Unmounting is what leaving the page does.
    act(() => unmount())
    expect(api.preview).toHaveBeenCalledWith(null)
  })

  it('resets to the look of Радити behind a locked confirmation', async () => {
    api.current.mockResolvedValue(row(3, { v: 1, preset: 'sea' }))
    api.reset.mockResolvedValue({ version: 4 })
    show()
    const reset = await screen.findByRole('button', { name: 'Сбросить оформление' })
    expect(reset.closest('[data-appearance-locked]')).not.toBeNull()
    fireEvent.click(reset)
    const dialog = await screen.findByRole('dialog', { name: 'Вернуть оформление Радити?' })
    expect(dialog.closest('[data-appearance-locked]')).not.toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Сбросить' }))
    await waitFor(() => expect(api.reset).toHaveBeenCalledWith({ expectedVersion: 3 }))
    expect(await screen.findByText('Вернули оформление Радити')).toBeVisible()
    await waitFor(() => expect(api.setAppearance).toHaveBeenCalled())
  })

  it('keeps, applies, renames and removes «Мои оформления»', async () => {
    const theme = { id: THEME, name: 'Офис', spec: { v: 1, preset: 'forest' }, updatedAt: '' }
    api.themes.mockResolvedValue([theme])
    api.saveTheme.mockResolvedValue({ id: THEME })
    api.applySaved.mockResolvedValue({ version: 4 })
    api.renameTheme.mockResolvedValue({})
    api.removeTheme.mockResolvedValue({})
    show()
    await screen.findByText('Офис')

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить как…' }))
    const saveDialog = await screen.findByRole('dialog', { name: 'Сохранить оформление' })
    fireEvent.click(within(saveDialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(saveDialog).findByText('Введите название')).toBeVisible()
    fireEvent.change(within(saveDialog).getByRole('textbox', { name: 'Название' }), {
      target: { value: '  Вечер  ' },
    })
    fireEvent.click(within(saveDialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() =>
      expect(api.saveTheme).toHaveBeenCalledWith({ name: 'Вечер', spec: { v: 1 } }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Применить «Офис»' }))
    await waitFor(() =>
      expect(api.applySaved).toHaveBeenCalledWith({ id: THEME, expectedVersion: 3 }),
    )
    expect(await screen.findByText('Оформление «Офис» применено')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Ещё для «Офис»' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Переименовать' }))
    const renameDialog = await screen.findByRole('dialog', { name: 'Новое название' })
    fireEvent.change(within(renameDialog).getByRole('textbox', { name: 'Название' }), {
      target: { value: 'Работа' },
    })
    fireEvent.click(within(renameDialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(api.renameTheme).toHaveBeenCalledWith({ id: THEME, name: 'Работа' }))

    fireEvent.click(screen.getByRole('button', { name: 'Ещё для «Офис»' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }))
    const removeDialog = await screen.findByRole('dialog', { name: 'Удалить «Офис»?' })
    fireEvent.click(within(removeDialog).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(api.removeTheme).toHaveBeenCalledWith({ id: THEME }))
  })

  it('switches the agent off at once, apart from the draft', async () => {
    api.setAgentAccess.mockResolvedValue({ allowed: false })
    show()
    fireEvent.click(await screen.findByRole('switch', { name: 'Агент может менять оформление' }))
    await waitFor(() => expect(api.setAgentAccess).toHaveBeenCalledWith({ allowed: false }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Агент может менять оформление' }),
      ).not.toBeChecked(),
    )
    expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull()
  })

  it('keeps a draft savable after the agent switch bumps the version', async () => {
    api.setAgentAccess.mockResolvedValue({ allowed: false, version: 4 })
    api.save.mockResolvedValue({ version: 5 })
    show()
    await screen.findByRole('heading', { level: 2, name: 'Цвета' })
    typeAccent('#2f6feb')
    fireEvent.click(screen.getByRole('switch', { name: 'Агент может менять оформление' }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Агент может менять оформление' }),
      ).not.toBeChecked(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        spec: { v: 1, colors: { accent: '#2f6feb' } },
        expectedVersion: 4,
      }),
    )
  })

  it('pins the scheme on the account only through the draft', async () => {
    show()
    await screen.findByRole('heading', { level: 2, name: 'Схема' })
    fireEvent.click(screen.getByRole('radio', { name: 'Тёмная' }))
    expect(api.setPreference).toHaveBeenCalledWith('dark')
    expect(screen.queryByRole('region', { name: 'Черновик оформления' })).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: 'Одинаково на всех устройствах' }))
    expect(await screen.findByRole('region', { name: 'Черновик оформления' })).toBeVisible()
  })
})
