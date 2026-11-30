export type SchemePair<T> = { light: T; dark: T }
export type BackdropOverlay = {
  dim: number
  vignette: number
  grain: number
  tint: SchemePair<string> | null
  tintStrength: number
}
export type BackdropTokens =
  | { kind: 'solid'; color: SchemePair<string> }
  | {
      kind: 'gradient'
      type: 'linear' | 'radial' | 'conic' | 'mesh'
      angle: number
      center: 'center' | 'top' | 'top-left' | 'top-right' | 'bottom'
      stops: SchemePair<string[]>
      drift: 'off' | 'slow'
      overlay: BackdropOverlay
    }
  | {
      kind: 'pattern'
      pattern: 'dots' | 'grid' | 'lines' | 'diagonal' | 'checks' | 'cross'
      ink: SchemePair<string>
      base: SchemePair<string>
      scale: number
      weight: 1 | 2 | 3
      strength: number
      angle: number
      overlay: BackdropOverlay
    }
  | {
      kind: 'image'
      src: string
      average: string
      fit: 'cover' | 'contain'
      focusX: number
      focusY: number
      blur: number
      grayscale: boolean
      overlay: BackdropOverlay
    }
  | {
      kind: 'motion'
      preset: 'drift' | 'aurora' | 'waves' | 'snow'
      colors: SchemePair<string[]>
      speed: number
      intensity: number
      scale: number
      cursor: boolean
      overlay: BackdropOverlay
    }
