'use client'

import { AppearanceSection, SpecField, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { reachAllows } from './reach-flags'

/**
 * «Форма» (docs/plan/109-appearance.md, §A.6): corners, buttons, borders, shadows, cards. The
 * corners wait for the codemod of 109.4 (`reach-flags`).
 */
export function ShapeSection({ spec, onChange }: SectionProps) {
  const field = { spec, onChange }
  return (
    <AppearanceSection title={appearanceText.shape} hint={appearanceText.shapeHint}>
      {reachAllows('shape.corners') ? <SpecField path="shape.corners" {...field} /> : null}
      <SpecField path="shape.buttons" {...field} />
      <SpecField path="shape.borders" {...field} />
      <SpecField path="shape.shadows" {...field} />
      <SpecField path="shape.surfaces" {...field} />
    </AppearanceSection>
  )
}

/** «Рамка фокуса»: its colour and width; never whether it is shown (§A.11). */
export function FocusSection({ spec, onChange }: SectionProps) {
  const field = { spec, onChange }
  return (
    <AppearanceSection title={appearanceText.focus} hint={appearanceText.focusHint}>
      <SpecField path="focus.ring" {...field} />
      <SpecField path="focus.width" {...field} />
    </AppearanceSection>
  )
}

/** «Поля вокруг карточек»: shown once the codemod of 109.4 reaches the gaps. */
export function FrameSection({ spec, onChange }: SectionProps) {
  if (!reachAllows('frame.gap')) return null
  return (
    <AppearanceSection title={appearanceText.frame} hint={appearanceText.frameHint}>
      <SpecField path="frame.gap" spec={spec} onChange={onChange} />
    </AppearanceSection>
  )
}
