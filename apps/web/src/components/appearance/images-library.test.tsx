// @vitest-environment jsdom
import type { AppearanceSpec } from '@repo/domain/appearance'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ImageUploadFailure,
  ImagesLibrary,
  localImageRefusal,
  type AppearanceImageRow,
  type UploadImage,
} from './images-library'

const USER = '0199a000-0000-7000-8000-0000000000a1'
const id = (n: number) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`

const api = vi.hoisted(() => ({ images: vi.fn(), remove: vi.fn() }))

vi.mock('@/trpc/client', () => ({
  useTRPC: () => ({
    appearance: {
      current: { queryKey: () => ['appearance', 'current'] },
      images: {
        list: {
          queryOptions: () => ({ queryKey: ['appearance', 'images'], queryFn: api.images }),
          queryKey: () => ['appearance', 'images'],
        },
        remove: {
          mutationOptions: () => ({ mutationFn: (input: unknown) => api.remove(input) }),
        },
      },
    },
  }),
}))

const row = (n: number, swatches = ['#1f6f4a', '#e8b23a', '#f2f0ea']): AppearanceImageRow => ({
  id: id(n),
  url: `/api/appearance/images/${USER}/${id(n)}.webp`,
  width: 2560,
  height: 1440,
  swatches,
  average: '#556655',
  createdAt: '2026-11-30T00:00:00.000Z',
})

function Harness({ initial, upload }: { initial: AppearanceSpec; upload?: UploadImage }) {
  const [spec, setSpec] = useState(initial)
  return (
    <>
      <button type="button" onClick={() => setSpec((now) => ({ ...now, preset: 'sea' }))}>
        other change
      </button>
      <ImagesLibrary spec={spec} onChange={setSpec} upload={upload} />
      <output data-testid="spec">{JSON.stringify(spec)}</output>
    </>
  )
}

function show(initial: AppearanceSpec = { v: 1 }, upload?: UploadImage) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} upload={upload} />
    </QueryClientProvider>,
  )
}

const specShown = () => JSON.parse(screen.getByTestId('spec').textContent ?? '{}') as AppearanceSpec
const pick = (file: File) =>
  fireEvent.change(screen.getByTestId('appearance-image-input'), { target: { files: [file] } })
const jpeg = (size = 1000) => new File([new Uint8Array(size)], 'photo.jpg', { type: 'image/jpeg' })

beforeEach(() => {
  api.images.mockResolvedValue([])
  api.remove.mockResolvedValue({})
})
afterEach(() => vi.clearAllMocks())

describe('«Картинки для фона» (docs/plan/109, §E.7, §E.8, §C.8)', () => {
  it('refuses what the route would refuse before sending it', () => {
    expect(localImageRefusal({ type: 'image/svg+xml', size: 10 })).toMatch(/JPEG, PNG и WebP/)
    expect(localImageRefusal({ type: 'image/heic', size: 10 })).toMatch(/JPEG, PNG и WebP/)
    expect(localImageRefusal({ type: 'image/png', size: 11 * 1024 * 1024 })).toMatch(/10 МБ/)
    expect(localImageRefusal({ type: 'image/webp', size: 10 })).toBeNull()
  })

  it('uploads with its progress and puts the picture on the background', async () => {
    let finish: (value: AppearanceImageRow) => void = () => {}
    const upload = vi.fn<UploadImage>(
      (_file, { onProgress }) =>
        new Promise((resolve) => {
          onProgress(0.4)
          finish = resolve
        }),
    )
    show({ v: 1 }, upload)
    expect(await screen.findByText('Пока нет картинок.')).toBeInTheDocument()
    pick(jpeg())
    const progress = await screen.findByRole('progressbar', { name: 'Загружаем картинку…' })
    expect(progress).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByRole('button', { name: 'Загрузить картинку' })).toBeDisabled()
    api.images.mockResolvedValue([row(1)])
    finish(row(1))
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
    expect(specShown().background).toEqual({ kind: 'image', imageId: id(1) })
    expect(await screen.findByRole('button', { name: 'На фоне: Картинка 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('keeps a change of the draft made while a picture uploads', async () => {
    let finish: (value: AppearanceImageRow) => void = () => {}
    const upload = vi.fn<UploadImage>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    show({ v: 1 }, upload)
    pick(jpeg())
    await screen.findByRole('progressbar')
    fireEvent.click(screen.getByRole('button', { name: 'other change' }))
    finish(row(1))
    await waitFor(() => expect(specShown().background).toEqual({ kind: 'image', imageId: id(1) }))
    expect(specShown().preset).toBe('sea')
  })

  it('paints a row’s colour only as a hex', async () => {
    api.images.mockResolvedValue([{ ...row(1), average: 'red;}body{display:none' }])
    show()
    const item = await screen.findByRole('listitem', { name: 'Картинка 1' })
    expect(item).toBeInTheDocument()
    const styles = [...document.querySelectorAll('style')].map((tag) => tag.textContent).join('')
    expect(styles).not.toContain('display:none')
  })

  it('shows the route’s refusal in its own words', async () => {
    const upload = vi.fn<UploadImage>(() =>
      Promise.reject(
        new ImageUploadFailure(
          'Анимированные картинки для фона не подходят — загрузите обычное фото',
        ),
      ),
    )
    show({ v: 1 }, upload)
    pick(jpeg())
    expect(await screen.findByRole('alert')).toHaveTextContent('Анимированные картинки')
    expect(specShown()).toEqual({ v: 1 })
  })

  it('does not send a file of a wrong type', async () => {
    const upload = vi.fn<UploadImage>()
    show({ v: 1 }, upload)
    pick(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('JPEG, PNG и WebP')
    expect(upload).not.toHaveBeenCalled()
  })

  it('stops offering an upload at twelve pictures', async () => {
    api.images.mockResolvedValue(Array.from({ length: 12 }, (_, n) => row(n + 1)))
    show()
    expect(await screen.findByText(/Можно загрузить до 12 картинок/)).toBeInTheDocument()
    expect(screen.getByText(/Загружено 12 из 12/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Загрузить картинку' })).toBeDisabled()
    expect(screen.getAllByRole('listitem')).toHaveLength(12)
  })

  it('picks the colours of the draft by a picture', async () => {
    api.images.mockResolvedValue([row(1)])
    show()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Подобрать цвета по картинке: Картинка 1' }),
    )
    expect(specShown().colors).toEqual({
      accent: '#1f6f4a',
      highlight: '#e8b23a',
      neutral: '#f2f0ea',
    })
    expect(screen.getByText(/Цвета подобраны по картинке/)).toBeInTheDocument()
  })

  it('removes a picture after asking, and a background showing it becomes plain', async () => {
    api.images.mockResolvedValue([row(1), row(2)])
    show({ v: 1, background: { kind: 'image', imageId: id(1) } })
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить: Картинка 1' }))
    const dialog = await screen.findByRole('dialog', { name: 'Удалить картинку?' })
    api.images.mockResolvedValue([row(2)])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith({ id: id(1) }))
    await waitFor(() => expect(specShown()).toEqual({ v: 1 }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
  })
})
