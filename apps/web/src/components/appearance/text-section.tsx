'use client'

import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { FONT_STACKS, type FontStackId } from '@repo/ui/theme'

import { radius } from '@/lib/look'

import { AppearanceSection, SpecField, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { reachAllows } from './reach-flags'
import { effectiveValue } from './spec-edit'

const stackOf = (id: string | number): string =>
  typeof id === 'string' && id in FONT_STACKS ? FONT_STACKS[id as FontStackId] : 'inherit'

/** «Системный моноширинный» is shown as it paints: the browser's monospace (plan 109, Оф42). */
const codeStackOf = (id: string | number): string =>
  id === 'jetbrains-mono' ? 'monospace' : stackOf(id)

/** Each font in the list is written in itself. */
const inFont = (id: string | number) => ({ fontFamily: stackOf(id) })

/**
 * «Текст» (docs/plan/109-appearance.md, §A.6, §A.7): the fonts of the text, the headings and code,
 * each shown in itself, a sample of the pair, the weight of the headings and the size of the text.
 */
export function TextSection({ spec, onChange }: SectionProps) {
  const field = { spec, onChange }
  const body = String(effectiveValue(spec, 'text.body'))
  const heading = String(effectiveValue(spec, 'text.heading'))
  const weight = Number(effectiveValue(spec, 'text.headingWeight'))

  return (
    <AppearanceSection title={appearanceText.text} hint={appearanceText.textHint}>
      <SpecField path="text.body" valueSx={inFont} {...field} />
      <SpecField
        path="text.heading"
        hint={appearanceText.headingHint}
        valueSx={inFont}
        {...field}
      />
      <SpecField path="text.mono" valueSx={(id) => ({ fontFamily: codeStackOf(id) })} {...field} />
      <Box
        aria-hidden="true"
        sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: radius(12) }}
      >
        <Typography sx={{ fontFamily: stackOf(heading), fontWeight: weight, fontSize: '1.25rem' }}>
          {appearanceText.headingSample}
        </Typography>
        <Typography sx={{ fontFamily: stackOf(body), mt: 1 }}>
          {appearanceText.textSample}
        </Typography>
      </Box>
      <SpecField path="text.headingWeight" hint={appearanceText.headingWeightHint} {...field} />
      {reachAllows('text.size') ? <SpecField path="text.size" {...field} /> : null}
    </AppearanceSection>
  )
}
