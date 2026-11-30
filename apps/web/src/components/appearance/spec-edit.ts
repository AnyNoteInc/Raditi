import {
  appearanceCatalogEntry,
  appearancePresets,
  canonicalJson,
  type AppearancePresetId,
  type AppearanceSpec,
} from '@repo/domain/appearance'

// Editing a spec of the look from the settings (docs/plan/109-appearance.md, §E.7): read a value by
// its path of the catalog, write one without touching the rest, apply a ready look. Pure: the
// result always goes through `appearanceSpecSchema` before anything paints or saves it.

type Tree = Record<string, unknown>

const isTree = (value: unknown): value is Tree =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The value at a dotted path of a spec (`colors.accent`, `roles.light.text`), or undefined. */
export function specValue(spec: AppearanceSpec, path: string): unknown {
  let node: unknown = spec
  for (const key of path.split('.')) {
    if (!isTree(node)) return undefined
    node = node[key]
  }
  return node
}

function withValue(node: Tree, keys: readonly string[], value: unknown): Tree {
  const [key, ...rest] = keys
  if (key === undefined) return node
  const next: Tree = { ...node }
  if (rest.length === 0) {
    if (value === undefined) delete next[key]
    else next[key] = value
  } else {
    const child = withValue(isTree(node[key]) ? node[key] : {}, rest, value)
    if (Object.keys(child).length === 0) delete next[key]
    else next[key] = child
  }
  return next
}

/** A copy of the spec with the value at `path` set; undefined removes it, and empty groups go. */
export function withSpecValue(spec: AppearanceSpec, path: string, value: unknown): AppearanceSpec {
  return { ...withValue(spec as Tree, path.split('.'), value), v: 1 } as AppearanceSpec
}

/** The ready look a spec starts from. */
export function presetOf(spec: AppearanceSpec): AppearancePresetId {
  return spec.preset ?? 'raditi'
}

/**
 * What a control shows: the client's value, else the ready look's, else the catalog's default.
 * `path` is the spec's path (`colors.accent`); the catalog is asked by the same path.
 */
export function effectiveValue(spec: AppearanceSpec, path: string): unknown {
  const own = specValue(spec, path)
  if (own !== undefined) return own
  const fragment = appearancePresets[presetOf(spec)].fragment as AppearanceSpec
  const fromPreset = specValue(fragment, path)
  if (fromPreset !== undefined) return fromPreset
  const entry = appearanceCatalogEntry(path)
  return entry && 'default' in entry ? entry.default : undefined
}

/**
 * The spec after the client picks a ready look: the look and nothing of the previous one, except
 * a scheme pinned on the account when the ready look does not set its own.
 */
export function specWithPreset(spec: AppearanceSpec, id: AppearancePresetId): AppearanceSpec {
  const preset = appearancePresets[id]
  const next: AppearanceSpec = id === 'raditi' ? { v: 1 } : { v: 1, preset: id }
  if (preset.scheme === 'any' && spec.scheme !== undefined) next.scheme = spec.scheme
  return next
}

/** Whether two specs mean the same look (the order of keys aside). */
export function sameSpec(first: AppearanceSpec, second: AppearanceSpec): boolean {
  return canonicalJson(first) === canonicalJson(second)
}

/** Whether a spec carries settings of its own beyond the ready look and the scheme. */
export function hasOwnSettings(spec: AppearanceSpec): boolean {
  return Object.keys(spec).some((key) => key !== 'v' && key !== 'preset' && key !== 'scheme')
}

/** The scheme a spec pins on the account (its own or its ready look's), or null — the device's. */
export function pinnedScheme(spec: AppearanceSpec): 'system' | 'light' | 'dark' | null {
  const scheme = effectiveValue(spec, 'scheme')
  return scheme === 'system' || scheme === 'light' || scheme === 'dark' ? scheme : null
}
