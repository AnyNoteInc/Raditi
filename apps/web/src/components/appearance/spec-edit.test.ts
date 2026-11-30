import { appearanceSpecSchema, type AppearanceSpec } from '@repo/domain/appearance'
import { describe, expect, it } from 'vitest'

import {
  effectiveValue,
  hasOwnSettings,
  pinnedScheme,
  sameSpec,
  specValue,
  specWithPreset,
  withSpecValue,
} from './spec-edit'

const base: AppearanceSpec = { v: 1 }

describe('editing a spec of the look', () => {
  it('writes a value at its path and leaves the rest', () => {
    const next = withSpecValue({ v: 1, text: { body: 'lora' } }, 'colors.accent', '#2f6feb')
    expect(next).toEqual({ v: 1, text: { body: 'lora' }, colors: { accent: '#2f6feb' } })
    expect(appearanceSpecSchema.safeParse(next).success).toBe(true)
  })

  it('removes a value and the groups it leaves empty', () => {
    const spec = withSpecValue(base, 'roles.light.text', '#111111')
    expect(specValue(spec, 'roles.light.text')).toBe('#111111')
    expect(withSpecValue(spec, 'roles.light.text', undefined)).toEqual({ v: 1 })
  })

  it('reads the client, then the ready look, then the catalog', () => {
    expect(effectiveValue(base, 'colors.accent')).toBe('#ff6b24')
    expect(effectiveValue({ v: 1, preset: 'graphite' }, 'colors.accent')).toBe('#2f6feb')
    expect(
      effectiveValue({ v: 1, preset: 'graphite', colors: { accent: '#000000' } }, 'colors.accent'),
    ).toBe('#000000')
    expect(effectiveValue(base, 'text.headingWeight')).toBe(600)
  })

  it('starts a ready look anew, keeping a pinned scheme unless the look has its own', () => {
    const own: AppearanceSpec = { v: 1, scheme: 'light', colors: { accent: '#123456' } }
    expect(specWithPreset(own, 'forest')).toEqual({ v: 1, preset: 'forest', scheme: 'light' })
    expect(specWithPreset(own, 'midnight')).toEqual({ v: 1, preset: 'midnight' })
    expect(specWithPreset(own, 'raditi')).toEqual({ v: 1, scheme: 'light' })
  })

  it('tells the pinned scheme, from the spec or its ready look', () => {
    expect(pinnedScheme(base)).toBeNull()
    expect(pinnedScheme({ v: 1, scheme: 'device' })).toBeNull()
    expect(pinnedScheme({ v: 1, scheme: 'light' })).toBe('light')
    expect(pinnedScheme({ v: 1, preset: 'aurora' })).toBe('dark')
    expect(pinnedScheme({ v: 1, preset: 'aurora', scheme: 'device' })).toBeNull()
  })

  it('compares specs whatever the order of keys', () => {
    expect(
      sameSpec({ v: 1, colors: { tint: 1, accent: '#000000' } }, {
        colors: { accent: '#000000', tint: 1 },
        v: 1,
      } as AppearanceSpec),
    ).toBe(true)
    expect(hasOwnSettings({ v: 1, preset: 'sea', scheme: 'dark' })).toBe(false)
    expect(hasOwnSettings({ v: 1, preset: 'sea', text: { body: 'inter' } })).toBe(true)
  })
})
