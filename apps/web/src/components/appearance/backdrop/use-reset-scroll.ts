'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useRef, type RefObject } from 'react'

function toTop(element: HTMLElement) {
  element.scrollTop = 0
}

/** The card scrolls inside itself: from `md` in the layered mode, not below it or in print. */
function scrollsItself(element: HTMLElement): boolean {
  const { overflowY } = getComputedStyle(element)
  return overflowY === 'auto' || overflowY === 'scroll'
}

/**
 * The focus is nowhere a key of scrolling could use: on the page itself (a first load) or left on
 * the rail by a move through it. Anywhere else — a field, a dialog, the panel — it stays put.
 */
function focusIsIdle(): boolean {
  const active = document.activeElement
  if (active === null || active === document.body || active === document.documentElement)
    return true
  return active.closest('[data-application-rail]') !== null
}

/** Hands the focus to the card so PageDown, Space and the arrows scroll it (plan 109, §B.4). */
function takeKeys(element: HTMLElement) {
  if (!scrollsItself(element) || !focusIsIdle()) return
  element.focus({ preventScroll: true })
}

/**
 * In the layered mode the content card scrolls itself (docs/plan/109-appearance.md, §B.4), so the
 * router's scroll to the top of the window no longer reaches it: a new page would open where the
 * last one was left. The card goes back to its top whenever the address changes, except a move to
 * an anchor (`#…`): the browser scrolls to it. The document no longer scrolls either, so the keys
 * of scrolling reach the card only while it holds the focus: on a first load and after a move
 * through the rail it takes the focus, unless something else already has it.
 */
export function useResetScroll(card: RefObject<HTMLElement | null>, enabled: boolean) {
  const pathname = usePathname()
  const previous = useRef(pathname)
  useEffect(() => {
    const element = card.current
    if (!enabled || element === null) return
    takeKeys(element)
  }, [card, enabled])
  useEffect(() => {
    if (previous.current === pathname) return
    previous.current = pathname
    const element = card.current
    if (!enabled || element === null) return
    takeKeys(element)
    if (typeof window !== 'undefined' && window.location.hash.length > 1) return
    toTop(element)
  }, [card, enabled, pathname])
}
