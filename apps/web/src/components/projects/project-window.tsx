'use client'

import Dialog from '@mui/material/Dialog'
import { useTheme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import type { ReactNode } from 'react'

import { radius } from '@/lib/look'

/**
 * A window of a project (docs/plan/84-projects.md): the whole screen of a phone, a framed sheet of
 * `width` on anything wider. `titleId` — the id of the heading the children draw.
 */
export function ProjectWindow({
  open,
  onClose,
  titleId,
  width = 640,
  children,
}: {
  open: boolean
  onClose: () => void
  titleId: string
  width?: number
  children: ReactNode
}) {
  const fullScreen = useMediaQuery(useTheme().breakpoints.down('sm'))
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={fullScreen}
      aria-labelledby={titleId}
      maxWidth={false}
      slotProps={{
        paper: {
          sx: {
            width: '100%',
            maxWidth: { sm: width },
            m: { sm: 2 },
            border: { sm: 1 },
            borderColor: { sm: 'divider' },
            borderRadius: { xs: 0, sm: radius(14) },
          },
        },
      }}
    >
      {children}
    </Dialog>
  )
}
