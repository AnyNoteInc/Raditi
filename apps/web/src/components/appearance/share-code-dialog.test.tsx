// @vitest-environment jsdom
import {
  APPEARANCE_CODE_PREFIX,
  encodeAppearanceCode,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { codeNamesPicture, ShareCodeSection } from './share-code-dialog'

const IMAGE = '0199a000-0000-7000-8000-0000000000d1'
const look: AppearanceSpec = { v: 1, preset: 'sea', colors: { accent: '#2f6feb' } }

/** A code as an older or a tampered client might make it: JSON in base64url, picture and all. */
const rawCode = (value: unknown) =>
  `${APPEARANCE_CODE_PREFIX}${btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`

function show(spec: AppearanceSpec = look, dirty = false) {
  const onImport = vi.fn()
  render(<ShareCodeSection spec={spec} dirty={dirty} onImport={onImport} />)
  return onImport
}

const openImport = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Ввести код' }))
  return screen.getByRole('dialog', { name: 'Ввести код оформления' })
}

afterEach(() => vi.restoreAllMocks())

describe('«Код оформления» (docs/plan/109, §E.7, stage 109.12)', () => {
  it('gives the code of the look on screen and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    show(look, true)
    fireEvent.click(screen.getByRole('button', { name: 'Получить код' }))
    const dialog = screen.getByRole('dialog', { name: 'Код вашего оформления' })
    const code = encodeAppearanceCode(look)
    expect(within(dialog).getByRole('textbox', { name: 'Код' })).toHaveValue(code)
    expect(within(dialog).getByText(/несохранёнными изменениями/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скопировать' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(code))
    expect(await within(dialog).findByText('Код скопирован')).toBeInTheDocument()
  })

  it('says that the picture stays behind', () => {
    show({ v: 1, background: { kind: 'image', imageId: IMAGE } })
    fireEvent.click(screen.getByRole('button', { name: 'Получить код' }))
    expect(screen.getByText(/Своя картинка в код не попадает/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Код' })).not.toHaveValue(
      expect.stringContaining(IMAGE),
    )
  })

  it('opens a code as the draft, never saving it', async () => {
    const onImport = show({ v: 1 })
    const dialog = openImport()
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Код' }), {
      target: { value: `  ${encodeAppearanceCode(look)}\n` },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Открыть' }))
    expect(onImport).toHaveBeenCalledWith(look)
    expect(await screen.findByRole('status')).toHaveTextContent('открыто')
  })

  it('refuses a wrong code in words', () => {
    const onImport = show()
    const dialog = openImport()
    const field = within(dialog).getByRole('textbox', { name: 'Код' })
    const apply = within(dialog).getByRole('button', { name: 'Открыть' })

    fireEvent.click(apply)
    expect(within(dialog).getByText('Вставьте код оформления')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'hello' } })
    fireEvent.click(apply)
    expect(within(dialog).getByText(/Это не код оформления/)).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'RDT2.abc' } })
    fireEvent.click(apply)
    expect(within(dialog).getByText(/более новой версии/)).toBeInTheDocument()

    fireEvent.change(field, { target: { value: rawCode({ v: 1, colors: { accent: 'red' } }) } })
    fireEvent.click(apply)
    expect(within(dialog).getByText(/В коде ошибка/)).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')

    // A long paste is not cut by the field: it reads as too long, not as a broken code.
    fireEvent.change(field, { target: { value: `${APPEARANCE_CODE_PREFIX}${'A'.repeat(5000)}` } })
    fireEvent.click(apply)
    expect(within(dialog).getByText('Код слишком длинный.')).toBeInTheDocument()
    expect(onImport).not.toHaveBeenCalled()
  })

  it('drops a picture named in a code and says so', async () => {
    const code = rawCode({ v: 1, background: { kind: 'image', imageId: IMAGE } })
    expect(codeNamesPicture(code)).toBe(true)
    expect(codeNamesPicture(encodeAppearanceCode(look) ?? '')).toBe(false)
    const onImport = show()
    const dialog = openImport()
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Код' }), {
      target: { value: code },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Открыть' }))
    expect(onImport).toHaveBeenCalledWith({ v: 1, background: { kind: 'solid' } })
    expect(await screen.findByRole('status')).toHaveTextContent('фон стал сплошным')
  })
})
