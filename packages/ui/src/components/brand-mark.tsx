'use client'

import Box from '@mui/material/Box'

import { FONT_STACKS } from '../theme/font-stacks.ts'
import { AnimatedBrandSymbol } from './animated-brand-symbol.tsx'

export type BrandMarkProps = {
  /** Diameter of the circular mark, px. */
  size?: number
  /** Show the «Радити» wordmark next to the mark. */
  withWordmark?: boolean
}

/** The brand symbol keeps its amber and ink colours in both themes. */
export function BrandMark({ size = 32, withWordmark = true }: BrandMarkProps) {
  return (
    <Box
      component="span"
      role="img"
      aria-label="Радити"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: `${Math.round(size * 0.3)}px`,
        color: 'text.primary',
        verticalAlign: 'middle',
      }}
    >
      <AnimatedBrandSymbol size={size} />
      {withWordmark ? (
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            // The Raditi sign keeps its own face under any appearance (plan 109, §A.11).
            fontFamily: FONT_STACKS.unbounded,
            fontWeight: 700,
            fontSize: `${Math.round(size * 0.5625)}px`,
            letterSpacing: '-0.02em',
            lineHeight: 1,
          }}
        >
          Радити
        </Box>
      ) : null}
    </Box>
  )
}
