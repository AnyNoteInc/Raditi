import {
  appearanceCatalog,
  appearancePresets,
  canonicalJson,
  seedsFromSwatches,
  type AppearanceBackground,
  type AppearanceCatalogEntry,
  type AppearanceSpec,
  type BackgroundKind,
} from '@repo/domain/appearance'

import { presetOf, withSpecValue } from './spec-edit'

// Editing the background of a spec from «Настройки → Оформление» (docs/plan/109-appearance.md,
// §B.1, §B.2). A background is taken whole: the client's own one replaces the ready look's, so a
// change of one field starts from the background on screen (the client's, else the ready look's)
// and keeps the rest of it. The catalog names a field `background.<kind>.<field>`; in a spec it
// lives at `background.<field>`. Pure: the result goes through the schema before it paints.

type Tree = Record<string, unknown>

const isTree = (value: unknown): value is Tree =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The background a spec shows: its own, else its ready look's; undefined — today's solid ground. */
export function effectiveBackground(spec: AppearanceSpec): AppearanceBackground | undefined {
  return spec.background ?? appearancePresets[presetOf(spec)].fragment.background
}

export function backgroundKindOf(spec: AppearanceSpec): BackgroundKind {
  return effectiveBackground(spec)?.kind ?? 'solid'
}

/** The field of a catalog path of a background kind: `background.gradient.overlay.dim` → `overlay.dim`. */
export function backgroundFieldOf(entry: AppearanceCatalogEntry): string | null {
  if (!entry.backgroundKind) return null
  const prefix = `background.${entry.backgroundKind}.`
  return entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : null
}

/** The entries of the catalog for the fields of a kind, in the catalog's order. */
export function backgroundEntries(
  kind: BackgroundKind,
  group: 'background' | 'overlay',
): AppearanceCatalogEntry[] {
  return appearanceCatalog.filter((entry) => entry.backgroundKind === kind && entry.group === group)
}

/** What a field of the background shows: the value on screen, else the catalog's default. */
export function backgroundFieldValue(spec: AppearanceSpec, entry: AppearanceCatalogEntry): unknown {
  const field = backgroundFieldOf(entry)
  const background = effectiveBackground(spec)
  if (field !== null && background?.kind === entry.backgroundKind) {
    let node: unknown = background
    for (const key of field.split('.')) node = isTree(node) ? node[key] : undefined
    if (node !== undefined) return node
  }
  return 'default' in entry ? entry.default : undefined
}

/**
 * The spec with this background. One that equals the ready look's — or, without a ready look's,
 * today's plain ground — is not kept as the client's own, so the spec stays as small as it can.
 */
export function withBackground(
  spec: AppearanceSpec,
  background: AppearanceBackground | undefined,
): AppearanceSpec {
  const presets = appearancePresets[presetOf(spec)].fragment.background
  const plain = (value: AppearanceBackground | undefined) =>
    value === undefined || canonicalJson(value) === canonicalJson({ kind: 'solid' })
  const same =
    presets === undefined
      ? plain(background)
      : background !== undefined && canonicalJson(background) === canonicalJson(presets)
  return withSpecValue(spec, 'background', same ? undefined : (background ?? { kind: 'solid' }))
}

function withField(node: Tree, keys: readonly string[], value: unknown): Tree {
  const [key, ...rest] = keys
  if (key === undefined) return node
  const next: Tree = { ...node }
  if (rest.length === 0) {
    if (value === undefined) delete next[key]
    else next[key] = value
  } else {
    const child = withField(isTree(node[key]) ? node[key] : {}, rest, value)
    if (Object.keys(child).length === 0) delete next[key]
    else next[key] = child
  }
  return next
}

/** The spec with one field of the background on screen changed; undefined removes the field. */
export function withBackgroundField(
  spec: AppearanceSpec,
  entry: AppearanceCatalogEntry,
  value: unknown,
): AppearanceSpec {
  const field = backgroundFieldOf(entry)
  const background = effectiveBackground(spec)
  if (field === null || background?.kind !== entry.backgroundKind) return spec
  return withBackground(
    spec,
    withField(background as Tree, field.split('.'), value) as AppearanceBackground,
  )
}

/**
 * The spec after the client picks another kind. The kind's required field takes the catalog's
 * default; a picture takes `imageId` (none — the kind is not offered). The same kind keeps all.
 */
export function withBackgroundKind(
  spec: AppearanceSpec,
  kind: BackgroundKind,
  imageId?: string,
): AppearanceSpec {
  if (backgroundKindOf(spec) === kind) return spec
  switch (kind) {
    case 'solid':
      return withBackground(spec, { kind: 'solid' })
    case 'gradient':
      return withBackground(spec, { kind: 'gradient', type: 'linear' })
    case 'pattern':
      return withBackground(spec, { kind: 'pattern', pattern: 'dots' })
    case 'motion':
      return withBackground(spec, { kind: 'motion', preset: 'drift' })
    case 'image':
      return imageId ? withBackground(spec, { kind: 'image', imageId }) : spec
  }
}

/** The spec with a picture as the background; the picture's settings stay when one was shown. */
export function withBackgroundImage(spec: AppearanceSpec, imageId: string): AppearanceSpec {
  const background = effectiveBackground(spec)
  return withBackground(
    spec,
    background?.kind === 'image' ? { ...background, imageId } : { kind: 'image', imageId },
  )
}

/** The spec after a picture is gone: a background showing it becomes the plain ground. */
export function withoutImage(spec: AppearanceSpec, imageId: string): AppearanceSpec {
  const background = spec.background
  if (background?.kind !== 'image' || background.imageId !== imageId) return spec
  return withBackground(spec, { kind: 'solid' })
}

/** «Подобрать цвета по картинке» (§C.8): the seeds of the stored palette into the draft's colours. */
export function withColoursFromSwatches(
  spec: AppearanceSpec,
  swatches: readonly string[],
): AppearanceSpec {
  const seeds = seedsFromSwatches(swatches)
  let next = spec
  if (seeds.accent) next = withSpecValue(next, 'colors.accent', seeds.accent)
  if (seeds.highlight) next = withSpecValue(next, 'colors.highlight', seeds.highlight)
  if (seeds.neutral) next = withSpecValue(next, 'colors.neutral', seeds.neutral)
  return next
}

/** Whether the palette gives any colour to pick. */
export function swatchesGiveColours(swatches: readonly string[]): boolean {
  const seeds = seedsFromSwatches(swatches)
  return Boolean(seeds.accent ?? seeds.highlight ?? seeds.neutral)
}

export type GalleryBackground = {
  id: string
  name: string
  background: AppearanceBackground
}

/** «Готовые фоны» (§B.2): the living ones first, then the still ones. */
export const galleryBackgrounds: readonly GalleryBackground[] = Object.freeze([
  {
    id: 'aurora',
    name: 'Сияние',
    background: { kind: 'motion', preset: 'aurora', overlay: { dim: 0.15 } },
  },
  {
    id: 'waves',
    name: 'Волны',
    background: { kind: 'motion', preset: 'waves', overlay: { dim: 0.15 } },
  },
  {
    id: 'drift',
    name: 'Пятна',
    background: { kind: 'motion', preset: 'drift', overlay: { dim: 0.15 } },
  },
  {
    id: 'snow',
    name: 'Снегопад',
    background: { kind: 'motion', preset: 'snow', overlay: { dim: 0.15 } },
  },
  {
    id: 'soft-gradient',
    name: 'Мягкий градиент',
    background: { kind: 'gradient', type: 'linear' },
  },
  { id: 'mesh', name: 'Пятна без движения', background: { kind: 'gradient', type: 'mesh' } },
  { id: 'grid', name: 'Сетка', background: { kind: 'pattern', pattern: 'grid' } },
  { id: 'dots', name: 'Точки', background: { kind: 'pattern', pattern: 'dots' } },
] satisfies GalleryBackground[])

/** «По умолчанию»: no background of the client's own — the ready look's, or the plain ground. */
export const DEFAULT_BACKGROUND_TILE = 'default'
/** «Без фона»: the plain ground over a ready look that has a background of its own. */
export const NO_BACKGROUND_TILE = 'none'

const PLAIN: AppearanceBackground = { kind: 'solid' }

/**
 * The tiles of «Готовые фоны» for a spec (plan 109, §J, Оф35): «По умолчанию» first, then «Без
 * фона» when the ready look has a background of its own, then the gallery.
 */
export function backgroundTilesOf(spec: AppearanceSpec): GalleryBackground[] {
  const own = appearancePresets[presetOf(spec)].fragment.background
  const plain = own === undefined || own.kind === 'solid'
  return [
    { id: DEFAULT_BACKGROUND_TILE, name: 'По умолчанию', background: own ?? PLAIN },
    ...(plain ? [] : [{ id: NO_BACKGROUND_TILE, name: 'Без фона', background: PLAIN }]),
    ...galleryBackgrounds,
  ]
}

/** The tile the spec shows; null — a background of the client's own that no tile is. */
export function backgroundTileOf(spec: AppearanceSpec): string | null {
  if (spec.background === undefined) return DEFAULT_BACKGROUND_TILE
  if (canonicalJson(spec.background) === canonicalJson(PLAIN)) return NO_BACKGROUND_TILE
  return galleryBackgroundOf(spec)
}

/** The spec with a tile taken: «По умолчанию» drops the client's background. */
export function withBackgroundTile(spec: AppearanceSpec, tile: GalleryBackground): AppearanceSpec {
  if (tile.id === DEFAULT_BACKGROUND_TILE) return withSpecValue(spec, 'background', undefined)
  if (tile.id === NO_BACKGROUND_TILE) return withSpecValue(spec, 'background', PLAIN)
  return withBackground(spec, tile.background)
}

/** The ready background the spec shows, if it is one of the gallery's exactly. */
export function galleryBackgroundOf(spec: AppearanceSpec): string | null {
  const background = effectiveBackground(spec)
  if (!background) return null
  const json = canonicalJson(background)
  return galleryBackgrounds.find((item) => canonicalJson(item.background) === json)?.id ?? null
}

/** Whether the background on screen moves: a living one, or a gradient's slow drift. */
export function backgroundMoves(spec: AppearanceSpec): boolean {
  const background = effectiveBackground(spec)
  return (
    background?.kind === 'motion' ||
    (background?.kind === 'gradient' && background.drift === 'slow')
  )
}
