'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import {
  colourRoleNames,
  colourRoleRefs,
  type ColourRoleRef,
  type ColourValue,
} from '@repo/domain/appearance'
import { useId } from 'react'

import { ColourField } from './colour-field'

// A colour of the background (docs/plan/109-appearance.md, §B.1): one of the look's roles — it
// follows the accent and the scheme by itself — or the client's own `#rrggbb`. A value with a hex
// for each scheme (set by the agent) is shown by its light one; changing it sets one for both.

export const backgroundColourText = Object.freeze({
  own: 'Свой цвет',
  none: 'Нет',
  perScheme: 'Сейчас разные цвета для светлой и тёмной схемы. Новый цвет будет общим.',
  add: 'Добавить цвет',
  remove: (name: string) => `Убрать «${name}»`,
  item: (name: string, index: number) => `${name} ${index}`,
})

const OWN = 'own'
const NONE = 'none'
/** The hex a client starts from when switching a role to their own colour. */
const START_HEX = '#ff6b24'

const isRole = (value: unknown): value is { role: ColourRoleRef } =>
  typeof value === 'object' &&
  value !== null &&
  'role' in value &&
  colourRoleRefs.includes((value as { role: ColourRoleRef }).role)

const isPair = (value: unknown): value is { light: string; dark: string } =>
  typeof value === 'object' && value !== null && 'light' in value && 'dark' in value

function hexOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (isPair(value)) return value.light
  return START_HEX
}

export function BackgroundColourField({
  name,
  value,
  onChange,
  roles = colourRoleRefs,
  optional = false,
}: {
  name: string
  value: ColourValue | null | undefined
  /** undefined — «Нет» of an optional colour. */
  onChange: (value: ColourValue | undefined) => void
  roles?: readonly ColourRoleRef[]
  /** The colour may be absent («Подкрасить»). */
  optional?: boolean
}) {
  const id = useId()
  const mode = value == null ? NONE : isRole(value) ? value.role : OWN
  return (
    <Stack spacing={1.5} sx={{ minWidth: 0 }}>
      <TextField
        select
        label={name}
        value={mode}
        onChange={(event) => {
          const next = event.target.value
          if (next === NONE) onChange(undefined)
          else if (next === OWN) onChange(hexOf(value))
          else {
            const role = roles.find((one) => one === next)
            if (role) onChange({ role })
          }
        }}
        sx={{ maxWidth: 360, '& .MuiInputBase-root': { minHeight: 44 } }}
      >
        {optional ? (
          <MenuItem value={NONE} sx={{ minHeight: 44 }}>
            {backgroundColourText.none}
          </MenuItem>
        ) : null}
        {roles.map((role) => (
          <MenuItem key={role} value={role} sx={{ minHeight: 44 }}>
            {colourRoleNames[role]}
          </MenuItem>
        ))}
        <MenuItem value={OWN} sx={{ minHeight: 44 }}>
          {backgroundColourText.own}
        </MenuItem>
      </TextField>
      {mode === OWN ? (
        <Box>
          <ColourField name={name} value={hexOf(value)} onChange={onChange} describedBy={id} />
          {isPair(value) ? (
            <Typography id={id} variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {backgroundColourText.perScheme}
            </Typography>
          ) : null}
        </Box>
      ) : null}
    </Stack>
  )
}

/** A list of colours of the background (stops of a gradient, colours of a living one). */
export function BackgroundColourList({
  name,
  value,
  min,
  max,
  onChange,
  roles = colourRoleRefs,
}: {
  name: string
  value: readonly ColourValue[]
  min: number
  max: number
  onChange: (value: ColourValue[]) => void
  roles?: readonly ColourRoleRef[]
}) {
  const labelId = useId()
  return (
    <Box role="group" aria-labelledby={labelId}>
      <Typography id={labelId} component="span" sx={{ display: 'block', fontWeight: 500 }}>
        {name}
      </Typography>
      <Stack spacing={2} sx={{ mt: 1.5 }}>
        {value.map((colour, index) => {
          const itemName = backgroundColourText.item(name, index + 1)
          return (
            <Stack
              // The order is the list's own: an index is its identity.
              key={index}
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{ alignItems: { sm: 'flex-start' }, minWidth: 0 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <BackgroundColourField
                  name={itemName}
                  value={colour}
                  roles={roles}
                  onChange={(next) => {
                    if (next === undefined) return
                    onChange(value.map((one, at) => (at === index ? next : one)))
                  }}
                />
              </Box>
              {value.length > min ? (
                <Button
                  variant="text"
                  color="inherit"
                  onClick={() => onChange(value.filter((_one, at) => at !== index))}
                  sx={{ minHeight: 44, alignSelf: 'flex-start' }}
                >
                  {backgroundColourText.remove(itemName)}
                </Button>
              ) : null}
            </Stack>
          )
        })}
      </Stack>
      {value.length < max ? (
        <Button
          variant="outlined"
          onClick={() => onChange([...value, value.at(-1) ?? { role: 'accent' }])}
          sx={{ minHeight: 44, mt: 1.5 }}
        >
          {backgroundColourText.add}
        </Button>
      ) : null}
    </Box>
  )
}
