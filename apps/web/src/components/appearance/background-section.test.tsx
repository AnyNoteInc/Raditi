// @vitest-environment jsdom
import type { AppearanceSpec } from '@repo/domain/appearance'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  readDeviceMotion,
  resetDeviceMotionForTests,
  writeDeviceMotion,
} from './backdrop/device-motion'
import { BackgroundSection, backgroundText } from './background-section'

const USER = '0199a000-0000-7000-8000-0000000000a1'
const IMAGE = '0199a000-0000-7000-8000-0000000000d1'

const api = vi.hoisted(() => ({ images: vi.fn(), changes: vi.fn() }))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      images: {
        list: {
          queryOptions: () => ({ queryKey: ['appearance', 'images'], queryFn: api.images }),
          queryKey: () => ['appearance', 'images'],
        },
      },
    },
  }),
}))

vi.mock('@repo/ui/providers', () => ({
  useThemePreference: () => ({ preference: 'light', setPreference: vi.fn() }),
}))

// The layer of ui is tested in ui; here only what the section asks of it.
vi.mock('@repo/ui/backdrop', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CabinetBackdropLayer: (props: {
    backdrop: { kind: string }
    pauses: string[]
    touchMotion?: boolean
  }) => (
    <div
      data-testid="backdrop-layer"
      data-kind={props.backdrop.kind}
      data-pauses={props.pauses.join(' ')}
      data-touch-motion={String(props.touchMotion === true)}
    />
  ),
}))

function Harness({ initial }: { initial: AppearanceSpec }) {
  const [spec, setSpec] = useState(initial)
  return (
    <>
      <BackgroundSection
        spec={spec}
        userId={USER}
        onChange={(next) => {
          api.changes(next)
          setSpec(next)
        }}
      />
      <output data-testid="spec">{JSON.stringify(spec)}</output>
    </>
  )
}

function show(initial: AppearanceSpec = { v: 1 }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} />
    </QueryClientProvider>,
  )
}

const specShown = () => JSON.parse(screen.getByTestId('spec').textContent ?? '{}') as AppearanceSpec
const currentPreview = () => screen.getByLabelText('Как выглядит фон')

function reducedMotion(on: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: on && query.includes('prefers-reduced-motion: reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  })
}

beforeEach(() => {
  api.images.mockResolvedValue([])
  reducedMotion(false)
  window.localStorage.clear()
  resetDeviceMotionForTests()
})
afterEach(() => vi.clearAllMocks())

describe('«Фон» (docs/plan/109, §B.2, §E.7)', () => {
  it('offers «По умолчанию» and the six ready backgrounds, and puts the chosen one into the draft', async () => {
    show()
    const gallery = screen.getByRole('radiogroup', { name: 'Готовые фоны' })
    expect(within(gallery).getAllByRole('radio')).toHaveLength(7)
    // No background: «По умолчанию» is the one taken (plan 109, §J, Оф35).
    expect(within(gallery).getByRole('radio', { name: 'По умолчанию' })).toBeChecked()
    for (const name of ['Сияние', 'Волны', 'Снегопад', 'Мягкий градиент', 'Пятна без движения'])
      expect(within(gallery).getByRole('radio', { name: new RegExp(name) })).toBeInTheDocument()
    for (const name of ['Сетка', 'Точки', 'Без фона'])
      expect(within(gallery).queryByRole('radio', { name: new RegExp(name) })).toBeNull()
    fireEvent.click(within(gallery).getByRole('radio', { name: 'Мягкий градиент' }))
    expect(specShown().background).toEqual({ kind: 'gradient', type: 'linear' })
    expect(within(gallery).getByRole('radio', { name: 'Мягкий градиент' })).toBeChecked()
    // The gradient's fields come from the catalog.
    expect(screen.getByRole('slider', { name: 'Угол' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Поверх фона' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Приглушить' })).toBeInTheDocument()
    // «По умолчанию» takes the background of the client's away again.
    fireEvent.click(within(gallery).getByRole('radio', { name: 'По умолчанию' }))
    expect(specShown().background).toBeUndefined()
  })

  it('keeps every preview still until it is hovered or focused', async () => {
    show({ v: 1, background: { kind: 'motion', preset: 'aurora' } })
    const layers = screen.getAllByTestId('backdrop-layer')
    // «По умолчанию», the six ready ones and the preview.
    expect(layers).toHaveLength(8)
    for (const layer of layers) expect(layer).toHaveAttribute('data-pauses', 'user')
    fireEvent.focus(currentPreview())
    expect(within(currentPreview()).getByTestId('backdrop-layer')).toHaveAttribute(
      'data-pauses',
      '',
    )
    fireEvent.blur(currentPreview())
    expect(within(currentPreview()).getByTestId('backdrop-layer')).toHaveAttribute(
      'data-pauses',
      'user',
    )
    expect(screen.getByText(backgroundText.motionWide)).toBeInTheDocument()
    // Aurora alone follows the pointer.
    expect(screen.getByRole('switch', { name: 'Следовать за указателем' })).toBeInTheDocument()
  })

  it('shows only the fields that change the variant on screen', () => {
    const { unmount } = show({ v: 1, background: { kind: 'gradient', type: 'radial' } })
    expect(screen.queryAllByText('Угол')).toEqual([])
    expect(screen.getAllByText('Центр').length).toBeGreaterThan(0)
    unmount()

    const linear = show({ v: 1, background: { kind: 'gradient', type: 'linear' } })
    expect(screen.getAllByText('Угол').length).toBeGreaterThan(0)
    expect(screen.queryAllByText('Центр')).toEqual([])
    linear.unmount()

    const dots = show({ v: 1, background: { kind: 'pattern', pattern: 'dots' } })
    expect(screen.queryAllByText('Наклон узора')).toEqual([])
    expect(screen.getAllByText('Толщина линий').length).toBeGreaterThan(0)
    dots.unmount()

    show({ v: 1, background: { kind: 'pattern', pattern: 'checks' } })
    expect(screen.queryAllByText('Наклон узора')).toEqual([])
    expect(screen.queryAllByText('Толщина линий')).toEqual([])
    expect(screen.getAllByText('Размер узора').length).toBeGreaterThan(0)
  })

  it('never moves a preview under reduced motion', async () => {
    reducedMotion(true)
    show({ v: 1, background: { kind: 'motion', preset: 'waves' } })
    fireEvent.mouseEnter(currentPreview())
    expect(within(currentPreview()).getByTestId('backdrop-layer')).toHaveAttribute(
      'data-pauses',
      'user',
    )
    expect(screen.getByText(/движение уменьшено/)).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Следовать за указателем' })).toBeNull()
  })

  it('keeps a hovered preview still where this device turned motion off or saves it', async () => {
    writeDeviceMotion({ motion: 'off' })
    show({ v: 1, background: { kind: 'gradient', type: 'linear', drift: 'slow' } })
    fireEvent.mouseEnter(currentPreview())
    const layer = () => within(currentPreview()).getByTestId('backdrop-layer')
    expect(layer()).toHaveAttribute('data-pauses', 'economy')
    expect(layer()).toHaveAttribute('data-touch-motion', 'false')
    expect(currentPreview().querySelector('[data-backdrop-preview]')).toHaveAttribute(
      'data-backdrop-preview',
      'still',
    )
    act(() => writeDeviceMotion({ motion: 'on', economy: 'auto' }))
    expect(layer()).toHaveAttribute('data-pauses', 'economy')
    expect(layer()).toHaveAttribute('data-touch-motion', 'true')
    act(() => writeDeviceMotion({ motion: 'on', economy: undefined }))
    expect(readDeviceMotion()).toEqual({ motion: 'on', paused: false })
    expect(layer()).toHaveAttribute('data-pauses', '')
  })

  it('offers a picture as the kind only once one is uploaded', async () => {
    show()
    await screen.findByText(/загрузите её ниже/)
    // Four kinds fit as buttons.
    const kinds = screen.getByRole('group', { name: 'Фон' })
    expect(within(kinds).queryByRole('button', { name: 'Картинка' })).toBeNull()
    fireEvent.click(within(kinds).getByRole('button', { name: 'Градиент' }))
    expect(specShown().background).toEqual({ kind: 'gradient', type: 'linear' })
  })

  it('switches to a picture with the first uploaded one', async () => {
    api.images.mockResolvedValue([
      {
        id: IMAGE,
        url: `/api/appearance/images/${USER}/${IMAGE}.webp`,
        width: 10,
        height: 10,
        swatches: ['#336699'],
        average: '#336699',
        createdAt: '2026-11-30T00:00:00.000Z',
      },
    ])
    show()
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Фон' }))
    const listbox = await screen.findByRole('listbox')
    fireEvent.click(await within(listbox).findByRole('option', { name: 'Картинка' }))
    expect(specShown().background).toEqual({ kind: 'image', imageId: IMAGE })
    expect(screen.getByRole('slider', { name: 'Размытие' })).toBeInTheDocument()
  })

  it('sets a colour of the background to a role or to the client’s own', async () => {
    show({ v: 1, background: { kind: 'pattern', pattern: 'dots' } })
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Цвет узора' }))
    fireEvent.click(
      within(await screen.findByRole('listbox')).getByRole('option', { name: 'Свой цвет' }),
    )
    expect(specShown().background).toMatchObject({ ink: '#ff6b24' })
    const hex = screen.getByRole('textbox', { name: 'Цвет узора: код цвета' })
    fireEvent.change(hex, { target: { value: '#123456' } })
    fireEvent.blur(hex)
    expect(specShown().background).toMatchObject({ ink: '#123456' })
    // «Подкрасить» may be absent; its strength waits for it.
    expect(screen.getByRole('slider', { name: 'Сила оттенка' })).toBeDisabled()
  })
})
