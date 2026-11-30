import { canonicalHex, hexToOklch, hueDistance, type Oklch } from './colour.ts'

// Seeds from the colours of a site, a logo or a picture (docs/plan/109-appearance.md, §C.2, §C.8):
// «как на моём сайте». The agent collects the colours and their weights; the choice of the main
// colour and the tones is the platform's, deterministic, so the same colours give the same look.

export interface WeightedColour {
  hex: string
  /** 0…1; absent — by its place: the most used first. */
  weight?: number
}

export interface AppearanceSeeds {
  accent?: string
  highlight?: string
  neutral?: string
  /** The site is dark (the weighted lightness under 0.35): the dark scheme fits it. */
  dark: boolean
}

/** «Акцент»: chromatic enough and neither too dark nor too light (§C.2). */
const ACCENT_CHROMA = 0.08
const ACCENT_LIGHTNESS = { min: 0.35, max: 0.75 }
/** «Второй цвет»: a hue at least this far from the accent. */
const HIGHLIGHT_HUE_DISTANCE = 30
/** «Оттенок фона»: a colour of little chroma. */
const NEUTRAL_CHROMA = 0.04
/** A site darker than this on average is dark. */
const DARK_LIGHTNESS = 0.35

interface Candidate {
  hex: string
  weight: number
  lch: Oklch
  index: number
}

/**
 * The seeds of a list of colours (§C.2): `accent` — the most weight × chroma among the colours of
 * chroma ≥ 0.08 and lightness 0.35…0.75; `highlight` — the next chromatic one by the same measure
 * whose hue is 30° or more from the accent; `neutral` — the heaviest of chroma < 0.04, else none
 * (the ready look keeps its own); `dark` — the weighted lightness is under 0.35. A colour that is
 * not a hex is left out. Ties go to the colour given first.
 */
export function seedsFromColours(colours: readonly WeightedColour[]): AppearanceSeeds {
  const candidates: Candidate[] = []
  colours.forEach((colour, index) => {
    const hex = canonicalHex(colour.hex)
    if (hex === null) return
    const weight =
      colour.weight !== undefined && Number.isFinite(colour.weight)
        ? Math.min(1, Math.max(0, colour.weight))
        : 1 / (index + 1)
    candidates.push({ hex, weight, lch: hexToOklch(hex), index })
  })
  const seeds: AppearanceSeeds = { dark: false }
  if (candidates.length === 0) return seeds

  const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0)
  if (total > 0) {
    const lightness =
      candidates.reduce((sum, candidate) => sum + candidate.weight * candidate.lch.L, 0) / total
    seeds.dark = lightness < DARK_LIGHTNESS
  }

  const score = (candidate: Candidate) => candidate.weight * candidate.lch.C
  const ranked = candidates
    .filter((candidate) => candidate.lch.C >= ACCENT_CHROMA)
    .sort((a, b) => score(b) - score(a) || a.index - b.index)
  const accent = ranked.find(
    (candidate) =>
      candidate.lch.L >= ACCENT_LIGHTNESS.min && candidate.lch.L <= ACCENT_LIGHTNESS.max,
  )
  if (accent) {
    seeds.accent = accent.hex
    const highlight = ranked.find(
      (candidate) =>
        candidate !== accent &&
        hueDistance(candidate.lch.h, accent.lch.h) >= HIGHLIGHT_HUE_DISTANCE,
    )
    if (highlight) seeds.highlight = highlight.hex
  }

  const neutral = candidates
    .filter((candidate) => candidate.lch.C < NEUTRAL_CHROMA)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)[0]
  if (neutral) seeds.neutral = neutral.hex
  return seeds
}

/**
 * The seeds of a picture by its stored main colours (`appearance_images.swatches`, most of the
 * picture first): «Подобрать цвета по картинке» and `colorsFromImage` of the agent.
 */
export function seedsFromSwatches(swatches: readonly string[]): AppearanceSeeds {
  return seedsFromColours(swatches.map((hex) => ({ hex })))
}
