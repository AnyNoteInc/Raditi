import type { AppearancePresetId, AppearanceSpec } from './schema.ts'

// The ready looks (docs/plan/109-appearance.md, §A.8, Оф28): each is a fragment of a spec, and the
// spec of the client lies over it. Their colours are requests like any other: a test requires that
// every one passes the resolver without a single adjustment in both schemes — «Контраст» with 7:1.

export type AppearancePresetFragment = Omit<AppearanceSpec, 'v' | 'preset'>

export interface AppearancePreset {
  id: AppearancePresetId
  /** The name the client reads. */
  name: string
  /** `dark` — the look sets the dark scheme; `any` — it follows the scheme chosen. */
  scheme: 'any' | 'dark'
  fragment: AppearancePresetFragment
}

const preset = (
  id: AppearancePresetId,
  name: string,
  fragment: AppearancePresetFragment,
): AppearancePreset =>
  Object.freeze({ id, name, scheme: fragment.scheme === 'dark' ? 'dark' : 'any', fragment })

export const appearancePresets: Readonly<Record<AppearancePresetId, AppearancePreset>> =
  Object.freeze({
    raditi: preset('raditi', 'Радити', {}),
    graphite: preset('graphite', 'Графит', {
      colors: { accent: '#2f6feb', highlight: '#8ab4ff', neutral: '#8a8f98', tint: 0.4 },
      shape: { corners: 'soft', buttons: 'rounded' },
    }),
    sea: preset('sea', 'Море', {
      colors: { accent: '#0e7c86', highlight: '#5cc8ff', neutral: '#8fa3b8' },
      background: {
        kind: 'gradient',
        type: 'linear',
        angle: 160,
        stops: [{ role: 'ground' }, { role: 'accentSoft' }],
        // The text of the content card stands on it (plan 109, §J, Оф33).
        overlay: { dim: 0.1 },
      },
    }),
    forest: preset('forest', 'Лес', {
      colors: { accent: '#2e7d4f', highlight: '#c9e26b', neutral: '#8c9a7e' },
      background: { kind: 'pattern', pattern: 'dots', overlay: { dim: 0.35 } },
    }),
    plum: preset('plum', 'Слива', {
      colors: { accent: '#7a3e9d', highlight: '#f2a7d8', neutral: '#a39bb8' },
      background: { kind: 'gradient', type: 'mesh' },
    }),
    sand: preset('sand', 'Песок', {
      colors: { accent: '#c2622d', highlight: '#f0c987', neutral: '#c8b08f' },
      background: { kind: 'gradient', type: 'mesh', drift: 'slow' },
    }),
    paper: preset('paper', 'Бумага', {
      colors: { accent: '#b23a2e', highlight: '#e8c170', neutral: '#e9e2d0', tint: 0.5 },
      text: { body: 'literata', heading: 'literata' },
      shape: { corners: 'soft' },
    }),
    midnight: preset('midnight', 'Полночь', {
      scheme: 'dark',
      colors: { accent: '#8b7cff', highlight: '#ffc547', neutral: '#4a5a6a' },
      background: { kind: 'gradient', type: 'radial', center: 'top' },
    }),
    aurora: preset('aurora', 'Сияние', {
      scheme: 'dark',
      colors: { accent: '#2fd4a3', highlight: '#8b7bff', neutral: '#3e4a5a' },
      background: { kind: 'motion', preset: 'aurora', overlay: { dim: 0.7 } },
    }),
    contrast: preset('contrast', 'Контраст', {
      colors: { accent: '#0047b3', contrast: 'high' },
      shape: { borders: 'strong' },
      focus: { ring: 'contrast', width: 3 },
      background: { kind: 'solid' },
    }),
    'large-text': preset('large-text', 'Крупный текст', {
      text: { size: 'larger' },
      focus: { width: 3 },
    }),
    calm: preset('calm', 'Спокойный', {
      colors: { accent: '#6b7f8e', highlight: '#c9d3db', tint: 0.3 },
      motion: { interface: 'reduced' },
      background: { kind: 'solid' },
    }),
    'new-year': preset('new-year', 'Новогодний', {
      scheme: 'dark',
      colors: { accent: '#d93a3a', highlight: '#f4c95d', neutral: '#3e5c76' },
      background: { kind: 'motion', preset: 'snow', overlay: { dim: 0.15 } },
    }),
  })
