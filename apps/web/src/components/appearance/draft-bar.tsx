'use client'

import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LockedSurface } from '@repo/ui/components'

import { radius } from '@/lib/look'

import { appearanceText } from './appearance-texts'

/**
 * «Изменения не сохранены · Сохранить · Отменить изменения» (docs/plan/109-appearance.md, §E.7, И4):
 * sticky at the bottom of the page and locked in the platform's look, so it can always be read and
 * pressed, whatever the draft paints. A save over a newer look offers to load the newer one.
 */
export function DraftBar({
  saving,
  error,
  disabled = false,
  onSave,
  onDiscard,
  onReload,
}: {
  saving: boolean
  error: 'conflict' | 'failed' | null
  disabled?: boolean
  onSave: () => void
  onDiscard: () => void
  onReload: () => void
}) {
  return (
    <LockedSurface
      role="region"
      aria-label={appearanceText.draftRegion}
      sx={{
        position: 'sticky',
        bottom: { xs: 8, md: 16 },
        zIndex: 'appBar',
        mt: 2,
        p: { xs: 1.5, sm: 2 },
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: radius(14),
        boxShadow: 3,
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        useFlexGap
        sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}
      >
        <Typography role="status" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          {appearanceText.draft}
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            loading={saving}
            disabled={disabled}
            onClick={onSave}
            sx={{ minHeight: 44 }}
          >
            {appearanceText.draftSave}
          </Button>
          <Button variant="text" disabled={saving} onClick={onDiscard} sx={{ minHeight: 44 }}>
            {appearanceText.draftDiscard}
          </Button>
        </Stack>
      </Stack>
      {error === 'conflict' ? (
        <Alert
          severity="warning"
          sx={{ mt: 1.5 }}
          action={
            <Button color="inherit" onClick={onReload} sx={{ minHeight: 44 }}>
              {appearanceText.conflictLoad}
            </Button>
          }
        >
          {appearanceText.conflict}
        </Alert>
      ) : error === 'failed' ? (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {appearanceText.saveFailed}
        </Alert>
      ) : null}
    </LockedSurface>
  )
}
