import {
  linearToSrgb,
  oklabToLinear,
  relativeLuminance,
  rgbToOklab,
  srgbToLinear,
  toHex,
  type Oklab,
} from './colour.ts'

// The colours of an uploaded picture (docs/plan/109-appearance.md, §C.8): web reduces it to 48×48
// raw pixels with sharp and stores what these functions find — the main colours, the average
// colour shown while the picture loads, the range of its luminance. Deterministic: the same
// pixels give the same colours, in the same order.

export interface PixelOptions {
  /** 4 — RGBA (the default), 3 — RGB. */
  channels?: 3 | 4
}

/** The pixels a picture shows: an alpha under a half is left out. */
function pixelsOf(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  options: PixelOptions,
): [number, number, number][] {
  const channels = options.channels ?? 4
  const count = Math.min(Math.floor(pixels.length / channels), Math.max(0, width * height))
  const out: [number, number, number][] = []
  for (let index = 0; index < count; index += 1) {
    const at = index * channels
    if (channels === 4 && (pixels[at + 3] ?? 255) < 128) continue
    out.push([pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0])
  }
  return out
}

const labOf = ([r, g, b]: [number, number, number]): Oklab =>
  rgbToOklab({ r: r / 255, g: g / 255, b: b / 255 })

const distance = (first: Oklab, second: Oklab) =>
  (first.L - second.L) ** 2 + (first.a - second.a) ** 2 + (first.b - second.b) ** 2

const hexOfLab = (lab: Oklab) => {
  const linear = oklabToLinear(lab)
  const clamp = (value: number) => linearToSrgb(Math.min(1, Math.max(0, value)))
  return toHex({ r: clamp(linear.r), g: clamp(linear.g), b: clamp(linear.b) })
}

const ITERATIONS = 16

/**
 * The main colours of a picture, the largest first (§C.8): k-means in OKLab with k = 5 by default.
 * The seeding is deterministic — the pixel nearest to the mean, then each time the pixel farthest
 * from the centres chosen (the first such in the order of the pixels) — so no randomness is used.
 */
export function extractSwatches(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  options: PixelOptions & { k?: number } = {},
): string[] {
  const points = pixelsOf(pixels, width, height, options).map(labOf)
  if (points.length === 0) return []
  const k = Math.max(1, Math.min(6, options.k ?? 5, points.length))

  const mean = points.reduce(
    (sum, point) => ({ L: sum.L + point.L, a: sum.a + point.a, b: sum.b + point.b }),
    { L: 0, a: 0, b: 0 },
  )
  const centre = { L: mean.L / points.length, a: mean.a / points.length, b: mean.b / points.length }
  const nearest = new Float64Array(points.length)
  let first = 0
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index] as Oklab
    nearest[index] = distance(point, centre)
    if ((nearest[index] ?? 0) < (nearest[first] ?? 0)) first = index
  }
  const centres: Oklab[] = [{ ...(points[first] as Oklab) }]
  for (let index = 0; index < points.length; index += 1)
    nearest[index] = distance(points[index] as Oklab, centres[0] as Oklab)
  while (centres.length < k) {
    let far = -1
    for (let index = 0; index < points.length; index += 1)
      if ((nearest[index] ?? 0) > (far < 0 ? 1e-12 : (nearest[far] ?? 0))) far = index
    if (far < 0) break
    const chosen = { ...(points[far] as Oklab) }
    centres.push(chosen)
    for (let index = 0; index < points.length; index += 1)
      nearest[index] = Math.min(nearest[index] ?? 0, distance(points[index] as Oklab, chosen))
  }

  const assignment = new Int32Array(points.length).fill(-1)
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    let changed = false
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index] as Oklab
      let best = 0
      let bestDistance = Number.POSITIVE_INFINITY
      centres.forEach((candidate, at) => {
        const d = distance(point, candidate)
        if (d < bestDistance) {
          bestDistance = d
          best = at
        }
      })
      if (assignment[index] !== best) {
        assignment[index] = best
        changed = true
      }
    }
    if (!changed && iteration > 0) break
    const sums = centres.map(() => ({ L: 0, a: 0, b: 0, n: 0 }))
    points.forEach((point, index) => {
      const sum = sums[assignment[index] ?? 0]
      if (!sum) return
      sum.L += point.L
      sum.a += point.a
      sum.b += point.b
      sum.n += 1
    })
    sums.forEach((sum, at) => {
      if (sum.n > 0) centres[at] = { L: sum.L / sum.n, a: sum.a / sum.n, b: sum.b / sum.n }
    })
  }

  const counts = centres.map(() => 0)
  for (const at of assignment) if (at >= 0) counts[at] = (counts[at] ?? 0) + 1
  const ordered = centres
    .map((lab, at) => ({ hex: hexOfLab(lab), count: counts[at] ?? 0, L: lab.L }))
    .filter((swatch) => swatch.count > 0)
    .sort((a, b) => b.count - a.count || a.L - b.L)
  const seen = new Set<string>()
  return ordered
    .filter((swatch) => (seen.has(swatch.hex) ? false : (seen.add(swatch.hex), true)))
    .map((swatch) => swatch.hex)
}

/** The average colour of a picture, averaged in linear light; black for a picture of nothing. */
export function averageColour(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  options: PixelOptions = {},
): string {
  const points = pixelsOf(pixels, width, height, options)
  if (points.length === 0) return '#000000'
  const sum = { r: 0, g: 0, b: 0 }
  for (const [r, g, b] of points) {
    sum.r += srgbToLinear(r / 255)
    sum.g += srgbToLinear(g / 255)
    sum.b += srgbToLinear(b / 255)
  }
  return toHex({
    r: linearToSrgb(sum.r / points.length),
    g: linearToSrgb(sum.g / points.length),
    b: linearToSrgb(sum.b / points.length),
  })
}

/** The relative luminance of the darkest 2 % and the lightest 2 % of a picture (p2, p98). */
export function luminanceRange(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  options: PixelOptions = {},
): { low: number; high: number } {
  const levels = pixelsOf(pixels, width, height, options)
    .map(([r, g, b]) => relativeLuminance({ r: r / 255, g: g / 255, b: b / 255 }))
    .sort((a, b) => a - b)
  if (levels.length === 0) return { low: 0, high: 0 }
  const at = (share: number) =>
    levels[Math.min(levels.length - 1, Math.max(0, Math.round(share * (levels.length - 1))))] ?? 0
  const round = (value: number) => Math.round(value * 10_000) / 10_000
  return { low: round(at(0.02)), high: round(at(0.98)) }
}
