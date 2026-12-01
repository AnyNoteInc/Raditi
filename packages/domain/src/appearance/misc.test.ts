import { describe, expect, it } from 'vitest'

import { readFeedRow, feedRowSchema } from '../tasks/client-feed.ts'
import { appearanceChangeLabel, feedAppearanceChangeText } from '../tasks/client-feed-labels.ts'
import { appearanceAgentCatalog, appearanceCatalog, appearanceCatalogEntry } from './catalog.ts'
import { feedAppearanceChangePayloadSchema } from './feed.ts'
import { bodyFontIds, headingFontIds } from './fonts.ts'
import { gradientTypes, patternIds } from './ids.ts'
import { appearanceLimits } from './limits.ts'
import { appearanceSection } from './section.ts'
import { APPEARANCE_CODE_PREFIX, decodeAppearanceCode, encodeAppearanceCode } from './share-code.ts'
import { appearanceSpecSchema, type AppearanceSpec } from './schema.ts'

const imageId = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d00'

describe('the code of a look (§E.2, Оф29)', () => {
  it('goes round', () => {
    const spec: AppearanceSpec = {
      v: 1,
      preset: 'sea',
      colors: { accent: '#2f6feb', tint: 0.4 },
      text: { body: 'onest' },
      background: { kind: 'motion', preset: 'waves', colors: [{ role: 'accent' }, '#000000'] },
    }
    const code = encodeAppearanceCode(spec)
    expect(code?.startsWith(APPEARANCE_CODE_PREFIX)).toBe(true)
    expect(code).toMatch(/^RDT1\.[A-Za-z0-9_-]+$/)
    expect(decodeAppearanceCode(code ?? '')).toEqual({ ok: true, spec })
    // Canonical: the order of keys does not change the code.
    expect(encodeAppearanceCode({ text: { body: 'onest' }, ...spec })).toBe(code)
  })

  it('drops the picture of the client', () => {
    const code = encodeAppearanceCode({ v: 1, background: { kind: 'image', imageId } }) ?? ''
    expect(code).not.toContain(Buffer.from(imageId).toString('base64url').slice(0, 12))
    expect(decodeAppearanceCode(code)).toEqual({
      ok: true,
      spec: { v: 1, background: { kind: 'solid' } },
    })
    const forged = `RDT1.${Buffer.from(JSON.stringify({ v: 1, background: { kind: 'image', imageId } })).toString('base64url')}`
    expect(decodeAppearanceCode(forged)).toEqual({
      ok: true,
      spec: { v: 1, background: { kind: 'solid' } },
    })
  })

  it('refuses a forgery, another version and a code too long', () => {
    const encode = (value: unknown) =>
      `RDT1.${Buffer.from(JSON.stringify(value)).toString('base64url')}`
    expect(decodeAppearanceCode('hello')).toEqual({ ok: false, reason: 'format' })
    expect(decodeAppearanceCode('RDT2.e30')).toEqual({ ok: false, reason: 'version' })
    expect(decodeAppearanceCode('RDT1.!!!!')).toEqual({ ok: false, reason: 'format' })
    expect(decodeAppearanceCode(`RDT1.${Buffer.from('{not json').toString('base64url')}`)).toEqual({
      ok: false,
      reason: 'format',
    })
    expect(decodeAppearanceCode(encode({ v: 1, colors: { accent: 'url(x)' } }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(decodeAppearanceCode(encode({ v: 1, css: '</style>' }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(decodeAppearanceCode(`RDT1.${'A'.repeat(appearanceLimits.codeChars)}`)).toEqual({
      ok: false,
      reason: 'length',
    })
  })
})

describe('the section of the instructions (§C.7)', () => {
  it('speaks only of the client’s cabinet and names the tools', () => {
    const text = appearanceSection()
    expect(text.startsWith("\n## The look of the client's cabinet («Оформление»)\n")).toBe(true)
    expect(text.endsWith('\n')).toBe(true)
    for (const piece of [
      'raditi_appearance_get',
      'raditi_appearance_check',
      'raditi_appearance_set',
      'colorsFrom',
      'colorsFromImage',
      'never their website',
      '«Вернуть как было»',
      'at most 5 changes a turn',
    ])
      expect(text).toContain(piece)
    // No bare «тема» (Оф1): the word means a WordPress theme or a topic of Telegram there.
    expect(text).not.toMatch(/тем[аыу]/u)
  })
})

describe('the card of a change (§C.4)', () => {
  const payload = {
    v: 1,
    changeId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de1',
    outcome: 'applied',
    areas: ['scheme', 'colors', 'text', 'background'],
    preset: null,
    scheme: 'dark',
    background: { kind: 'motion', preset: 'aurora' },
    swatches: null,
    adjusted: 2,
  } as const

  it('is a feed row of its own', () => {
    expect(feedAppearanceChangePayloadSchema.safeParse(payload).success).toBe(true)
    expect(feedRowSchema.safeParse({ type: 'feed.appearance_change', payload }).success).toBe(true)
    expect(
      feedAppearanceChangePayloadSchema.safeParse({ ...payload, note: 'free text' }).success,
    ).toBe(false)
    expect(readFeedRow('feed.appearance_change', payload)).toMatchObject({
      type: 'feed.appearance_change',
      outcome: 'applied',
    })
    expect(
      readFeedRow('feed.appearance_change', { ...payload, outcome: 'exploded' }),
    ).toMatchObject({ outcome: 'left' })
  })

  it('is told by the platform from the enums', () => {
    expect(appearanceChangeLabel(payload)).toBe('тёмная схема, цвета, шрифты и фон «Сияние»')
    expect(feedAppearanceChangeText(payload)).toBe(
      'Оформление кабинета изменено: тёмная схема, цвета, шрифты и фон «Сияние».',
    )
    expect(
      appearanceChangeLabel({ areas: ['preset'], preset: 'sea', scheme: null, background: null }),
    ).toBe('готовое оформление «Море»')
    expect(
      feedAppearanceChangeText({
        ...payload,
        outcome: 'proposed',
        reason: 'not_asked',
        areas: ['colors'],
      }),
    ).toBe('Агент предлагает новое оформление кабинета: цвета.')
    expect(feedAppearanceChangeText({ ...payload, outcome: 'left', reason: 'off' })).toBe(
      'Оформление не изменено: вы запретили агенту его менять.',
    )
    expect(feedAppearanceChangeText({ ...payload, outcome: 'left', reason: undefined })).toBe(
      'Оформление не изменено: ответ агента оборвался.',
    )
  })
})

describe('the catalog (§A.3–§B.2)', () => {
  it('names every field once, in Russian, and keeps roles from the agent', () => {
    const paths = appearanceCatalog.map((entry) => entry.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const entry of appearanceCatalog) expect(entry.name).toMatch(/^[А-ЯЁ]/)
    expect(appearanceCatalogEntry('roles.text')?.who).toEqual(['user'])
    const agent = appearanceAgentCatalog()
    expect(agent.some((entry) => entry.path.startsWith('roles.'))).toBe(false)
    expect(agent.find((entry) => entry.path === 'colors.tint')).toEqual({
      path: 'colors.tint',
      name: 'Насыщенность оттенка',
      range: { min: 0, max: 1.5, step: 0.05 },
    })
  })

  it('names only real variants of the background a field works for', () => {
    const variants: Record<string, readonly string[]> = {
      gradient: gradientTypes,
      pattern: patternIds,
    }
    const scoped = appearanceCatalog.filter((entry) => entry.appliesTo !== undefined)
    expect(scoped.map((entry) => entry.path).sort()).toEqual([
      'background.gradient.angle',
      'background.gradient.center',
      'background.pattern.angle',
      'background.pattern.weight',
    ])
    for (const entry of scoped) {
      const known = variants[entry.backgroundKind ?? ''] ?? []
      for (const variant of entry.appliesTo ?? []) expect(known, entry.path).toContain(variant)
    }
    // The radial gradient has no angle; the linear one and the mesh no centre.
    expect(appearanceCatalogEntry('background.gradient.angle')?.appliesTo).not.toContain('radial')
    expect(appearanceCatalogEntry('background.gradient.center')?.appliesTo).toEqual([
      'radial',
      'conic',
    ])
    expect(
      appearanceAgentCatalog().find((entry) => entry.path === 'background.pattern.angle')
        ?.appliesTo,
    ).toEqual(['grid', 'lines', 'diagonal', 'cross'])
  })

  it('has defaults the schema takes', () => {
    for (const entry of appearanceCatalog) {
      if (entry.type !== 'enum' || entry.path.startsWith('background')) continue
      const [group, field] = entry.path.split('.')
      const spec =
        field === undefined
          ? { v: 1, [entry.path]: entry.default }
          : { v: 1, [group as string]: { [field]: entry.default } }
      expect(appearanceSpecSchema.safeParse(spec).success, entry.path).toBe(true)
    }
    expect(headingFontIds).toEqual(expect.arrayContaining([...bodyFontIds, 'unbounded']))
  })
})
