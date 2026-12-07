/**
 * The scales of an appearance (docs/plan/109-appearance.md, §A.10, Оф15) for the literal sizes of
 * the cabinet. At the platform's look every scale is 1 and the computed values are today's.
 * Inside a locked surface the scales are the platform's again (`lockedStyles` in `@repo/ui`).
 */

/** A corner radius of `px` pixels at the platform's look, scaled by «Скругления». */
export const radius = (px: number): string => `calc(${px}px * var(--look-radius-scale, 1))`

/** A duration of `ms` milliseconds at the platform's look, scaled by «Движение» (0 — none). */
export const motionMs = (ms: number): string => `calc(${ms}ms * var(--look-motion-scale, 1))`

/**
 * The focus ring of the cabinet's own controls (§K, Оф39): «Рамка фокуса» and its width. At the
 * platform's look the focus colour is the accent text, `primary.main`, so the ring is today's.
 */
export const focusRing = {
  outline: 'var(--look-focus-width, 2px) solid',
  outlineColor: 'var(--mui-palette-brand-focus)',
} as const

/**
 * The type of a heading of a page or a section (§K, Оф40): «Шрифт заголовков» and «Насыщенность
 * заголовков». At the platform's look it is the body font at 600, as these headings always were.
 */
export const headingType = {
  fontFamily: 'var(--look-font-title, inherit)',
  fontWeight: 'var(--look-heading-weight, 600)',
} as const

/** The heading of a page of the cabinet: the name of its section. */
export const pageHeading = {
  ...headingType,
  fontSize: { xs: '1.75rem', md: '2rem' },
  lineHeight: 1.2,
  letterSpacing: '-0.025em',
} as const

/** The mark `Frame` carries when the account turned the motion of the interface off (§A.6). */
export const REDUCED_MOTION_SELECTOR = '[data-cabinet-shell][data-motion="reduce"]'

/**
 * Whether a scroll should jump rather than glide: the system asks for less motion, or the
 * account's «Движение интерфейса» is «Без анимации» (§K, Оф41).
 */
export function prefersCalmScroll(): boolean {
  if (typeof window === 'undefined') return false
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true
  }
  return typeof document !== 'undefined' && document.querySelector(REDUCED_MOTION_SELECTOR) !== null
}
