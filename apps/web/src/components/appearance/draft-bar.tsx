'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LockedSurface } from '@repo/ui/components'
import { useLayoutEffect, useRef, useState } from 'react'

import { radius } from '@/lib/look'

import { appearanceText } from './appearance-texts'

/**
 * «Изменения не сохранены · Сохранить · Отменить изменения» (docs/plan/109-appearance.md, §E.7, И4):
 * a card in the lower right corner of the window (§J, the owner's request of 01.12.2026), the whole
 * width of a phone, locked in the platform's look, so it can always be read and pressed, whatever
 * the draft paints. A box of its measured height in the flow keeps the end of the page from under
 * it, a warning of a conflict included. A save over a newer look offers to load the newer one.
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
  const card = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = card.current
    if (element === null) return
    const measure = () => setHeight(Math.ceil(element.getBoundingClientRect().height))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    // The card's measured height and its distance from the bottom of the window, a warning of a
    // conflict included; before the first measure, the height of the card without one.
    <Box
      data-draft-room=""
      sx={{ height: height === null ? { xs: 140, sm: 136 } : `${height + 24}px`, mt: 2 }}
    >
      <LockedSurface
        ref={card}
        role="region"
        aria-label={appearanceText.draftRegion}
        sx={{
          position: 'fixed',
          bottom: { xs: 8, md: 'calc(var(--cabinet-gap) + 16px)' },
          left: { xs: 8, sm: 'auto' },
          right: { xs: 8, md: 'calc(var(--cabinet-gap) + 16px + env(safe-area-inset-right))' },
          width: { sm: 'min(400px, calc(100vw - 32px))' },
          zIndex: 'appBar',
          p: { xs: 1.5, sm: 2 },
          bgcolor: 'background.paper',
          border: 1,
          borderColor: 'divider',
          borderRadius: radius(14),
          boxShadow: 3,
        }}
      >
        <Stack spacing={1} useFlexGap>
          <Typography role="status" sx={{ fontWeight: 600, minWidth: 0 }}>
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
    </Box>
  )
}
