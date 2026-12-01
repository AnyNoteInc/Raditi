import type { BackdropOverlay, BackdropTokens } from './backdrop-tokens.ts'
import { parseBackdropTokens } from './backdrop-schema.ts'
import {
  GRAIN_TILE_SIZE,
  GRAIN_TILE_URL,
  clamp,
  deg,
  num,
  pct,
  px,
  rgba,
  type BackdropLayerStyle,
} from './css-values.ts'
import { motionColours, posterCss } from './poster.ts'

export type { BackdropLayerStyle } from './css-values.ts'

/** One overlay above the backdrop: a colour or an image at an opacity. */
export type BackdropOverlayStyle = {
  backgroundColor?: string
  backgroundImage?: string
  backgroundSize?: string
  opacity: number
}

export type BackdropCss = {
  /** The plain colour: `prefers-contrast: more`, the image placeholder, the motion base. */
  solid: string
  /** The main layer: a solid colour, a gradient, a pattern, a poster or the image placeholder. */
  layer: BackdropLayerStyle
  /** The gradient moves slowly (`transform` of a 150 % layer, 60 s, plan 109 §B.2). */
  drift: boolean
  overlays: {
    tint: BackdropOverlayStyle | null
    dim: BackdropOverlayStyle | null
    vignette: BackdropOverlayStyle | null
    grain: BackdropOverlayStyle | null
  }
}

/**
 * The colour of the scheme's `background` and text roles. They are names of MUI's own variables,
 * constants of ui: the values came through the theme's token guard, so nothing user-typed is read
 * here (И1).
 */
const SCHEME_BACKGROUND = 'var(--mui-palette-background-default)'
const SCHEME_TEXT = 'var(--mui-palette-text-primary)'

const CENTERS = {
  center: '50% 50%',
  top: '50% 0%',
  'top-left': '0% 0%',
  'top-right': '100% 0%',
  bottom: '50% 100%',
} as const

/** Stops spread evenly: `#a 0%, #b 50%, #c 100%`. */
function spread(colours: readonly string[]): string {
  const last = Math.max(1, colours.length - 1)
  return colours.map((colour, index) => `${colour} ${pct((index / last) * 100)}`).join(', ')
}

/** Mesh: one soft blob per stop around the centre, turned by `angle`; at most four layers. */
function mesh(colours: readonly string[], angle: number): string {
  return colours
    .slice(0, 4)
    .map((colour, index) => {
      const turn = ((angle + 45 + index * 90) * Math.PI) / 180
      const x = clamp(50 + 38 * Math.cos(turn), 0, 100)
      const y = clamp(50 + 38 * Math.sin(turn), 0, 100)
      return `radial-gradient(65% 65% at ${pct(x)} ${pct(y)}, ${rgba(colour, 0.95)} 0%, ${rgba(colour, 0)} 100%)`
    })
    .join(', ')
}

function gradientLayer(
  tokens: Extract<BackdropTokens, { kind: 'gradient' }>,
  scheme: 'light' | 'dark',
): BackdropLayerStyle {
  const stops = tokens.stops[scheme]
  const angle = clamp(tokens.angle, 0, 360)
  const at = CENTERS[tokens.center]
  const base = stops[0] as string
  switch (tokens.type) {
    case 'linear':
      return {
        backgroundColor: base,
        backgroundImage: `linear-gradient(${deg(angle)}, ${spread(stops)})`,
      }
    case 'radial':
      return {
        backgroundColor: base,
        backgroundImage: `radial-gradient(farthest-corner at ${at}, ${spread(stops)})`,
      }
    case 'conic':
      return {
        backgroundColor: base,
        backgroundImage: `conic-gradient(from ${deg(angle)} at ${at}, ${spread([...stops, base])})`,
      }
    case 'mesh':
      return { backgroundColor: base, backgroundImage: mesh(stops, angle) }
  }
}

/** A repeating line every `scale` px, `weight` px wide, at `angle`. */
function lines(ink: string, weight: number, scale: number, angle: number): string {
  return `repeating-linear-gradient(${deg(angle)}, ${ink} 0px ${px(weight)}, transparent ${px(weight)} ${px(scale)})`
}

function patternLayer(
  tokens: Extract<BackdropTokens, { kind: 'pattern' }>,
  scheme: 'light' | 'dark',
): BackdropLayerStyle {
  const ink = rgba(tokens.ink[scheme], clamp(tokens.strength, 0.03, 0.2))
  const base = tokens.base[scheme]
  const scale = clamp(tokens.scale, 8, 64)
  const weight = clamp(tokens.weight, 1, 3)
  const angle = clamp(tokens.angle, 0, 180)
  const tile = `${px(scale)} ${px(scale)}`
  switch (tokens.pattern) {
    case 'dots':
      return {
        backgroundColor: base,
        backgroundImage: `radial-gradient(circle at 50% 50%, ${ink} 0px ${px(weight)}, transparent ${px(weight + 0.75)})`,
        backgroundSize: tile,
      }
    case 'grid':
      return {
        backgroundColor: base,
        backgroundImage: `${lines(ink, weight, scale, angle)}, ${lines(ink, weight, scale, angle + 90)}`,
      }
    case 'lines':
      return { backgroundColor: base, backgroundImage: lines(ink, weight, scale, angle) }
    case 'diagonal':
      return { backgroundColor: base, backgroundImage: lines(ink, weight, scale, angle + 45) }
    case 'cross':
      // Crosshatch: two diagonal families crossing at right angles.
      return {
        backgroundColor: base,
        backgroundImage: `${lines(ink, weight, scale, angle + 45)}, ${lines(ink, weight, scale, angle + 135)}`,
      }
    case 'checks':
      return {
        backgroundColor: base,
        backgroundImage: `repeating-conic-gradient(${ink} 0% 25%, transparent 0% 50%)`,
        backgroundSize: `${px(scale * 2)} ${px(scale * 2)}`,
      }
  }
}

function overlays(overlay: BackdropOverlay, scheme: 'light' | 'dark'): BackdropCss['overlays'] {
  // Rounded first: a strength that prints as 0 draws no layer at all.
  const amount = (value: number, max: number) => Number(num(clamp(value, 0, max)))
  const dim = amount(overlay.dim, 0.95)
  const vignette = amount(overlay.vignette, 0.6)
  const grain = amount(overlay.grain, 0.06)
  const tintStrength = amount(overlay.tintStrength, 0.6)
  const tint = overlay.tint?.[scheme]
  return {
    tint: tint && tintStrength > 0 ? { backgroundColor: tint, opacity: tintStrength } : null,
    dim: dim > 0 ? { backgroundColor: SCHEME_BACKGROUND, opacity: dim } : null,
    vignette:
      vignette > 0
        ? {
            backgroundImage: `radial-gradient(farthest-corner at 50% 50%, transparent 55%, ${SCHEME_TEXT} 140%)`,
            opacity: vignette,
          }
        : null,
    grain:
      grain > 0
        ? {
            backgroundImage: `url("${GRAIN_TILE_URL}")`,
            backgroundSize: `${px(GRAIN_TILE_SIZE)} ${px(GRAIN_TILE_SIZE)}`,
            opacity: grain,
          }
        : null,
  }
}

const NO_OVERLAYS: BackdropCss['overlays'] = { tint: null, dim: null, vignette: null, grain: null }

/**
 * The CSS of a backdrop in one colour scheme, built only from colours that match `#rrggbb` and
 * numbers clamped to their ranges. `null` when the tokens break ui's grammar: the caller paints a
 * solid colour instead.
 */
export function backdropCss(tokens: BackdropTokens, scheme: 'light' | 'dark'): BackdropCss | null {
  if (scheme !== 'light' && scheme !== 'dark') return null
  const valid = parseBackdropTokens(tokens)
  if (!valid) return null
  switch (valid.kind) {
    case 'solid': {
      const colour = valid.color[scheme]
      return {
        solid: colour,
        layer: { backgroundColor: colour },
        drift: false,
        overlays: NO_OVERLAYS,
      }
    }
    case 'gradient': {
      const layer = gradientLayer(valid, scheme)
      return {
        solid: layer.backgroundColor,
        layer,
        drift: valid.drift === 'slow',
        overlays: overlays(valid.overlay, scheme),
      }
    }
    case 'pattern': {
      const layer = patternLayer(valid, scheme)
      return {
        solid: layer.backgroundColor,
        layer,
        drift: false,
        overlays: overlays(valid.overlay, scheme),
      }
    }
    case 'image':
      return {
        solid: valid.average,
        layer: { backgroundColor: valid.average },
        drift: false,
        overlays: overlays(valid.overlay, scheme),
      }
    case 'motion': {
      const layer = posterCss(valid, scheme)
      if (!layer) return null
      return {
        solid: motionColours(valid.colors[scheme])[0],
        layer,
        drift: false,
        overlays: overlays(valid.overlay, scheme),
      }
    }
  }
}
