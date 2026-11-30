import { describe, expect, it } from 'vitest'

import { artifactBlockContentProblem, artifactTitleSchema } from './blocks.ts'
import { artifactBlockPlacementProblem, artifactReleasedKinds } from './kinds.ts'
import { artifactTemplateOf, artifactTemplates } from './templates.ts'

describe('the templates of the gallery (Ар50)', () => {
  it('are of kinds that may be created, with blocks their kind accepts', () => {
    const ids = new Set<string>()
    for (const template of artifactTemplates) {
      expect(ids.has(template.id)).toBe(false)
      ids.add(template.id)
      // A kind not released yet keeps its template back until its view ships (88.25).
      if (!artifactReleasedKinds.includes(template.kind))
        expect(artifactTemplateOf(template.id)).toBeNull()
      expect(artifactTitleSchema.safeParse(template.title).success).toBe(true)
      expect(template.blocks.length).toBeGreaterThan(0)
      for (const block of template.blocks) {
        // A part of a screen stands in its frame, which the template names before it.
        const parent = block.parent
          ? template.blocks.find((each) => each.key === block.parent)
          : undefined
        if (block.parent) expect(parent?.kind).toBe('frame')
        expect(
          artifactBlockPlacementProblem(template.kind, block.kind, parent ? 'frame' : null),
        ).toBeNull()
        if (block.kind === 'section')
          expect(artifactTitleSchema.safeParse(block.heading).success).toBe(true)
        expect(artifactBlockContentProblem(block.kind, block.content)).toBeNull()
      }
    }
  })

  it('bring their own colours, never the variables of a brand (docs/plan/93-artifacts-trim.md, АТ5)', () => {
    for (const template of artifactTemplates)
      for (const block of template.blocks) expect(block.content).not.toContain('--brand-')
  })

  it('make «Калькулятор стоимости» a canvas of one screen, its settings at the top (АТ6)', () => {
    const calculator = artifactTemplateOf('cost-calculator')
    expect(calculator?.kind).toBe('canvas')
    const frames = calculator?.blocks.filter((block) => block.kind === 'frame') ?? []
    expect(frames).toHaveLength(1)
    expect(frames[0]?.props).toMatchObject({ path: '/' })
    for (const block of calculator?.blocks ?? []) {
      if (block.kind === 'settings') expect(block.parent).toBeUndefined()
      if (['html', 'style', 'script'].includes(block.kind)) expect(block.parent).toBe('calc')
    }
  })

  // Plan 102, И7: a fresh canvas of the template passes `artifact_layout` with no finding — the
  // button's words at 4.5:1 at least (normal text) and the links of the header 24 px high on a
  // phone. The full check is the render of verify:artifacts; this guards the two numbers.
  it('give «Холст для нового сайта» a readable button and touch targets of 24 px', () => {
    const style = artifactTemplateOf('new-site')?.blocks.find((b) => b.kind === 'style')?.content
    expect(style).toBeDefined()
    const css = style ?? ''
    const vars = new Map([...css.matchAll(/--([a-z]+):(#[0-9a-f]{6})/gu)].map((m) => [m[1], m[2]]))
    const rule = (selector: string) =>
      new RegExp(`(?:^|\\})${selector.replace('.', '\\.')}\\{([^}]*)\\}`, 'mu').exec(css)?.[1] ?? ''
    const value = (body: string, property: string) => {
      const raw = new RegExp(`(?:^|;)${property}:([^;]+)`, 'u').exec(body)?.[1]?.trim() ?? ''
      const named = /^var\(--([a-z]+)\)$/u.exec(raw)
      return named ? (vars.get(named[1] ?? '') ?? '') : raw
    }
    const luminance = (hex: string) => {
      const channel = (at: number) => {
        const v = Number.parseInt(hex.slice(at, at + 2), 16) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
    }
    const button = rule('.button')
    const [a, b] = [value(button, 'background'), value(button, 'color')].map((hex) =>
      luminance(hex === '#fff' ? '#ffffff' : hex),
    )
    expect((Math.max(a!, b!) + 0.05) / (Math.min(a!, b!) + 0.05)).toBeGreaterThanOrEqual(4.5)
    expect(Number.parseFloat(value(rule('.top a'), 'min-height'))).toBeGreaterThanOrEqual(24)
  })

  it('are found by their id', () => {
    expect(artifactTemplateOf('faq')?.title).toBe('Ответы на частые вопросы')
    expect(artifactTemplateOf('nothing')).toBeNull()
  })
})

describe('`@artifact:<id>` in the words of the client (Ар47)', () => {
  it('names each artifact once, in order, lower case, and nothing else', async () => {
    const { artifactMention, artifactMentionsOf } = await import('./section.ts')
    const a = '019F1A21-1800-7F00-8ABC-000000000001'
    const b = '019f1a21-1800-7f00-8abc-000000000002'
    expect(
      artifactMentionsOf(`Допиши @artifact:${a} и @artifact:${b}, ещё @artifact:${a}`),
    ).toEqual([a.toLowerCase(), b])
    expect(artifactMentionsOf('почта info@artifact.ru и @artifact:не-id')).toEqual([])
    expect(artifactMention(a)).toBe(`@artifact:${a.toLowerCase()}`)
  })
})
