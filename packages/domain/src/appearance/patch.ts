import { appearanceImageNotFound, appearanceInvalidOf } from './errors.ts'
import { appearanceAreas, type AppearanceArea } from './feed.ts'
import { appearancePresets } from './presets.ts'
import { APPEARANCE_DEFAULTS, appearanceLookOf, type AppearanceLook } from './resolve.ts'
import {
  appearanceParts,
  appearanceSpecSchema,
  type AppearancePart,
  type AppearancePresetId,
  type AppearanceSpec,
} from './schema.ts'
import { seedsFromColours, seedsFromSwatches, type AppearanceSeeds } from './seeds.ts'
import type { AppearanceChanges, AppearanceRequest } from './tool-arguments.ts'

// Changes of a look (docs/plan/109-appearance.md, §C.2, §C.3): what `appearance_set` and
// `appearance_reset` ask folded over a stored spec — by mcp for its trial, by core at the end of a
// pass and again for «Применить» — and which areas of the look a change touched.

export interface AppearancePatchContext {
  /** The owner's uploaded pictures: their main colours (`colorsFromImage`) and ids (`image`). */
  images?: ReadonlyMap<string, { swatches: readonly string[] }>
}

type Group = 'colors' | 'text' | 'shape' | 'focus' | 'motion' | 'chat' | 'frame'
const GROUPS: readonly Group[] = ['colors', 'text', 'shape', 'focus', 'motion', 'chat', 'frame']

/** JSON with the keys of every object sorted: one text for one value. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>)
            .filter(([, inner]) => inner !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : item,
  )
}

const definedOf = <T extends object>(value: T | undefined): Partial<T> =>
  Object.fromEntries(
    Object.entries(value ?? {}).filter(([, item]) => item !== undefined),
  ) as Partial<T>

/** A spec without empty groups and absent values. */
function tidy(spec: AppearanceSpec): AppearanceSpec {
  const out: Record<string, unknown> = { v: 1 }
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'v' || value === undefined) continue
    if (key === 'roles') {
      const roles = value as NonNullable<AppearanceSpec['roles']>
      const light = definedOf(roles.light)
      const dark = definedOf(roles.dark)
      const kept = {
        ...(Object.keys(light).length > 0 ? { light } : {}),
        ...(Object.keys(dark).length > 0 ? { dark } : {}),
      }
      if (Object.keys(kept).length > 0) out.roles = kept
      continue
    }
    if ((GROUPS as readonly string[]).includes(key)) {
      const group = definedOf(value as object)
      if (Object.keys(group).length > 0) out[key] = group
      continue
    }
    out[key] = value
  }
  return out as AppearanceSpec
}

/** Checked by the schema of the spec: APPEARANCE_INVALID otherwise. */
function checked(spec: AppearanceSpec): AppearanceSpec {
  const parsed = appearanceSpecSchema.safeParse(tidy(spec))
  if (!parsed.success) throw appearanceInvalidOf(parsed.error)
  return parsed.data
}

/**
 * A ready look replaces the look; the choices that make it easier to read and to use stay:
 * larger text, calmer motion, a thicker or a text-coloured focus ring, high contrast.
 */
function withPreset(spec: AppearanceSpec, preset: AppearancePresetId): AppearanceSpec {
  const next: AppearanceSpec = { v: 1, preset }
  const text =
    spec.text?.size !== undefined && spec.text.size !== 'standard' ? { size: spec.text.size } : {}
  const motion =
    spec.motion?.interface !== undefined && spec.motion.interface !== 'standard'
      ? { interface: spec.motion.interface }
      : {}
  const focus = {
    ...(spec.focus?.width === 3 ? { width: 3 as const } : {}),
    ...(spec.focus?.ring === 'contrast' ? { ring: 'contrast' as const } : {}),
  }
  const colors = spec.colors?.contrast === 'high' ? { contrast: 'high' as const } : {}
  if (Object.keys(text).length > 0) next.text = text
  if (Object.keys(motion).length > 0) next.motion = motion
  if (Object.keys(focus).length > 0) next.focus = focus
  if (Object.keys(colors).length > 0) next.colors = colors
  return next
}

const seedColours = (seeds: AppearanceSeeds) => ({
  ...(seeds.accent ? { accent: seeds.accent } : {}),
  ...(seeds.highlight ? { highlight: seeds.highlight } : {}),
  ...(seeds.neutral ? { neutral: seeds.neutral } : {}),
})

/**
 * One `appearance_set` over a spec (§C.2): the ready look first; then the scheme; the seeds of
 * `colorsFromImage` and `colorsFrom` (a dark site sets the dark scheme when `scheme` is not given);
 * the explicit `colors.*` over them; each group field by field; the background whole. Throws
 * APPEARANCE_IMAGE_NOT_FOUND for a picture not among `context.images` and APPEARANCE_INVALID
 * when the result is not a spec.
 */
export function applyAppearanceChanges(
  spec: AppearanceSpec,
  changes: AppearanceChanges,
  context: AppearancePatchContext = {},
): AppearanceSpec {
  let next: AppearanceSpec =
    changes.preset !== undefined ? withPreset(spec, changes.preset) : { ...spec }
  if (changes.scheme !== undefined) next.scheme = changes.scheme

  let seeded: Record<string, string> = {}
  let dark = false
  if (changes.colorsFromImage !== undefined) {
    const image = context.images?.get(changes.colorsFromImage)
    if (!image) throw appearanceImageNotFound()
    const seeds = seedsFromSwatches(image.swatches)
    seeded = { ...seeded, ...seedColours(seeds) }
    dark ||= seeds.dark
  }
  if (changes.colorsFrom !== undefined) {
    const seeds = seedsFromColours(changes.colorsFrom.colours)
    seeded = { ...seeded, ...seedColours(seeds) }
    dark ||= seeds.dark
  }
  if (dark && changes.scheme === undefined) next.scheme = 'dark'
  if (Object.keys(seeded).length > 0 || changes.colors !== undefined)
    next.colors = { ...definedOf(next.colors), ...seeded, ...definedOf(changes.colors) }

  for (const group of GROUPS) {
    if (group === 'colors') continue
    const change = changes[group]
    if (change !== undefined)
      next = { ...next, [group]: { ...definedOf(next[group] as object), ...definedOf(change) } }
  }
  if (changes.background !== undefined) {
    // Only one of the owner's pictures: without the list of them, none is (§0.2, a foreign id).
    if (
      changes.background.kind === 'image' &&
      context.images?.has(changes.background.imageId) !== true
    )
      throw appearanceImageNotFound()
    next.background = changes.background
  }
  return checked(next)
}

/** What a part of a look is in «Радити», written out: it hides the ready look's own value. */
function explicitDefault(part: AppearancePart): Partial<AppearanceSpec> {
  const d = APPEARANCE_DEFAULTS
  switch (part) {
    case 'scheme':
      return { scheme: d.scheme }
    case 'colors':
      return { colors: { ...d.colors } }
    case 'background':
      return { background: { kind: 'solid' } }
    case 'text':
      return { text: { ...d.text } }
    case 'shape':
      return { shape: { ...d.shape } }
    case 'focus':
      return { focus: { ...d.focus } }
    case 'motion':
      return { motion: { ...d.motion } }
    case 'chat':
      return { chat: { ...d.chat } }
    case 'frame':
      return { frame: { ...d.frame } }
  }
}

/**
 * A spec with the parts given back to «Радити» (§C.2); no parts — everything, `{ v: 1 }`. «Цвета»
 * take the roles of «Тонкая настройка» with them. A part the ready look sets is written out with
 * the defaults, so the rest of the ready look stays.
 */
export function resetParts(
  spec: AppearanceSpec,
  parts?: readonly AppearancePart[],
): AppearanceSpec {
  if (parts === undefined || appearanceParts.every((part) => parts.includes(part))) return { v: 1 }
  const fragment = appearancePresets[spec.preset ?? 'raditi'].fragment
  let next: AppearanceSpec = { ...spec }
  for (const part of parts) {
    const copy: Record<string, unknown> = { ...next }
    delete copy[part]
    if (part === 'colors') delete copy.roles
    next = copy as AppearanceSpec
    const fromPreset = part === 'colors' ? (fragment.colors ?? fragment.roles) : fragment[part]
    if (fromPreset !== undefined) next = { ...next, ...explicitDefault(part) }
  }
  return checked(next)
}

/**
 * The requests of a turn folded over a spec in their order (§C.3, step 4). Throws like
 * applyAppearanceChanges: core turns APPEARANCE_IMAGE_NOT_FOUND into `left/image_gone` and
 * APPEARANCE_INVALID into `left/invalid`.
 */
export function applyAppearanceRequests(
  spec: AppearanceSpec,
  requests: readonly AppearanceRequest[],
  context: AppearancePatchContext = {},
): AppearanceSpec {
  return requests.reduce<AppearanceSpec>(
    (current, request) =>
      request.kind === 'set'
        ? applyAppearanceChanges(current, request.changes, context)
        : resetParts(current, request.parts),
    spec,
  )
}

const partOf = (look: AppearanceLook, area: AppearanceArea): unknown => {
  switch (area) {
    case 'preset':
      return look.preset
    case 'colors':
      return { colors: look.colors, roles: look.roles }
    case 'background':
      return look.background ?? { kind: 'solid' }
    case 'reset':
      return null
    default:
      return look[area]
  }
}

/**
 * The areas of the look a change touched (§C.4), in the order of `appearanceAreas`: each part
 * compared as it takes effect, its ready look included. `reset` — the change was a reset.
 */
export function appearanceAreasOf(
  before: AppearanceSpec,
  after: AppearanceSpec,
  options: { reset?: boolean } = {},
): AppearanceArea[] {
  const a = appearanceLookOf(before)
  const b = appearanceLookOf(after)
  return appearanceAreas.filter((area) =>
    area === 'reset'
      ? options.reset === true
      : canonicalJson(partOf(a, area)) !== canonicalJson(partOf(b, area)),
  )
}
