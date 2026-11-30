'use client'

import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import { hexInSchema } from '@repo/domain/appearance'
import { useId, useState, type ChangeEvent } from 'react'

import { radius } from '@/lib/look'

import { appearanceText } from './appearance-texts'

/**
 * A colour of the look (docs/plan/109-appearance.md, §E.7): the browser's own picker and the code
 * as text. Only a valid `#rrggbb` leaves the field; a wrong code says in words what it takes.
 */
export function ColourField({
  name,
  value,
  onChange,
  disabled = false,
  describedBy,
}: {
  /** What the colour is for: the visible label and the names of both controls. */
  name: string
  /** `#rrggbb`. */
  value: string
  onChange: (hex: string) => void
  disabled?: boolean
  describedBy?: string
}) {
  const id = useId()
  const [text, setText] = useState(value)
  const [error, setError] = useState(false)
  const [given, setGiven] = useState(value)

  // A value from outside (a ready look, «Как было») replaces what is typed.
  if (value !== given) {
    setGiven(value)
    setText(value)
    setError(false)
  }

  const commit = (raw: string) => {
    const parsed = hexInSchema.safeParse(raw.trim())
    if (!parsed.success) {
      setError(true)
      return
    }
    setError(false)
    if (parsed.data !== value) onChange(parsed.data)
  }

  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start', minWidth: 0 }}>
      <Box
        component="label"
        sx={{
          position: 'relative',
          flexShrink: 0,
          width: 44,
          height: 44,
          borderRadius: radius(12),
          border: 1,
          borderColor: 'divider',
          bgcolor: value,
          cursor: disabled ? 'default' : 'pointer',
          '&:has(input:focus-visible)': {
            outline: 'var(--look-focus-width, 2px) solid',
            outlineColor: 'var(--mui-palette-brand-focus, currentColor)',
            outlineOffset: 2,
          },
        }}
      >
        <Box
          component="input"
          type="color"
          value={value}
          disabled={disabled}
          aria-label={appearanceText.colourPick(name)}
          aria-describedby={describedBy}
          onChange={(event: ChangeEvent<HTMLInputElement>) => commit(event.target.value)}
          sx={{
            position: 'absolute',
            // Over the 1px border too: the input itself is the 44px hit area.
            inset: -1,
            width: 'calc(100% + 2px)',
            height: 'calc(100% + 2px)',
            m: 0,
            opacity: 0,
            cursor: 'inherit',
          }}
        />
      </Box>
      <TextField
        id={id}
        size="small"
        label={appearanceText.colourHex(name)}
        value={text}
        disabled={disabled}
        error={error}
        helperText={error ? appearanceText.colourInvalid : undefined}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => commit(text)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit(text)
          }
        }}
        slotProps={{
          htmlInput: {
            spellCheck: false,
            autoComplete: 'off',
            maxLength: 7,
          },
        }}
        sx={{ flex: 1, minWidth: 0, maxWidth: 220, '& .MuiInputBase-root': { minHeight: 44 } }}
      />
    </Stack>
  )
}
