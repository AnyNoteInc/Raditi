import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { appearanceFonts } from '@repo/domain/appearance'
import { FONT_STACKS } from '@repo/ui/theme'
import { describe, expect, it } from 'vitest'

// The fonts of the look (docs/plan/109-appearance.md, §A.7, Оф14): each package has a cyrillic
// subset and declares the family `FONT_STACKS` names first; the cabinet imports every one that is
// not on every page already, and the faces stay under 60 KB of CSS.

const web = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, web)), 'utf8')

const packages: Record<keyof typeof FONT_STACKS, string> = {
  golos: 'golos-text',
  onest: 'onest',
  inter: 'inter',
  manrope: 'manrope',
  rubik: 'rubik',
  nunito: 'nunito',
  commissioner: 'commissioner',
  geologica: 'geologica',
  montserrat: 'montserrat',
  literata: 'literata',
  lora: 'lora',
  'source-serif-4': 'source-serif-4',
  unbounded: 'unbounded',
  comfortaa: 'comfortaa',
  'playfair-display': 'playfair-display',
  'jetbrains-mono': 'jetbrains-mono',
  'fira-code': 'fira-code',
  'roboto-mono': 'roboto-mono',
}
/** Loaded by the root layout for every page. */
const everyPage = new Set(['golos', 'unbounded', 'jetbrains-mono'])

const css = (id: keyof typeof FONT_STACKS) =>
  read(`node_modules/@fontsource-variable/${packages[id]}/index.css`)
const family = (text: string) => /font-family:\s*'([^']+)'/.exec(text)?.[1]

describe('the fonts of the look', () => {
  it('lists the same fonts as the domain', () => {
    expect(Object.keys(packages).sort()).toEqual(Object.keys(appearanceFonts).sort())
  })

  it.each(Object.keys(packages) as (keyof typeof FONT_STACKS)[])(
    '%s has cyrillic and the family its stack names',
    (id) => {
      const text = css(id)
      expect(text).toMatch(/cyrillic/)
      const name = family(text)
      expect(name).toBeDefined()
      const globals = read('src/app/globals.css')
      // The three of every page are named through their variables, declared in globals.css.
      const stack = FONT_STACKS[id]
      const variable = /^var\((--font-[a-z]+),/.exec(stack)?.[1]
      if (variable) expect(globals).toContain(`${variable}: '${name}'`)
      else expect(stack.startsWith(`"${name}",`)).toBe(true)
    },
  )

  it('imports every other font in the cabinet, and only there', () => {
    const imports = read('src/app/(protected)/appearance-fonts.css')
    for (const id of Object.keys(packages) as (keyof typeof FONT_STACKS)[]) {
      const line = `@import '@fontsource-variable/${packages[id]}/index.css';`
      if (everyPage.has(id)) expect(imports).not.toContain(line)
      else expect(imports).toContain(line)
    }
    expect(read('src/app/(protected)/layout.tsx')).toContain("import './appearance-fonts.css'")
  })

  it('keeps the @font-face CSS of the extra fonts under 60 KB', () => {
    const bytes = (Object.keys(packages) as (keyof typeof FONT_STACKS)[])
      .filter((id) => !everyPage.has(id))
      .reduce((sum, id) => sum + Buffer.byteLength(css(id)), 0)
    expect(bytes).toBeLessThan(60 * 1024)
  })
})
