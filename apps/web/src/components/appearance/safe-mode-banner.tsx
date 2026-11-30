'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LockedSurface } from '@repo/ui/components'

import { APPEARANCE_SAFE_PATH } from '@/lib/appearance/safe-mode'
import { radius } from '@/lib/look'

import { appearanceText } from './appearance-texts'

/** The editor of the page the banner's «Настроить» leads to. */
export const APPEARANCE_EDITOR_ID = 'appearance-editor'

/**
 * «Оформление временно выключено · Включить · Настроить» (docs/plan/109-appearance.md, §E.5, Оф25):
 * locked. «Включить» is a plain link: the route clears its cookie and the server paints the look.
 */
export function SafeModeBanner() {
  return (
    <LockedSurface
      role="status"
      sx={{
        mt: 3,
        p: { xs: 2, sm: 2.5 },
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'warning.main',
        borderRadius: radius(14),
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        useFlexGap
        sx={{ alignItems: { sm: 'center' } }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600 }}>{appearanceText.safeTitle}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            {appearanceText.safeBody}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {/* A full navigation: the cookie is cleared by the route, then the server paints. */}
          <Button
            component="a"
            href={`${APPEARANCE_SAFE_PATH}?off`}
            variant="contained"
            sx={{ minHeight: 44 }}
          >
            {appearanceText.safeOn}
          </Button>
          <Button
            component="a"
            href={`#${APPEARANCE_EDITOR_ID}`}
            variant="text"
            sx={{ minHeight: 44 }}
          >
            {appearanceText.safeEdit}
          </Button>
        </Stack>
      </Stack>
    </LockedSurface>
  )
}
