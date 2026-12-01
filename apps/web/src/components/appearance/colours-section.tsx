'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Collapse from '@mui/material/Collapse'
import Typography from '@mui/material/Typography'
import type { ResolvedAppearance } from '@repo/domain/appearance'
import { useId, useState } from 'react'

import { headingType } from '@/lib/look'

import { adjustmentTexts } from './adjustment-text'
import { AppearanceSection, SpecField, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { RolesTable } from './roles-table'

/**
 * «Цвета» (docs/plan/109-appearance.md, §A.3): the seeds every role is built from, what the
 * resolver had to change to keep the text readable, and «Тонкая настройка» behind a button.
 */
export function ColoursSection({
  spec,
  onChange,
  resolved,
}: SectionProps & { resolved: ResolvedAppearance }) {
  const [fine, setFine] = useState(false)
  const fineId = useId()
  const adjustments = resolved.isDefault ? [] : adjustmentTexts(resolved.adjustments)
  const field = { spec, onChange }

  return (
    <AppearanceSection title={appearanceText.colours} hint={appearanceText.coloursHint}>
      <SpecField path="colors.accent" {...field} />
      <SpecField path="colors.highlight" {...field} />
      <SpecField path="colors.neutral" {...field} />
      <SpecField path="colors.tint" {...field} />
      <SpecField path="colors.contrast" {...field} />

      {adjustments.length > 0 ? (
        <Box role="status" aria-live="polite">
          <Typography component="h3" sx={{ ...headingType, fontSize: '1rem' }}>
            {appearanceText.adjustments}
          </Typography>
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
            {adjustments.map((text) => (
              <Typography component="li" variant="body2" key={text} sx={{ mt: 0.5 }}>
                {text}
              </Typography>
            ))}
          </Box>
        </Box>
      ) : null}

      <Box>
        <Button
          variant="outlined"
          aria-expanded={fine}
          aria-controls={fineId}
          onClick={() => setFine((open) => !open)}
          sx={{ minHeight: 44 }}
        >
          {fine ? appearanceText.fineTuningHide : appearanceText.fineTuningShow}
        </Button>
        <Collapse in={fine} id={fineId} unmountOnExit>
          <Box sx={{ mt: 3 }}>
            <RolesTable spec={spec} onChange={onChange} resolved={resolved} />
          </Box>
        </Collapse>
      </Box>
    </AppearanceSection>
  )
}
