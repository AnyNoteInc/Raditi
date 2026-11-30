/**
 * The scales of an appearance (docs/plan/109-appearance.md, §A.10, Оф15) for the literal sizes of
 * the cabinet. At the platform's look every scale is 1 and the computed values are today's.
 * Inside a locked surface the scales are the platform's again (`lockedStyles` in `@repo/ui`).
 */

/** A corner radius of `px` pixels at the platform's look, scaled by «Скругления». */
export const radius = (px: number): string => `calc(${px}px * var(--look-radius-scale, 1))`

/** A duration of `ms` milliseconds at the platform's look, scaled by «Движение» (0 — none). */
export const motionMs = (ms: number): string => `calc(${ms}ms * var(--look-motion-scale, 1))`
