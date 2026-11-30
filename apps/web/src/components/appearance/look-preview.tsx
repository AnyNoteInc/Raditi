'use client'

import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import { backdropCss } from '@repo/ui/backdrop'
import { safeTokens, type AppThemeTokens } from '@repo/ui/theme'
import type { CSSProperties } from 'react'

import { radius } from '@/lib/look'

// A miniature of a look (docs/plan/109-appearance.md, §E.7): a rail, a card with a heading and lines,
// a button of the accent, over the ground. Its colours are custom properties set on the element
// from tokens ui checks again (`safeTokens`); nothing else of the look reaches the style.

type Scheme = 'light' | 'dark'

function variables(tokens: AppThemeTokens, scheme: Scheme): CSSProperties {
  const colours = tokens[scheme]
  const layer = backdropCss(tokens.backdrop, scheme)?.layer
  return {
    '--lp-ground': colours.ground,
    '--lp-surface': colours.surface,
    '--lp-plate': colours.plate,
    '--lp-text': colours.text,
    '--lp-muted': colours.divider,
    '--lp-accent': colours.accent,
    '--lp-highlight': colours.highlight,
    backgroundColor: layer?.backgroundColor ?? colours.ground,
    backgroundImage: layer?.backgroundImage ?? 'none',
    backgroundSize: layer?.backgroundSize ?? 'auto',
    backgroundPosition: layer?.backgroundPosition ?? '0% 0%',
  } as CSSProperties
}

function Half({ tokens, scheme, clip }: { tokens: AppThemeTokens; scheme: Scheme; clip: boolean }) {
  return (
    <Box
      style={variables(tokens, scheme)}
      sx={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        gap: '6%',
        p: '8%',
        ...(clip ? { clipPath: 'inset(0 0 0 50%)' } : {}),
      }}
    >
      <Box
        sx={{ width: '12%', flexShrink: 0, bgcolor: 'var(--lp-plate)', borderRadius: radius(4) }}
      />
      <Stack
        spacing={0.75}
        sx={{
          flex: 1,
          minWidth: 0,
          p: '7%',
          bgcolor: 'var(--lp-surface)',
          // The corners of the look shown, not of the page around it.
          borderRadius: `calc(6px * ${tokens.radiusScale})`, // appearance: fixed
        }}
      >
        <Box
          sx={{
            width: '58%',
            height: 6,
            borderRadius: radius(2),
            bgcolor: 'var(--lp-text)',
          }}
        />
        <Box
          sx={{ width: '84%', height: 4, borderRadius: radius(2), bgcolor: 'var(--lp-muted)' }}
        />
        <Box
          sx={{ width: '66%', height: 4, borderRadius: radius(2), bgcolor: 'var(--lp-muted)' }}
        />
        <Stack direction="row" spacing={0.5} sx={{ pt: 0.5 }}>
          <Box
            sx={{
              width: '34%',
              height: 9,
              borderRadius: tokens.buttons === 'pill' ? '999px' : radius(3),
              bgcolor: 'var(--lp-accent)',
            }}
          />
          <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: 'var(--lp-highlight)' }} />
        </Stack>
      </Stack>
    </Box>
  )
}

/**
 * The miniature: one scheme, or for `system` the light half and the dark half side by side. Purely
 * decorative: the name of the look is its card's label.
 */
export function LookPreview({
  tokens,
  scheme,
  height = { xs: 72, sm: 96 },
}: {
  tokens: AppThemeTokens
  scheme: Scheme | 'system'
  height?: number | Record<string, number>
}) {
  const safe = safeTokens(tokens)
  const schemes: Scheme[] = scheme === 'system' ? ['light', 'dark'] : [scheme]
  return (
    <Box aria-hidden="true" sx={{ position: 'relative', height, overflow: 'hidden' }}>
      {schemes.map((one, index) => (
        <Half key={one} tokens={safe} scheme={one} clip={index === 1} />
      ))}
    </Box>
  )
}
