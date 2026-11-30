'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { useId } from 'react'

import { AppearanceSection, SpecField, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { useDeviceMotion, useTouchScreen } from './backdrop/backdrop-context'
import { writeDeviceMotion } from './backdrop/device-motion'
import { useBackdropMotion } from './backdrop-motion'

/**
 * «Движение» (docs/plan/109-appearance.md, §A.6, §B.5): the account's motion of the interface, and
 * for this device only whether a living background may move (Оф12) — kept in `localStorage`, not
 * in the draft — with the pause of the background while one runs.
 */
export function MotionSection({ spec, onChange }: SectionProps) {
  // The one store of the device's record, the same the shell and the backdrop read.
  const device = useDeviceMotion()
  const touch = useTouchScreen()
  const motion = useBackdropMotion()
  const hintId = useId()
  // A touch device waits for this switch (Оф12); elsewhere «auto» already moves.
  const animates = device.motion === 'on' || (device.motion === 'auto' && !touch)

  return (
    <AppearanceSection title={appearanceText.motion} hint={appearanceText.motionHint}>
      <SpecField path="motion.interface" spec={spec} onChange={onChange} />
      <Box>
        <FormControlLabel
          control={
            <Switch
              checked={animates}
              onChange={(_event, on) =>
                writeDeviceMotion((current) =>
                  on ? { motion: 'on', paused: current.paused } : { ...current, motion: 'off' },
                )
              }
              slotProps={{ input: { 'aria-describedby': hintId } }}
            />
          }
          label={appearanceText.deviceMotion}
          sx={{ minHeight: 44, ml: 0, gap: 1 }}
        />
        <Typography id={hintId} variant="body2" color="text.secondary">
          {appearanceText.deviceMotionHint}
        </Typography>
        {device.economy === 'auto' && device.motion !== 'off' ? (
          <Box role="status" sx={{ mt: 1.5 }}>
            <Typography variant="body2">{appearanceText.deviceEconomy}</Typography>
            <Button
              variant="text"
              onClick={() =>
                writeDeviceMotion((current) => ({ motion: current.motion, paused: current.paused }))
              }
              sx={{ minHeight: 44, mt: 0.5 }}
            >
              {appearanceText.deviceEconomyOn}
            </Button>
          </Box>
        ) : null}
        {motion?.running ? (
          <Button
            variant="outlined"
            onClick={() => motion.setPaused(!motion.paused)}
            sx={{ minHeight: 44, mt: 1.5 }}
          >
            {motion.paused ? appearanceText.motionStart : appearanceText.motionStop}
          </Button>
        ) : null}
      </Box>
    </AppearanceSection>
  )
}
