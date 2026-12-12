// @vitest-environment jsdom

import { legalDocuments } from '@repo/domain'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LandingViewer } from '@/server/landing-viewer'

import { Landing } from './landing'
import { mainAction } from './main-action'
import { Pricing } from './pricing'
import { guest, member, pass, plain, pricing } from './testing'

vi.mock('@/app/(protected)/app/actions', () => ({ signOut: vi.fn() }))
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: vi.fn() }))

function renderLanding(viewer: LandingViewer) {
  return render(
    <Landing
      viewer={viewer}
      pricing={<Pricing {...pricing} isGuest={viewer.status === 'guest'} />}
    />,
  ).container
}

describe('Landing viewer routing and structure', () => {
  it('routes guests to the lead form and never links to /sign-up', () => {
    const container = renderLanding(guest)
    const { href } = mainAction(true)
    expect(href).toBe('#lead')
    expect(container.querySelector('section#lead form')).not.toBeNull()
    expect(container.querySelectorAll('a[href="/sign-up"]')).toHaveLength(0)

    const footerLinks = Array.from(container.querySelectorAll('footer a'))
    expect(footerLinks.find((link) => link.getAttribute('href') === '/sign-in')).toBeDefined()
  })

  it('routes signed-in and unknown-session visitors to /chats without promising signup gifts', () => {
    for (const viewer of [member, { status: 'unavailable', user: null } as LandingViewer]) {
      const container = renderLanding(viewer)
      const hero = container.querySelector('section[aria-labelledby="hero-title"]')
      expect(hero?.querySelector('a[href="/chats"]')).not.toBeNull()
      expect(hero?.querySelector('a[href="#lead"]')).toBeNull()
      expect(container.querySelectorAll('a[href="/sign-up"]')).toHaveLength(0)
      expect(plain(container.textContent)).not.toMatch(/при регистрации|в подарок/i)
    }
  })

  it('rotates notifications automatically and keeps a focused link in place', () => {
    vi.useFakeTimers()
    try {
      const container = renderLanding(guest)
      const card = container.querySelector('figcaption')!
      expect(card).toHaveTextContent('Посмотреть расчёт')
      expect(screen.queryByRole('button', { name: /анимацию/ })).not.toBeInTheDocument()
      pass(6500)
      expect(card).toHaveTextContent('Прочитать пост')
      const link = screen.getByRole('link', { name: 'Прочитать пост' })
      link.focus()
      pass(6500)
      expect(document.activeElement).toBe(link)
      fireEvent.click(link)
      expect(screen.getByRole('button', { name: 'Написать пост' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the first notification when reduced motion is enabled', () => {
    vi.useFakeTimers()
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const preference = vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: true })
    try {
      const container = renderLanding(guest)
      pass(6500)
      expect(container.querySelector('figcaption')).toHaveTextContent('Посмотреть расчёт')
    } finally {
      preference.mockRestore()
      vi.useRealTimers()
    }
  })

  it('links every legal document and sitemap from the footer', () => {
    const container = renderLanding(guest)
    const links = [
      ...container.querySelectorAll('footer nav[aria-labelledby="footer-documents"] a'),
    ].map((link) => [link.textContent, link.getAttribute('href')])

    expect(links).toEqual(
      legalDocuments.map((document) => [document.title, `/terms/${document.slug}`]),
    )
    expect(container.querySelector('footer a[href="/sitemap.xml"]')).not.toBeNull()
  })
})
