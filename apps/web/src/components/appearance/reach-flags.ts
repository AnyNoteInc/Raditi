/**
 * Whether the literal sizes of the cabinet follow an appearance (docs/plan/109-appearance.md,
 * Оф15, stage 109.4): the codemod has turned font sizes into `rem`, corners into `radius(n)`,
 * durations into `motionMs(n)` and the gap of the cards into `var(--cabinet-gap)`. Until then
 * «Скругления», «Размер текста» and «Поля вокруг карточек» would change only a part of the
 * interface, so the settings hide them and the «Крупный текст» preset.
 */
export const APPEARANCE_REACH_READY = true

/** The controls of the settings that wait for the codemod. */
export const REACH_CONTROLS = ['shape.corners', 'text.size', 'frame.gap'] as const
/** The presets that wait for the codemod. */
export const REACH_PRESETS = ['large-text'] as const

/** Whether a control (by its path in the appearance) or a preset (by its id) is offered. */
export function reachAllows(id: string): boolean {
  if (APPEARANCE_REACH_READY) return true
  return (
    !(REACH_CONTROLS as readonly string[]).includes(id) &&
    !(REACH_PRESETS as readonly string[]).includes(id)
  )
}
