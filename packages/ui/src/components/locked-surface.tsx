import Box, { type BoxProps } from '@mui/material/Box'

import { LOCKED_ATTRIBUTE } from '../theme/locked-styles.ts'
import { fontFamilies } from '../theme/tokens.ts'

export { LOCKED_ATTRIBUTE }

/**
 * For the root slot of a `Dialog`, `Menu` or `Popover` that must keep the platform's look: their
 * portal leaves the locked surface that opens them. `slotProps={{ ...lockedSlotProps, … }}`.
 */
export const lockedSlotProps = { root: { [LOCKED_ATTRIBUTE]: '' } } as const

export type LockedSurfaceProps = BoxProps

/**
 * A surface in the platform's look under any appearance (plan 109, Оф8): confirmations and their
 * signed cards, payments and plans, consents. `UiProvider` declares the platform's variables on
 * every `[data-appearance-locked]`. The colour and the font are declared again here: they are
 * inherited as values computed in the appearance's look, not as variables.
 */
export function LockedSurface({ sx, ...props }: LockedSurfaceProps) {
  return (
    <Box
      {...{ [LOCKED_ATTRIBUTE]: '' }}
      {...props}
      sx={[
        { color: 'var(--mui-palette-text-primary)', fontFamily: fontFamilies.body },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    />
  )
}
