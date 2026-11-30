'use client'

import Box from '@mui/material/Box'
import FormControlLabel from '@mui/material/FormControlLabel'
import MenuItem from '@mui/material/MenuItem'
import Slider from '@mui/material/Slider'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import type { SxProps, Theme } from '@mui/material/styles'
import type { AppearanceCatalogEntry, AppearanceCatalogValue } from '@repo/domain/appearance'
import { useId } from 'react'

import { plural } from '@/lib/plural'

import { ColourField } from './colour-field'

// A control of the look built from its entry of the domain's catalog (docs/plan/109, §E.7): a colour
// is a picker, a number a Slider that says its value in words, an enumeration buttons or a list, a
// flag a Switch. Every target is at least 44 px; everything works from the keyboard.

/** Buttons fit a phone of 390 px while the names are short; longer ones are a list. */
const BUTTONS_MAX_VALUES = 4
const BUTTONS_MAX_CHARS = 36

export function asButtons(values: readonly AppearanceCatalogValue[]): boolean {
  const chars = values.reduce((sum, value) => sum + value.name.length, 0)
  return values.length <= BUTTONS_MAX_VALUES && chars <= BUTTONS_MAX_CHARS
}

/** What a number of the catalog measures, by its path: the catalog itself names no units. */
export function numberUnit(path: string): 'degrees' | 'percent' | 'pixels' | 'plain' {
  if (path.endsWith('.angle')) return 'degrees'
  if (path.endsWith('.focusX') || path.endsWith('.focusY')) return 'percent'
  if (path === 'background.image.blur' || path === 'background.pattern.scale') return 'pixels'
  return 'plain'
}

/**
 * How a number reads aloud and under its Slider, with its unit: «160°», «50 %», «24 пикселя»;
 * a share (0…2) in percent.
 */
export function numberText(
  entry: { path?: string; min: number; max: number },
  value: number,
): string {
  const unit = entry.path ? numberUnit(entry.path) : 'plain'
  const shown = String(value).replace('.', ',')
  switch (unit) {
    case 'degrees':
      return `${shown}°`
    case 'percent':
      return `${shown} %`
    case 'pixels':
      return `${shown} ${plural(value, 'пиксель', 'пикселя', 'пикселей')}`
    default:
      if (entry.max <= 2 && entry.min >= 0) return `${Math.round(value * 100)} %`
      return shown
  }
}

export type CatalogFieldProps = {
  entry: AppearanceCatalogEntry
  value: unknown
  onChange: (value: unknown) => void
  /** The label shown; the catalog's name by default. */
  label?: string
  hint?: string
  /** The look of each value in a list or a button: a font shown in itself. */
  valueSx?: (id: string | number) => SxProps<Theme>
  /** Values to leave out (not offered yet). */
  hidden?: readonly (string | number)[]
  disabled?: boolean
}

export function CatalogField({
  entry,
  value,
  onChange,
  label = entry.name,
  hint,
  valueSx,
  hidden = [],
  disabled = false,
}: CatalogFieldProps) {
  const id = useId()
  const labelId = `${id}-label`
  const hintId = hint ? `${id}-hint` : undefined

  const heading = (
    <>
      <Typography id={labelId} component="span" sx={{ display: 'block', fontWeight: 500 }}>
        {label}
      </Typography>
      {hint ? (
        <Typography id={hintId} variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {hint}
        </Typography>
      ) : null}
    </>
  )

  switch (entry.type) {
    case 'enum': {
      const values = entry.values.filter((option) => !hidden.includes(option.id))
      const current = values.some((option) => option.id === value) ? value : entry.default
      if (asButtons(values))
        return (
          <Box>
            {heading}
            <ToggleButtonGroup
              exclusive
              value={current}
              disabled={disabled}
              aria-labelledby={labelId}
              aria-describedby={hintId}
              onChange={(_event, next: string | number | null) => {
                if (next !== null) onChange(next)
              }}
              sx={{ mt: 1, flexWrap: 'wrap', maxWidth: '100%' }}
            >
              {values.map((option) => (
                <ToggleButton
                  key={String(option.id)}
                  value={option.id}
                  sx={[
                    {
                      minHeight: 44,
                      px: 2,
                      textTransform: 'none',
                      fontWeight: 500,
                      // action.active is not a checked pair of the resolver; textMuted is.
                      color: 'text.secondary',
                      '&.Mui-selected, &.Mui-selected:hover': { color: 'text.primary' },
                    },
                    ...(valueSx ? [valueSx(option.id)].flat() : []),
                  ]}
                >
                  {option.name}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        )
      return (
        <Box>
          <TextField
            select
            fullWidth
            label={label}
            value={current}
            disabled={disabled}
            helperText={hint}
            onChange={(event) => {
              const chosen = values.find((option) => String(option.id) === event.target.value)
              if (chosen) onChange(chosen.id)
            }}
            slotProps={{
              select: {
                renderValue: (selected) => {
                  const chosen = values.find((option) => String(option.id) === String(selected))
                  return (
                    <Box component="span" sx={valueSx && chosen ? valueSx(chosen.id) : undefined}>
                      {chosen?.name}
                    </Box>
                  )
                },
              },
            }}
            sx={{ maxWidth: 360, '& .MuiInputBase-root': { minHeight: 44 } }}
          >
            {values.map((option) => (
              <MenuItem
                key={String(option.id)}
                value={option.id}
                sx={[{ minHeight: 44 }, ...(valueSx ? [valueSx(option.id)].flat() : [])]}
              >
                {option.name}
              </MenuItem>
            ))}
          </TextField>
        </Box>
      )
    }
    case 'number': {
      const number = typeof value === 'number' ? value : entry.default
      return (
        <Box>
          {heading}
          <Box sx={{ px: 1.5, maxWidth: 400 }}>
            <Slider
              value={number}
              min={entry.min}
              max={entry.max}
              step={entry.step}
              disabled={disabled}
              valueLabelDisplay="auto"
              valueLabelFormat={(current) => numberText(entry, current)}
              getAriaValueText={(current) => numberText(entry, current)}
              onChange={(_event, next) => {
                if (typeof next === 'number') onChange(next)
              }}
              slotProps={{
                input: { 'aria-labelledby': labelId, 'aria-describedby': hintId },
              }}
              sx={{ mt: 1, py: '20px' }}
            />
          </Box>
        </Box>
      )
    }
    case 'boolean':
      return (
        <Box>
          <FormControlLabel
            control={
              <Switch
                checked={value === true}
                disabled={disabled}
                onChange={(_event, checked) => onChange(checked)}
                slotProps={{ input: { 'aria-describedby': hintId } }}
              />
            }
            label={label}
            sx={{ minHeight: 44, ml: 0, gap: 1 }}
          />
          {hint ? (
            <Typography id={hintId} variant="body2" color="text.secondary">
              {hint}
            </Typography>
          ) : null}
        </Box>
      )
    case 'colour':
      return (
        <Box>
          {heading}
          <Box sx={{ mt: 1 }}>
            <ColourField
              name={label}
              value={typeof value === 'string' ? value : '#000000'}
              disabled={disabled}
              describedBy={hintId}
              onChange={onChange}
            />
          </Box>
        </Box>
      )
    default:
      // Colours of a background and pictures: the section of the background draws them.
      return null
  }
}
