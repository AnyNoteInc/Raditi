'use client'

import { BrandSymbol } from '@repo/ui/brand-symbol'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { SITE_PHONE } from '@/lib/contacts'
import type { LandingViewer } from '@/server/landing-viewer'

import { LandingIcon } from './landing-icons'
import { landingNavigation as navigation } from './landing-navigation'
import styles from './landing.module.css'
import { MAIN_ACTION_SHORT, mainAction } from './main-action'

// The account menu is drawn with MUI: it comes in a chunk of its own, which a guest never loads
// (docs/plan/96-review-fixes.md, P33.2). Rendered on the server for a signed-in visitor as before.
const LandingUserMenu = dynamic(() =>
  import('./landing-user-menu').then((module) => module.LandingUserMenu),
)

export function LandingHeader({ viewer }: { viewer: LandingViewer }) {
  const [open, setOpen] = useState(false)
  const [paused, setPaused] = useState(false)
  const motionLabel = paused ? 'Включить анимацию' : 'Остановить анимацию'
  // The section of the navigation that the visitor is reading, if it is one of them.
  const [current, setCurrent] = useState<string | null>(null)
  const header = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const action = mainAction(viewer.status === 'guest')
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const crossing = new Set<string>()
    // A thin band just above the middle of the window: the section that crosses it is the one
    // being read. Between the sections of the navigation nothing crosses it, and no link is
    // marked.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (isIntersecting) crossing.add(`#${target.id}`)
          else crossing.delete(`#${target.id}`)
        }
        setCurrent(navigation.find(({ href }) => crossing.has(href))?.href ?? null)
      },
      { rootMargin: '-45% 0px -50% 0px' },
    )
    for (const { href } of navigation) {
      const section = document.querySelector(href)
      if (section) observer.observe(section)
    }
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!open) return
    const node = header.current
    const isOutside = (target: EventTarget | null) =>
      target instanceof Node && !node?.contains(target)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        // Without a scroll: the button is in the sticky header, always on the screen, and the
        // browser would move the page to «show» it.
        toggle.current?.focus({ preventScroll: true })
      }
    }
    // A press on the page and the focus going on past the menu both mean the visitor has left
    // it. The focus is not returned to the toggle: it is already where the visitor put it.
    const onPointerDown = (event: PointerEvent) => {
      if (isOutside(event.target)) setOpen(false)
    }
    // Without a related target the focus has left the window or gone to nothing: the menu stays.
    const onFocusOut = (event: FocusEvent) => {
      if (isOutside(event.relatedTarget)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown)
    node?.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown)
      node?.removeEventListener('focusout', onFocusOut)
    }
  }, [open])
  return (
    <header ref={header} className={styles.header}>
      <div className={styles.headerInner}>
        <Link href="/" aria-label="Радити — на главную" className={styles.wordmark}>
          <BrandSymbol size={39} className={styles.logoSymbol} />
          Радити
        </Link>
        <nav className={styles.desktopNav} aria-label="Основная навигация">
          {navigation.map(({ href, label }) => (
            <a key={href} href={href} aria-current={current === href ? 'true' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.motion}
            aria-label={motionLabel}
            title={motionLabel}
            aria-pressed={paused}
            onClick={() => {
              const page = header.current?.closest('#top')
              page?.setAttribute('data-paused', String(!paused))
              setPaused(!paused)
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              fill="none"
              aria-hidden="true"
            >
              <path d={paused ? 'M6 4v16l14-8z' : 'M5 4h4v16H5zM15 4h4v16h-4z'} />
            </svg>
          </button>
          {viewer.status === 'authenticated' ? (
            <LandingUserMenu user={viewer.user} />
          ) : (
            <Link
              href={viewer.status === 'guest' ? '/sign-in' : '/chats'}
              className={styles.signIn}
            >
              {viewer.status === 'guest' ? 'Войти' : 'Чаты'}
            </Link>
          )}
          {viewer.status === 'guest' && (
            <Link href={action.href} className={styles.signUp}>
              {MAIN_ACTION_SHORT}
              <LandingIcon name="arrow-up-right" size={19} strokeWidth={1.8} linecap="round" />
            </Link>
          )}
          <button
            ref={toggle}
            type="button"
            className={styles.menuToggle}
            aria-label={open ? 'Закрыть меню' : 'Открыть меню'}
            aria-expanded={open}
            aria-controls="landing-navigation"
            onClick={() => setOpen(!open)}
          >
            <span />
            <span />
          </button>
        </div>
      </div>
      <nav
        id="landing-navigation"
        className={styles.mobileNav}
        aria-label="Мобильная навигация"
        hidden={!open}
        inert={!open}
      >
        {navigation.map(({ href, label }) => (
          <a
            key={href}
            href={href}
            aria-current={current === href ? 'true' : undefined}
            onClick={() => setOpen(false)}
          >
            {label}
          </a>
        ))}
        {viewer.status === 'guest' && (
          <Link href="/sign-in" className={styles.mobileLogin} onClick={() => setOpen(false)}>
            Войти
          </Link>
        )}
        {viewer.status !== 'authenticated' && (
          <Link href={action.href} onClick={() => setOpen(false)}>
            {viewer.status === 'guest' ? MAIN_ACTION_SHORT : action.label}
          </Link>
        )}
        <a href={`tel:${SITE_PHONE.tel}`}>{SITE_PHONE.text}</a>
      </nav>
    </header>
  )
}
