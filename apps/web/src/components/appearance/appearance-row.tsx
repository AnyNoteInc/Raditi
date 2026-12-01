'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useQuery } from '@tanstack/react-query'
import NextLink from 'next/link'

import { useTRPC } from '@/trpc/client'
import { headingType } from '@/lib/look'

import { appearanceName } from './appearance-name'
import { appearanceText } from './appearance-texts'

/**
 * «Оформление: Радити · Настроить» on «Общее» (docs/plan/109-appearance.md, §E.7): the scheme and
 * the rest of the look moved to their own section; here only its name and the way there.
 */
export function AppearanceRow() {
  const trpc = useTRPC()
  const current = useQuery(trpc.appearance.current.queryOptions())
  const themes = useQuery({
    ...trpc.appearance.themes.list.queryOptions(),
    enabled: current.data?.themeId != null,
  })
  const name = current.data
    ? appearanceName(current.data.spec, current.data.themeId, themes.data)
    : null

  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={1}
      sx={{ p: { xs: 2.5, sm: 4 }, justifyContent: 'space-between', alignItems: { sm: 'center' } }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography component="h2" sx={{ ...headingType, fontSize: '1.0625rem' }}>
          {appearanceText.generalRow}
        </Typography>
        <Typography
          color="text.secondary"
          variant="body2"
          sx={{ mt: 0.5, overflowWrap: 'anywhere' }}
        >
          {name ?? ' '}
        </Typography>
      </Box>
      <Button
        component={NextLink}
        href="/settings/appearance"
        variant="outlined"
        aria-label={`${appearanceText.generalEdit} оформление`}
        sx={{ minHeight: 44, alignSelf: { xs: 'flex-start', sm: 'center' }, flexShrink: 0 }}
      >
        {appearanceText.generalEdit}
      </Button>
    </Stack>
  )
}
