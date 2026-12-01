import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { focusRing, motionMs, radius } from '@/lib/look'

import { REACH_CONTROLS, reachAllows } from './appearance/reach-flags'
import { applyEdits, remOf, scanReach, withLookImport } from './appearance/reach-scan'

// The literal sizes of the cabinet follow an appearance (docs/plan/109-appearance.md, §A.10,
// Оф15): no numeric `fontSize` (MUI makes pixels of it), no pixel `borderRadius` but a pill, no
// millisecond in a transition or an animation, no `brandColors.` outside the fixed pages. A size
// kept on purpose carries `// appearance: fixed`; the landing and the content sheets keep theirs.

const src = fileURLToPath(new URL('..', import.meta.url))

function* walk(directory: string): Generator<string> {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) yield* walk(path)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
      yield path
    }
  }
}

const sources = ['components', 'app'].flatMap((root) =>
  [...walk(join(src, root))].map((file) => ({
    path: relative(src, file).split('\\').join('/'),
    text: readFileSync(file, 'utf8'),
  })),
)

describe('the reach of an appearance', () => {
  it('finds the sources', () => {
    expect(sources.length).toBeGreaterThan(200)
    expect(sources.some(({ path }) => path === 'components/application/cabinet-shell.tsx')).toBe(
      true,
    )
  })

  it('leaves no literal size the look cannot reach', { timeout: 60_000 }, () => {
    const left = sources.flatMap(({ path, text }) => {
      return scanReach(text, path)
        .findings.filter((finding) => !finding.fixed)
        .map((finding) => `${path}:${finding.line} ${finding.kind} ${finding.text}`)
    })
    expect(left).toEqual([])
  })
})

describe('scanReach', () => {
  const rewrite = (code: string, path = 'components/x/y.tsx') => {
    const scan = scanReach(code, path)
    return withLookImport(applyEdits(code, scan.edits), scan.helpers)
  }

  it('turns a font size into rem of the same pixels', () => {
    expect(remOf(17)).toBe("'1.0625rem'")
    expect(remOf(13.5)).toBe("'0.84375rem'")
    expect(
      rewrite('const a = { fontSize: 17, b: { fontSize: { xs: 15, md: big ? 26 : 22 } } }'),
    ).toBe(
      "const a = { fontSize: '1.0625rem', b: { fontSize: { xs: '0.9375rem', md: big ? '1.625rem' : '1.375rem' } } }",
    )
    expect(
      rewrite('const fontSize = big ? { xs: 18 } : 16\nconst sectionTitleSize = { md: 30 }'),
    ).toBe(
      "const fontSize = big ? { xs: '1.125rem' } : '1rem'\nconst sectionTitleSize = { md: '1.875rem' }",
    )
    expect(rewrite("const a = { fontSize: 0, b: { fontSize: '0.9em' } }")).toBe(
      "const a = { fontSize: 0, b: { fontSize: '0.9em' } }",
    )
  })

  it('scales a pixel radius and keeps a pill and a circle', () => {
    expect(rewrite("import x from 'x'\n\nconst a = { borderRadius: '14px' }")).toBe(
      "import x from 'x'\n\nimport { radius } from '@/lib/look'\n\nconst a = { borderRadius: radius(14) }",
    )
    expect(
      rewrite(
        "const a = { borderRadius: '0 8px 8px 0', b: { borderRadius: '999px' }, c: { borderRadius: '50%' } }",
      ),
    ).toBe(
      "import { radius } from '@/lib/look'\n\nconst a = { borderRadius: `0 ${radius(8)} ${radius(8)} 0`, b: { borderRadius: '999px' }, c: { borderRadius: '50%' } }",
    )
  })

  it('scales a duration and keeps the curve', () => {
    expect(
      rewrite(
        "import a from '@/a'\n\nimport b from './b'\n\nconst s = { transition: 'opacity 120ms ease, width 200ms', animation: `${k} 220ms both` }",
      ),
    ).toBe(
      "import a from '@/a'\nimport { motionMs } from '@/lib/look'\n\nimport b from './b'\n\nconst s = { transition: `opacity ${motionMs(120)} ease, width ${motionMs(200)}`, animation: `${k} ${motionMs(220)} both` }",
    )
    expect(rewrite("const s = { animationDelay: '120ms' }")).toContain(
      'animationDelay: motionMs(120)',
    )
    // A duration in seconds is a duration too: «Движение» stops a pulse of 1.6 s as well.
    expect(
      rewrite("const s = { animation: 'pulse 1.6s ease-in-out infinite', transition: '0.2s' }"),
    ).toContain(
      'animation: `pulse ${motionMs(1600)} ease-in-out infinite`, transition: motionMs(200)',
    )
    expect(rewrite('const s = { animation: `${k} 2s linear` }')).toContain(
      'animation: `${k} ${motionMs(2000)} linear`',
    )
    expect(rewrite("const s = { transition: 'opacity 2px' }")).not.toContain('motionMs')
  })

  it('keeps what is marked fixed and the fixed files', () => {
    const marked =
      'const a = { fontSize: 9.5, // appearance: fixed\n}\n// appearance: fixed\nconst b = { c: { fontSize: 16 } }'
    expect(scanReach(marked, 'components/x/y.tsx').edits).toEqual([])
    expect(scanReach('const a = { fontSize: 16 }', 'components/landing/x.tsx').findings).toEqual([])
    expect(
      scanReach('const a = { fontSize: 16 }', 'components/chat/agent-document.tsx').edits,
    ).toEqual([])
  })

  it('scales the short durations of the platform as well', () => {
    expect(
      rewrite(
        "const s = { transition: 'opacity var(--raditi-motion-fast) var(--raditi-ease-out), transform var(--raditi-motion-press) ease' }",
      ),
    ).toContain(
      'transition: `opacity ${motionMs(160)} var(--raditi-ease-out), transform ${motionMs(90)} ease`',
    )
    expect(rewrite("const s = { transition: 'var(--raditi-motion-base)' }")).toContain(
      'transition: motionMs(240)',
    )
  })

  it('reports a focus ring of its own and a pill forced on a button', () => {
    const kinds = (code: string) =>
      scanReach(code, 'components/x/y.tsx').findings.map((finding) => finding.kind)
    expect(
      kinds(
        "const a = { '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }",
      ),
    ).toEqual(['focus', 'focus'])
    expect(kinds("const a = { outline: 2, outlineStyle: 'solid' }")).toEqual(['focus'])
    expect(kinds("const a = { outline: focusRing.outline, outlineColor: 'text.primary' }")).toEqual(
      [],
    )
    expect(
      kinds("const a = <Button sx={{ minHeight: 44, borderRadius: '999px' }}>Да</Button>"),
    ).toEqual(['buttonShape'])
    // A pill that is no button with text, a chip of the composer, stays a pill.
    expect(kinds("const a = <Box sx={{ borderRadius: '999px' }} />")).toEqual([])
  })

  it('reports brandColors outside the fixed pages', () => {
    const code = 'const a = brandColors.accent'
    expect(scanReach(code, 'components/chat/x.tsx').findings.map((f) => f.kind)).toEqual([
      'brandColors',
    ])
    expect(scanReach(code, 'app/manifest.ts').findings).toEqual([])
  })
})

describe('@/lib/look', () => {
  it('scales from the platform look', () => {
    expect(radius(14)).toBe('calc(14px * var(--look-radius-scale, 1))')
    expect(motionMs(120)).toBe('calc(120ms * var(--look-motion-scale, 1))')
    expect(focusRing).toEqual({
      outline: 'var(--look-focus-width, 2px) solid',
      outlineColor: 'var(--mui-palette-brand-focus)',
    })
  })
})

describe('reach flags', () => {
  it('offers the controls that wait for the codemod', () => {
    for (const id of [...REACH_CONTROLS, 'large-text']) expect(reachAllows(id)).toBe(true)
  })
})
