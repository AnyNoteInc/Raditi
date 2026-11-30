// The ids of the lists of the look (docs/plan/109-appearance.md, §A.2, §B.1, §A.9): shared by the
// schema and the types of the resolver's output.

/** `device` — the cookie of the device, as today (Оф6); the others pin the scheme on the account. */
export const appearanceSchemes = ['device', 'system', 'light', 'dark'] as const
export type AppearanceScheme = (typeof appearanceSchemes)[number]

export const backgroundKinds = ['solid', 'gradient', 'pattern', 'image', 'motion'] as const
export type BackgroundKind = (typeof backgroundKinds)[number]
export const gradientTypes = ['linear', 'radial', 'conic', 'mesh'] as const
export type GradientType = (typeof gradientTypes)[number]
export const gradientCenters = ['center', 'top', 'top-left', 'top-right', 'bottom'] as const
export type GradientCenter = (typeof gradientCenters)[number]
export const motionPresetIds = ['drift', 'aurora', 'waves', 'snow'] as const
export type MotionPresetId = (typeof motionPresetIds)[number]
export const patternIds = ['dots', 'grid', 'lines', 'diagonal', 'checks', 'cross'] as const
export type PatternId = (typeof patternIds)[number]

/** Why the resolver changed a value the client, a ready look or the agent set (§A.9). */
export const adjustmentReasons = [
  'invalid',
  'polarity',
  'text_contrast',
  'outline_contrast',
  'on_colour',
  'distinct',
  'gamut',
  'motion_flash',
  'image_gone',
  'borders',
  'fallback',
  'backdrop_contrast',
] as const
export type AdjustmentReason = (typeof adjustmentReasons)[number]
