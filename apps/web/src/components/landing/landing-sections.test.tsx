// @vitest-environment jsdom
import { leadFieldErrors } from '@repo/domain/leads/lead-input'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LandingLead } from './landing-lead'
import { plain } from './testing'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('LandingLead', () => {
  const name = () => screen.getByLabelText('Имя')
  const contact = () => screen.getByLabelText('Телефон или Telegram')
  const fill = (phone = '+7 900 000-00-00') => {
    fireEvent.change(name(), { target: { value: 'Анна' } })
    fireEvent.change(contact(), { target: { value: phone } })
    fireEvent.click(screen.getByRole('checkbox'))
  }
  const send = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
  const posted = (fetchMock: ReturnType<typeof vi.fn>) => {
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/leads',
      expect.objectContaining({ method: 'POST' }),
    )
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    return JSON.parse(String(init.body)) as unknown
  }

  it('hides the honeypot trap from assistive tech and keyboard navigation', () => {
    const { container } = render(<LandingLead isGuest />)
    const trap = container.querySelector<HTMLInputElement>('input[name="raditi_check"]')

    expect(trap?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(trap).toHaveAttribute('tabindex', '-1')
    expect(trap).toHaveAttribute('autocomplete', 'off')
    expect(trap).not.toBeRequired()
  })

  it('does not promise a signup gift to signed-in visitors', () => {
    const { container } = render(<LandingLead isGuest={false} />)
    expect(plain(container.textContent)).not.toMatch(/подарок|кредитов/)
  })

  it('validates empty fields, focuses the first invalid input, and clears errors on valid input', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<LandingLead isGuest />)

    send()

    expect(await screen.findByText(leadFieldErrors.name)).toBeInTheDocument()
    expect(screen.getByText(leadFieldErrors.phone)).toBeInTheDocument()
    expect(screen.getByText(leadFieldErrors.consent)).toBeInTheDocument()
    expect(name()).toHaveFocus()
    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.change(contact(), { target: { value: '8 900 000-00-00' } })
    expect(screen.queryByText(leadFieldErrors.phone)).not.toBeInTheDocument()
    fireEvent.change(contact(), { target: { value: 'kofeinya' } })
    expect(screen.getByText(leadFieldErrors.phone)).toBeInTheDocument()
  })

  it.each(['+7 900 000-00-00', '@kofeinya_bar', 't.me/kofeinya_bar'])(
    'submits %s and resets cleanly for another lead',
    async (value) => {
      const fetchMock = vi.fn(async () => Response.json({ ok: true }))
      vi.stubGlobal('fetch', fetchMock)
      render(<LandingLead isGuest />)
      fill(value)

      send()

      expect(await screen.findByRole('status')).toBeInTheDocument()
      expect(posted(fetchMock)).toEqual({
        name: 'Анна',
        phone: value,
        consent: true,
        check: '',
      })

      fireEvent.click(screen.getByRole('button', { name: 'Отправить ещё одну' }))
      expect(name()).toHaveValue('')
      expect(contact()).toHaveValue('')
      expect(screen.getByRole('checkbox')).not.toBeChecked()
    },
  )

  it('preserves user input and highlights the field rejected by the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            message: 'Заявок с этого адреса слишком много. Попробуйте через час.',
            fields: { phone: leadFieldErrors.phone },
          },
          { status: 429 },
        ),
      ),
    )
    render(<LandingLead isGuest={false} />)
    fill()

    send()

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Заявок с этого адреса слишком много.'),
    )
    expect(name()).toHaveValue('Анна')
    expect(contact()).toHaveAttribute('aria-invalid', 'true')
    expect(name()).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
