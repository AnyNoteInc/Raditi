import { describe, expect, it } from 'vitest'

import { cabinetPanelSx } from './cabinet-shell'

// Plan 109, §A.6: «Границы карточек» and «Тени» reach the cards of the shell through
// `--look-card-border` and `--look-card-shadow`; without them the card keeps today's divider and no shadow.
describe('the cards of the cabinet shell', () => {
  it('take their rim and shadow from the appearance, today’s by default', () => {
    const sx = cabinetPanelSx(true)

    expect(sx.borderColor).toBe('var(--look-card-border, var(--mui-palette-divider))')
    expect(sx.boxShadow).toBe('var(--look-card-shadow, 0 0 0 0 transparent)')
  })
})
