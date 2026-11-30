'use client'

import ButtonBase from '@mui/material/ButtonBase'
import { LockedSurface } from '@repo/ui/components'

import { useBackdropMotion } from './backdrop-context'

export const backdropPauseText = {
  pause: 'Остановить движение фона',
  play: 'Запустить движение фона',
} as const

/** Two bars — the motion runs; a triangle — it stands. Drawn like the icons of the rail. */
function Glyph({ paused }: { paused: boolean }) {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paused ? 'M8 5v14l11-7L8 5Z' : 'M9 5v14M15 5v14'} />
    </svg>
  )
}

/**
 * The pause of a moving background (docs/plan/109-appearance.md, §B.5, WCAG 2.2.2): at the foot
 * of the rail over the credits, 44 px, in the platform's look under any appearance. It is there
 * only while the background moves and the viewer can start or stop it — from `md`, where the rail
 * and the background are; the choice is kept on this device.
 */
export function BackdropPauseButton() {
  const { pausable, paused, setPaused } = useBackdropMotion()
  if (!pausable) return null
  // A toggle keeps one name and says its state by `aria-pressed` (WAI-ARIA APG «Button»): a name
  // that flips with the state would read «Запустить…, нажата» while the motion stands. The hint
  // under the pointer says what a click does.
  const hint = paused ? backdropPauseText.play : backdropPauseText.pause
  return (
    <LockedSurface
      sx={{
        display: { xs: 'none', md: 'flex' },
        flexShrink: 0,
        bgcolor: 'transparent',
      }}
    >
      <ButtonBase
        aria-label={backdropPauseText.pause}
        aria-pressed={paused}
        title={hint}
        onClick={() => setPaused(!paused)}
        sx={{
          width: 44,
          height: 44,
          borderRadius: '50%',
          color: 'text.secondary',
          '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
          '&.Mui-focusVisible': {
            outline: '2px solid var(--mui-palette-brand-focus)',
            outlineOffset: 2,
          },
        }}
      >
        <Glyph paused={paused} />
      </ButtonBase>
    </LockedSurface>
  )
}
