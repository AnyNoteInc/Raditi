'use client'

import Box from '@mui/material/Box'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { appearancePresets } from '@repo/domain/appearance'
import { useThemePreference } from '@repo/ui/providers'
import type { AppThemeTokens, ThemePreference } from '@repo/ui/theme'

import { radius } from '@/lib/look'

import { AppearanceSection, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { CatalogField } from './catalog-field'
import { LookPreview } from './look-preview'
import { pinnedScheme, presetOf, withSpecValue } from './spec-edit'

const options = [
  { value: 'system', label: appearanceText.schemeSystem },
  { value: 'light', label: appearanceText.schemeLight },
  { value: 'dark', label: appearanceText.schemeDark },
] as const satisfies readonly { value: ThemePreference; label: string }[]

/** «Как в системе» is the widest label at the phone size; the card's border adds 4 px. */
const CARD_MIN_WIDTH = 96

/**
 * «Схема» (docs/plan/109-appearance.md, Оф6): the device's choice, as before, kept in its cookie at
 * once; or with «Одинаково на всех устройствах» a scheme of the account, part of the draft.
 */
export function SchemeSection({
  spec,
  onChange,
  tokens,
}: SectionProps & { tokens: AppThemeTokens }) {
  const { preference, setPreference } = useThemePreference()
  // A ready look may pin a scheme of its own («Полночь» is dark): the effective value counts.
  const scheme = pinnedScheme(spec)
  const pinned = scheme !== null
  const shown: ThemePreference = scheme ?? preference
  const presetPins = appearancePresets[presetOf(spec)].scheme !== 'any'

  const choose = (next: ThemePreference) => {
    if (pinned) onChange(withSpecValue(spec, 'scheme', next))
    else setPreference(next)
  }

  return (
    <AppearanceSection title={appearanceText.scheme} hint={appearanceText.schemeHint}>
      <RadioGroup
        name="appearance-scheme"
        aria-label={appearanceText.scheme}
        value={shown}
        onChange={(_event, next) => {
          if (next === 'light' || next === 'dark' || next === 'system') choose(next)
        }}
        sx={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fit, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
          gap: { xs: 1, sm: 2 },
        }}
      >
        {options.map(({ value, label }) => (
          <Box
            component="label"
            key={value}
            sx={{
              minWidth: 0,
              overflow: 'hidden',
              border: '2px solid',
              borderColor: shown === value ? 'primary.main' : 'divider',
              borderRadius: radius(12),
              cursor: 'pointer',
              '&:hover': { borderColor: 'primary.main' },
              '&:has(.Mui-focusVisible)': {
                outline: 'var(--look-focus-width, 2px) solid',
                outlineColor: 'primary.main',
                outlineOffset: 3,
              },
            }}
          >
            <LookPreview tokens={tokens} scheme={value} />
            <Stack
              direction="row"
              sx={{ minHeight: 48, px: 0.5, alignItems: 'center', justifyContent: 'center' }}
            >
              <Radio value={value} size="small" sx={{ p: 0.75 }} />
              <Typography component="span" sx={{ fontSize: '0.875rem', fontWeight: 500 }}>
                {label}
              </Typography>
            </Stack>
          </Box>
        ))}
      </RadioGroup>
      <CatalogField
        entry={{
          path: 'scheme.pinned',
          name: appearanceText.schemeEverywhere,
          group: 'look',
          scheme: null,
          who: ['user'],
          type: 'boolean',
          default: false,
        }}
        value={pinned}
        hint={appearanceText.schemeEverywhereHint}
        onChange={(on) =>
          onChange(
            withSpecValue(
              spec,
              'scheme',
              on === true ? preference : presetPins ? 'device' : undefined,
            ),
          )
        }
      />
    </AppearanceSection>
  )
}
