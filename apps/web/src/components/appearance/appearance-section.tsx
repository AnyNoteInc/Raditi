'use client'

import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { appearanceCatalogEntry, type AppearanceSpec } from '@repo/domain/appearance'
import { useId, type ReactNode } from 'react'

import { headingType } from '@/lib/look'

import { CatalogField, type CatalogFieldProps } from './catalog-field'
import { effectiveValue, withSpecValue } from './spec-edit'

/** What every section of the editor takes: the spec on screen and how to change it. */
export type SectionProps = {
  spec: AppearanceSpec
  onChange: (next: AppearanceSpec) => void
}

/** One section of «Оформление»: a heading of level 2, a line of what it is, its controls. */
export function AppearanceSection({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <Box component="section" aria-labelledby={id} sx={{ p: { xs: 2.5, sm: 4 }, minWidth: 0 }}>
      <Typography id={id} component="h2" sx={{ ...headingType, fontSize: '1.0625rem' }}>
        {title}
      </Typography>
      {hint ? (
        <Typography color="text.secondary" variant="body2" sx={{ mt: 0.5 }}>
          {hint}
        </Typography>
      ) : null}
      <Stack spacing={3} sx={{ mt: 3, minWidth: 0 }}>
        {children}
      </Stack>
    </Box>
  )
}

/** The control of the catalog at `path` of the spec, reading and writing the spec. */
export function SpecField({
  path,
  spec,
  onChange,
  ...rest
}: SectionProps & { path: string } & Omit<CatalogFieldProps, 'entry' | 'value' | 'onChange'>) {
  const entry = appearanceCatalogEntry(path)
  if (!entry) return null
  return (
    <CatalogField
      entry={entry}
      value={effectiveValue(spec, path)}
      onChange={(value) => onChange(withSpecValue(spec, path, value))}
      {...rest}
    />
  )
}
