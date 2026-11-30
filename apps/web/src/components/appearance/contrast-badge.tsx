'use client'

import Box from '@mui/material/Box'
import {
  contrastRatio,
  minContrast,
  type AppearanceRoleId,
  type ResolvedScheme,
} from '@repo/domain/appearance'

import { radius } from '@/lib/look'

import { appearanceText, contrastText } from './appearance-texts'

/** The pair a role is read against (§A.9): text roles «Читается», lines «Заметно». */
export type RoleContrast = { kind: 'reads' | 'visible'; ratio: number }

/** How well a role of a resolved scheme stands out, or null when it has nothing to stand on. */
export function roleContrast(scheme: ResolvedScheme, role: AppearanceRoleId): RoleContrast | null {
  const grounds = [scheme.background, scheme.surface, scheme.ground]
  switch (role) {
    case 'ground':
    case 'background':
    case 'surface':
      return { kind: 'reads', ratio: contrastRatio(scheme.text, scheme[role]) }
    case 'text':
    case 'textMuted':
    case 'accentText':
      return { kind: 'reads', ratio: minContrast(scheme[role], grounds) }
    case 'accent':
      return { kind: 'reads', ratio: contrastRatio(scheme.onAccent, scheme.accent) }
    case 'highlight':
      return { kind: 'reads', ratio: contrastRatio(scheme.onHighlight, scheme.highlight) }
    case 'bubble':
      return scheme.bubble === null
        ? null
        : { kind: 'reads', ratio: contrastRatio(scheme.onBubble, scheme.bubble) }
    case 'divider':
      return { kind: 'visible', ratio: contrastRatio(scheme.divider, scheme.surface) }
    case 'outline':
      return {
        kind: 'visible',
        ratio: minContrast(scheme.outline, [scheme.surface, scheme.background]),
      }
    case 'focus':
      return { kind: 'visible', ratio: minContrast(scheme.focus, grounds) }
  }
}

/** «Читается: 7,2 : 1» — what the resolver guarantees, in the client's words. */
export function ContrastBadge({ contrast }: { contrast: RoleContrast }) {
  const label = contrast.kind === 'reads' ? appearanceText.reads : appearanceText.visible
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        px: 1,
        py: 0.25,
        borderRadius: radius(8),
        border: 1,
        borderColor: 'divider',
        color: 'text.secondary',
        fontSize: '0.8125rem',
        whiteSpace: 'nowrap',
      }}
    >
      {`${label}: ${contrastText(contrast.ratio)}`}
    </Box>
  )
}
