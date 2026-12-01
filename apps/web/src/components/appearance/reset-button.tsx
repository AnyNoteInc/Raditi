'use client'

import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Typography from '@mui/material/Typography'
import { LockedSurface, lockedSlotProps } from '@repo/ui/components'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import { useTRPC } from '@/trpc/client'
import { APPEARANCE_SAFE_PATH } from '@/lib/appearance/safe-mode'
import { headingType } from '@/lib/look'

import { appearanceErrorText } from './appearance-account'
import { appearanceText } from './appearance-texts'

/**
 * «Сбросить оформление» (docs/plan/109-appearance.md, §E.4, §E.7): locked in the platform's look,
 * so it can be read and pressed whatever the look has become. Asks once, then gives back the look
 * of Радити; «Мои оформления» stay.
 */
export function ResetButton({
  version,
  isDefault,
  onReset,
}: {
  version: number
  /** The account's look is the platform's already: nothing to reset. */
  isDefault: boolean
  onReset: (version: number) => void
}) {
  const trpc = useTRPC()
  const [asking, setAsking] = useState(false)
  const reset = useMutation(trpc.appearance.reset.mutationOptions())

  const close = () => {
    setAsking(false)
    reset.reset()
  }

  return (
    <LockedSurface sx={{ p: { xs: 2.5, sm: 4 }, bgcolor: 'background.paper' }}>
      <Typography component="h2" sx={{ ...headingType, fontSize: '1.0625rem' }}>
        {appearanceText.reset}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {appearanceText.resetHint}
      </Typography>
      <Button
        variant="outlined"
        color="error"
        disabled={version === 0 || isDefault}
        onClick={() => setAsking(true)}
        sx={{ mt: 2, minHeight: 44 }}
      >
        {appearanceText.reset}
      </Button>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
        {appearanceText.safeHint}
      </Typography>
      {/* A plain anchor: a prefetch of the route would switch the look off on its own. */}
      <Button component="a" href={APPEARANCE_SAFE_PATH} sx={{ mt: 1, minHeight: 44 }}>
        {appearanceText.safeLink}
      </Button>
      <Dialog open={asking} onClose={close} fullWidth maxWidth="xs" slotProps={lockedSlotProps}>
        <DialogTitle>{appearanceText.resetTitle}</DialogTitle>
        <DialogContent>
          <Typography>{appearanceText.resetBody}</Typography>
          {reset.isError ? (
            <Alert severity="error" sx={{ mt: 2 }}>
              {appearanceErrorText(reset.error, appearanceText.saveFailed)}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} sx={{ minHeight: 44 }}>
            {appearanceText.cancel}
          </Button>
          <Button
            variant="contained"
            color="error"
            loading={reset.isPending}
            onClick={() =>
              reset.mutate(
                { expectedVersion: version },
                {
                  onSuccess: (result) => {
                    close()
                    onReset(result.version)
                  },
                },
              )
            }
            sx={{ minHeight: 44 }}
          >
            {appearanceText.resetConfirm}
          </Button>
        </DialogActions>
      </Dialog>
    </LockedSurface>
  )
}
