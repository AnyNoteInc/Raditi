'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import {
  appearanceRoleIds,
  appearanceRoleNames,
  type AppearanceRoleId,
  type ResolvedAppearance,
} from '@repo/domain/appearance'
import { useId, useState } from 'react'

import { headingType } from '@/lib/look'

import type { SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { ColourField } from './colour-field'
import { ContrastBadge, roleContrast } from './contrast-badge'
import { specValue, withSpecValue } from './spec-edit'

type Scheme = 'light' | 'dark'

/**
 * «Тонкая настройка» (docs/plan/109-appearance.md, §A.4): each role of the light or the dark scheme,
 * only for the client — the agent never sets one. A role not set follows the seeds; what it reads
 * at is shown by its badge, after the resolver's checks.
 */
// action.active is not a checked pair of the resolver; textMuted is.
const toggleSx = {
  minHeight: 44,
  px: 2,
  textTransform: 'none',
  color: 'text.secondary',
  '&.Mui-selected, &.Mui-selected:hover': { color: 'text.primary' },
} as const

export function RolesTable({
  spec,
  onChange,
  resolved,
}: SectionProps & { resolved: ResolvedAppearance }) {
  const [scheme, setScheme] = useState<Scheme>('light')
  const id = useId()

  return (
    <Box>
      <Typography id={id} component="h3" sx={{ ...headingType, fontSize: '1rem' }}>
        {appearanceText.fineTuning}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
        {appearanceText.fineTuningHint}
      </Typography>
      <ToggleButtonGroup
        exclusive
        value={scheme}
        aria-label={appearanceText.fineTuning}
        onChange={(_event, next: Scheme | null) => {
          if (next) setScheme(next)
        }}
        sx={{ mt: 2, flexWrap: 'wrap' }}
      >
        <ToggleButton value="light" sx={toggleSx}>
          {appearanceText.lightScheme}
        </ToggleButton>
        <ToggleButton value="dark" sx={toggleSx}>
          {appearanceText.darkScheme}
        </ToggleButton>
      </ToggleButtonGroup>
      <Stack
        component="ul"
        aria-labelledby={id}
        spacing={2.5}
        sx={{ listStyle: 'none', p: 0, m: 0, mt: 2.5 }}
      >
        {appearanceRoleIds.map((role: AppearanceRoleId) => {
          const path = `roles.${scheme}.${role}`
          const own = specValue(spec, path)
          const shown = typeof own === 'string' ? own : resolved[scheme][role]
          const contrast = roleContrast(resolved[scheme], role)
          const name = appearanceRoleNames[role]
          return (
            <Box component="li" key={`${scheme}-${role}`} sx={{ minWidth: 0 }}>
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 1 }}
              >
                <Typography component="span" sx={{ fontWeight: 500 }}>
                  {name}
                </Typography>
                {contrast ? <ContrastBadge contrast={contrast} /> : null}
                {typeof own === 'string' ? null : (
                  <Typography component="span" variant="body2" color="text.secondary">
                    {appearanceText.followsSeeds}
                  </Typography>
                )}
              </Stack>
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ alignItems: 'flex-start', flexWrap: 'wrap' }}
              >
                <ColourField
                  name={name}
                  value={shown ?? resolved[scheme].surface}
                  onChange={(hex) => onChange(withSpecValue(spec, path, hex))}
                />
                {typeof own === 'string' ? (
                  <Button
                    variant="text"
                    aria-label={appearanceText.resetRole(name)}
                    onClick={() => onChange(withSpecValue(spec, path, undefined))}
                    sx={{ minHeight: 44 }}
                  >
                    {appearanceText.resetValue}
                  </Button>
                ) : null}
              </Stack>
            </Box>
          )
        })}
      </Stack>
    </Box>
  )
}
