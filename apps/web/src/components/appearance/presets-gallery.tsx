'use client'

import Box from '@mui/material/Box'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { appearancePresets, type AppearancePresetId } from '@repo/domain/appearance'
import { useThemePreference } from '@repo/ui/providers'

import { radius } from '@/lib/look'

import { AppearanceSection, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { LookPreview } from './look-preview'
import { offeredPresets, presetTokens } from './preset-tokens'
import { presetOf, specWithPreset } from './spec-edit'

const CARD_MIN_WIDTH = 132

/**
 * «Готовые оформления» (docs/plan/109-appearance.md, §A.8): a miniature of each from the resolver.
 * Picking one starts the draft from it; the scheme pinned on the account stays unless the look has
 * its own.
 */
export function PresetsGallery({ spec, onChange }: SectionProps) {
  const { preference } = useThemePreference()
  const current = presetOf(spec)

  return (
    <AppearanceSection title={appearanceText.presets} hint={appearanceText.presetsHint}>
      <RadioGroup
        name="appearance-preset"
        aria-label={appearanceText.presets}
        value={current}
        onChange={(_event, next) => {
          const id = offeredPresets().find((preset) => preset === next)
          if (id) onChange(specWithPreset(spec, id))
        }}
        sx={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
          gap: { xs: 1, sm: 1.5 },
        }}
      >
        {offeredPresets().map((id: AppearancePresetId) => {
          const preset = appearancePresets[id]
          const scheme = preset.scheme === 'dark' ? 'dark' : preference
          return (
            <Box
              component="label"
              key={id}
              sx={{
                minWidth: 0,
                overflow: 'hidden',
                border: '2px solid',
                borderColor: current === id ? 'primary.main' : 'divider',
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
              <LookPreview tokens={presetTokens(id)} scheme={scheme} height={72} />
              <Stack direction="row" sx={{ minHeight: 48, pr: 1, alignItems: 'center' }}>
                <Radio value={id} size="small" sx={{ p: 0.75 }} />
                <Typography
                  component="span"
                  sx={{
                    fontSize: '0.875rem',
                    fontWeight: 500,
                    minWidth: 0,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {preset.name}
                  {preset.scheme === 'dark' ? (
                    <Typography
                      component="span"
                      color="text.secondary"
                      sx={{ fontSize: '0.8125rem' }}
                    >
                      {`, ${appearanceText.presetDark}`}
                    </Typography>
                  ) : null}
                </Typography>
              </Stack>
            </Box>
          )
        })}
      </RadioGroup>
    </AppearanceSection>
  )
}
