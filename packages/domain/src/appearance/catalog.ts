import { DEFAULT_SEEDS, RADITI_BASE } from './base.ts'
import { appearanceFonts, bodyFontIds, headingFontIds, monoFontIds } from './fonts.ts'
import { appearancePresets } from './presets.ts'
import {
  appearancePresetIds,
  appearanceRoleIds,
  colourRoleRefs,
  gradientCenters,
  gradientTypes,
  motionPresetIds,
  patternIds,
  type AppearanceRoleId,
  type BackgroundKind,
  type ColourRoleRef,
  type ColourValue,
} from './schema.ts'

// The catalog of what the cabinet's look takes (docs/plan/109-appearance.md, §A.3–§A.6, §B.2): the
// one source for the settings form, `appearance_get include: ['catalog']` and the labels of the
// card in the chat. A path is the field of the spec; the fields of a background kind are named
// `background.<kind>.<field>` here and live at `background.<field>` of a spec of that kind.

/** Who may change a value: the client in the settings, the agent by its tool (Оф18). */
export type AppearanceChanger = 'user' | 'agent'

export type AppearanceCatalogGroup =
  | 'look'
  | 'colors'
  | 'roles'
  | 'text'
  | 'shape'
  | 'focus'
  | 'motion'
  | 'chat'
  | 'frame'
  | 'background'
  | 'overlay'

export interface AppearanceCatalogValue {
  id: string | number
  name: string
}

interface EntryBase {
  path: string
  /** The name the client reads in the form. */
  name: string
  group: AppearanceCatalogGroup
  /** `common` — one value for both schemes; `per-scheme` — a value each; null — not a colour. */
  scheme: 'common' | 'per-scheme' | null
  who: readonly AppearanceChanger[]
  /** The kind of background the field belongs to. */
  backgroundKind?: BackgroundKind
  /**
   * The variants of that kind the field changes anything for — the `type` of a gradient, the
   * `pattern` of a pattern (plan 109, §K). Absent: every variant. The form hides it elsewhere.
   */
  appliesTo?: readonly string[]
}

export type AppearanceCatalogEntry =
  | (EntryBase & {
      type: 'enum'
      values: readonly AppearanceCatalogValue[]
      default: string | number
    })
  | (EntryBase & {
      type: 'colour'
      /** null — derived: the role follows the seeds until the client sets it. */
      default: string | { light: string; dark: string } | null
    })
  | (EntryBase & { type: 'number'; min: number; max: number; step: number; default: number })
  | (EntryBase & { type: 'boolean'; default: boolean })
  /** A colour of the background: a hex, a hex for each scheme, or a role (§B.1). */
  | (EntryBase & {
      type: 'colour-value'
      roles: readonly ColourRoleRef[]
      default: ColourValue | null
    })
  /** A list of colours of the background. */
  | (EntryBase & {
      type: 'colour-list'
      roles: readonly ColourRoleRef[]
      min: number
      max: number
      default: readonly ColourValue[]
    })
  /** One of the client's uploaded pictures. */
  | (EntryBase & { type: 'image' })

const BOTH: readonly AppearanceChanger[] = Object.freeze(['user', 'agent'])
const USER: readonly AppearanceChanger[] = Object.freeze(['user'])

const values = (entries: readonly (readonly [string | number, string])[]) =>
  Object.freeze(entries.map(([id, name]) => Object.freeze({ id, name })))

/** The names of the roles a background colour may follow. */
export const colourRoleNames: Readonly<Record<ColourRoleRef, string>> = Object.freeze({
  ground: 'Подложка',
  background: 'Фон страниц',
  surface: 'Карточки',
  text: 'Текст',
  accent: 'Акцент',
  accentText: 'Ссылки',
  highlight: 'Второй цвет',
  accentSoft: 'Мягкий акцент',
  markerSoft: 'Мягкий второй цвет',
})

/** «Тонкая настройка» (§A.4): the names of the roles. */
export const appearanceRoleNames: Readonly<Record<AppearanceRoleId, string>> = Object.freeze({
  ground: 'Подложка',
  background: 'Фон страниц',
  surface: 'Карточки',
  text: 'Текст',
  textMuted: 'Пояснения',
  divider: 'Линии',
  outline: 'Контуры полей и кнопок',
  accent: 'Заливка главной кнопки',
  accentText: 'Ссылки и выделенный текст',
  highlight: 'Второй цвет',
  focus: 'Рамка фокуса',
  bubble: 'Ваши сообщения',
})

export const backgroundKindNames: Readonly<Record<BackgroundKind, string>> = Object.freeze({
  solid: 'Сплошной',
  gradient: 'Градиент',
  pattern: 'Узор',
  image: 'Картинка',
  motion: 'Живой',
})

export const motionPresetNames = Object.freeze({
  drift: 'Пятна',
  aurora: 'Сияние',
  waves: 'Волны',
  snow: 'Снегопад',
} as const satisfies Record<(typeof motionPresetIds)[number], string>)

export const patternNames = Object.freeze({
  dots: 'Точки',
  grid: 'Сетка',
  lines: 'Линии',
  diagonal: 'Диагональ',
  checks: 'Клетка',
  cross: 'Крестики',
} as const satisfies Record<(typeof patternIds)[number], string>)

const roleDefault = (role: AppearanceRoleId): { light: string; dark: string } | null => {
  if (role === 'bubble') return null
  if (role === 'focus')
    return { light: RADITI_BASE.light.accentText, dark: RADITI_BASE.dark.accentText }
  return { light: RADITI_BASE.light[role], dark: RADITI_BASE.dark[role] }
}

type Pairs = readonly (readonly [string | number, string])[]
/** A path as `entry` reads it: a typo in the group or in the kind of background does not compile. */
type CatalogPath =
  | 'preset'
  | 'scheme'
  | `${Exclude<AppearanceCatalogGroup, 'look' | 'overlay' | 'background'>}.${string}`
  | 'background.kind'
  | `background.${BackgroundKind}.${string}`
type Extra = Partial<Pick<EntryBase, 'scheme' | 'who' | 'appliesTo'>>
type Entry<T extends AppearanceCatalogEntry['type']> = Extract<AppearanceCatalogEntry, { type: T }>

/**
 * What every entry has. Its path names the rest: one word — the group `look`; a field of a kind
 * of background, `background.<kind>.…` — that kind, and its `overlay` a group of its own; else the
 * first word is the group. Not a colour and for the client and the agent, unless `extra` says so.
 */
const entry = (path: CatalogPath, name: string, extra: Extra = {}): EntryBase => {
  const [head, kind, field] = path.split('.')
  const group = kind === undefined ? 'look' : field === 'overlay' ? 'overlay' : head
  return {
    path,
    name,
    group: group as AppearanceCatalogGroup,
    scheme: null,
    who: BOTH,
    ...(head === 'background' && field !== undefined
      ? { backgroundKind: kind as BackgroundKind }
      : {}),
    ...extra,
  }
}

const COMMON: Extra = { scheme: 'common' }

/** One of `options` — pairs of a value and its name. */
const choice = (
  path: CatalogPath,
  name: string,
  fallback: string | number,
  options: Pairs,
  extra?: Extra,
): Entry<'enum'> => ({
  ...entry(path, name, extra),
  type: 'enum',
  values: values(options),
  default: fallback,
})

/** A number from `min` to `max` by `step`. */
const range = (
  path: CatalogPath,
  name: string,
  fallback: number,
  [min, max, step]: readonly [number, number, number],
  extra?: Extra,
): Entry<'number'> => ({
  ...entry(path, name, extra),
  type: 'number',
  min,
  max,
  step,
  default: fallback,
})

/** A switch, off by default. */
const flag = (path: CatalogPath, name: string): Entry<'boolean'> => ({
  ...entry(path, name),
  type: 'boolean',
  default: false,
})

const colour = (
  path: CatalogPath,
  name: string,
  fallback: Entry<'colour'>['default'],
  extra: Extra = COMMON,
): Entry<'colour'> => ({ ...entry(path, name, extra), type: 'colour', default: fallback })

/** A colour of the background: a hex or a role. */
const paint = (
  path: CatalogPath,
  name: string,
  fallback: ColourValue | null,
): Entry<'colour-value'> => ({
  ...entry(path, name, COMMON),
  type: 'colour-value',
  roles: colourRoleRefs,
  default: fallback,
})

/** From `min` to `max` colours of the background. */
const paints = (
  path: CatalogPath,
  name: string,
  [min, max]: readonly [number, number],
  fallback: readonly ColourValue[],
): Entry<'colour-list'> => ({
  ...entry(path, name, COMMON),
  type: 'colour-list',
  roles: colourRoleRefs,
  min,
  max,
  default: fallback,
})

const overlayEntries = (kind: BackgroundKind): AppearanceCatalogEntry[] => {
  const at = `background.${kind}.overlay` as const
  return [
    range(`${at}.dim`, 'Приглушить', 0, [0, 0.7, 0.05]),
    range(`${at}.vignette`, 'Виньетка', 0, [0, 0.6, 0.05]),
    range(`${at}.grain`, 'Зерно', 0, [0, 0.06, 0.01]),
    paint(`${at}.tint`, 'Подкрасить', null),
    range(`${at}.tintStrength`, 'Сила оттенка', 0, [0, 0.6, 0.05]),
  ]
}

const fontPairs = (ids: readonly (keyof typeof appearanceFonts)[]) =>
  ids.map((id) => [id, appearanceFonts[id].name] as const)

export const appearanceCatalog: readonly AppearanceCatalogEntry[] = Object.freeze([
  choice(
    'preset',
    'Готовое оформление',
    'raditi',
    appearancePresetIds.map((id) => [id, appearancePresets[id].name] as const),
  ),
  choice('scheme', 'Схема', 'device', [
    ['device', 'Как выбрано на этом устройстве'],
    ['system', 'Как в системе'],
    ['light', 'Светлая'],
    ['dark', 'Тёмная'],
  ]),
  colour('colors.accent', 'Акцент', DEFAULT_SEEDS.accent),
  colour('colors.highlight', 'Второй цвет', DEFAULT_SEEDS.highlight),
  colour('colors.neutral', 'Оттенок фона', DEFAULT_SEEDS.neutral),
  range('colors.tint', 'Насыщенность оттенка', DEFAULT_SEEDS.tint, [0, 1.5, 0.05], {
    scheme: 'common',
  }),
  choice(
    'colors.contrast',
    'Контрастность',
    'standard',
    [
      ['standard', 'Обычная'],
      ['high', 'Высокая'],
    ],
    { scheme: 'common' },
  ),
  ...appearanceRoleIds.map((role) =>
    colour(`roles.${role}`, appearanceRoleNames[role], roleDefault(role), {
      scheme: 'per-scheme',
      who: USER,
    }),
  ),
  choice('text.body', 'Шрифт текста', 'golos', fontPairs(bodyFontIds)),
  choice('text.heading', 'Шрифт заголовков', 'unbounded', fontPairs(headingFontIds)),
  choice('text.mono', 'Шрифт кода', 'jetbrains-mono', fontPairs(monoFontIds)),
  choice('text.headingWeight', 'Насыщенность заголовков', 600, [
    [500, 'Средняя'],
    [600, 'Полужирная'],
    [700, 'Жирная'],
  ]),
  choice('text.size', 'Размер текста', 'standard', [
    ['standard', 'Обычный'],
    ['large', 'Крупный'],
    ['larger', 'Ещё крупнее'],
  ]),
  choice('shape.corners', 'Скругления', 'standard', [
    ['sharp', 'Острые'],
    ['soft', 'Мягкие'],
    ['standard', 'Обычные'],
    ['round', 'Круглые'],
  ]),
  choice('shape.buttons', 'Форма кнопок', 'pill', [
    ['pill', 'Овальные'],
    ['rounded', 'Скруглённые'],
  ]),
  choice('shape.borders', 'Границы карточек', 'hairline', [
    ['hairline', 'Тонкие'],
    ['strong', 'Чёткие'],
    ['none', 'Без границ'],
  ]),
  choice('shape.shadows', 'Тени', 'none', [
    ['none', 'Без теней'],
    ['soft', 'Мягкие'],
    ['lifted', 'Заметные'],
  ]),
  choice('shape.surfaces', 'Карточки', 'solid', [
    ['solid', 'Обычные'],
    ['tinted', 'С оттенком'],
  ]),
  choice('focus.ring', 'Рамка фокуса', 'accent', [
    ['accent', 'Цвета ссылок'],
    ['contrast', 'Цвета текста'],
  ]),
  choice('focus.width', 'Толщина рамки фокуса', 2, [
    [2, '2 пикселя'],
    [3, '3 пикселя'],
  ]),
  choice('motion.interface', 'Движение интерфейса', 'standard', [
    ['standard', 'Обычное'],
    ['calm', 'Спокойное'],
    ['reduced', 'Без анимации'],
  ]),
  choice('chat.userBubble', 'Ваши сообщения', 'soft', [
    ['soft', 'Мягкие'],
    ['accent', 'Цвета акцента'],
    ['outline', 'С контуром'],
    ['filled', 'С заливкой'],
  ]),
  choice('chat.agentBubble', 'Ответы агента', 'plain', [
    ['plain', 'Просто текст'],
    ['card', 'На карточке'],
  ]),
  choice('chat.width', 'Ширина ленты', 'standard', [
    ['narrow', 'Узкая'],
    ['standard', 'Обычная'],
    ['wide', 'Широкая'],
  ]),
  flag('chat.wallpaper', 'Фон в чате'),
  choice('frame.gap', 'Поля вокруг карточек', 10, [
    [10, '10 пикселей'],
    [16, '16 пикселей'],
    [24, '24 пикселя'],
    [32, '32 пикселя'],
  ]),
  choice('background.kind', 'Фон', 'solid', Object.entries(backgroundKindNames)),
  paint('background.solid.color', 'Цвет', { role: 'ground' }),
  choice(
    'background.gradient.type',
    'Вид градиента',
    'linear',
    gradientTypes.map(
      (id) =>
        [
          id,
          { linear: 'Линейный', radial: 'Круговой', conic: 'Конический', mesh: 'Пятна' }[id],
        ] as const,
    ),
  ),
  range('background.gradient.angle', 'Угол', 160, [0, 345, 15], {
    appliesTo: ['linear', 'conic', 'mesh'],
  }),
  choice(
    'background.gradient.center',
    'Центр',
    'center',
    gradientCenters.map(
      (id) =>
        [
          id,
          {
            center: 'В центре',
            top: 'Сверху',
            'top-left': 'Слева сверху',
            'top-right': 'Справа сверху',
            bottom: 'Снизу',
          }[id],
        ] as const,
    ),
    { appliesTo: ['radial', 'conic'] },
  ),
  paints(
    'background.gradient.stops',
    'Цвета градиента',
    [2, 4],
    Object.freeze([{ role: 'ground' }, { role: 'accentSoft' }] as const),
  ),
  choice('background.gradient.drift', 'Плавное движение', 'off', [
    ['off', 'Нет'],
    ['slow', 'Медленно'],
  ]),
  ...overlayEntries('gradient'),
  choice(
    'background.pattern.pattern',
    'Узор',
    'dots',
    patternIds.map((id) => [id, patternNames[id]] as const),
  ),
  paint('background.pattern.ink', 'Цвет узора', { role: 'text' }),
  paint('background.pattern.base', 'Цвет под узором', { role: 'ground' }),
  range('background.pattern.scale', 'Размер узора', 24, [8, 64, 2]),
  choice(
    'background.pattern.weight',
    'Толщина линий',
    1,
    [
      [1, 'Тонкие'],
      [2, 'Средние'],
      [3, 'Толстые'],
    ],
    { appliesTo: ['dots', 'grid', 'lines', 'diagonal', 'cross'] },
  ),
  range('background.pattern.strength', 'Заметность узора', 0.08, [0.03, 0.2, 0.01]),
  range('background.pattern.angle', 'Наклон узора', 0, [0, 165, 15], {
    appliesTo: ['grid', 'lines', 'diagonal', 'cross'],
  }),
  ...overlayEntries('pattern'),
  { ...entry('background.image.imageId', 'Картинка'), type: 'image' },
  choice('background.image.fit', 'Размещение', 'cover', [
    ['cover', 'Заполнить экран'],
    ['contain', 'Целиком'],
  ]),
  range('background.image.focusX', 'Главное по горизонтали', 50, [0, 100, 1]),
  range('background.image.focusY', 'Главное по вертикали', 50, [0, 100, 1]),
  range('background.image.blur', 'Размытие', 0, [0, 24, 1]),
  flag('background.image.grayscale', 'Чёрно-белая'),
  ...overlayEntries('image'),
  choice(
    'background.motion.preset',
    'Живой фон',
    'drift',
    motionPresetIds.map((id) => [id, motionPresetNames[id]] as const),
  ),
  paints(
    'background.motion.colors',
    'Цвета',
    [2, 3],
    Object.freeze([{ role: 'background' }, { role: 'accent' }, { role: 'highlight' }] as const),
  ),
  range('background.motion.speed', 'Скорость', 0.5, [0.2, 1, 0.05]),
  range('background.motion.intensity', 'Яркость движения', 0.6, [0.2, 1, 0.05]),
  range('background.motion.scale', 'Размер', 1, [0.5, 2, 0.1]),
  flag('background.motion.cursor', 'Следовать за указателем'),
  ...overlayEntries('motion'),
] satisfies AppearanceCatalogEntry[])

const byPath = new Map(appearanceCatalog.map((entry) => [entry.path, entry]))

/** The entry of a path of the catalog. */
export function appearanceCatalogEntry(path: string): AppearanceCatalogEntry | undefined {
  return byPath.get(path)
}

/** An entry of the compact catalog of `appearance_get include: ['catalog']` (§C.2). */
/** `appliesTo`: the variants of the background the field works for (absent: all of them). */
export type AppearanceAgentCatalogEntry = { appliesTo?: string[] } & (
  | { path: string; name: string; values: (string | number)[] }
  | { path: string; name: string; range: { min: number; max: number; step: number } }
  | { path: string; name: string; type: 'boolean' | 'hex' | 'image' }
  | { path: string; name: string; type: 'hex-or-role'; roles: ColourRoleRef[] }
  | {
      path: string
      name: string
      type: 'list-of-hex-or-role'
      roles: ColourRoleRef[]
      items: { min: number; max: number }
    }
)

/** What the agent may change, compact: the paths, the Russian names, the values or the range. */
export function appearanceAgentCatalog(): AppearanceAgentCatalogEntry[] {
  return appearanceCatalog
    .filter((entry) => entry.who.includes('agent'))
    .map((entry): AppearanceAgentCatalogEntry => {
      const head = {
        path: entry.path,
        name: entry.name,
        ...(entry.appliesTo ? { appliesTo: [...entry.appliesTo] } : {}),
      }
      switch (entry.type) {
        case 'enum':
          return { ...head, values: entry.values.map((value) => value.id) }
        case 'number':
          return { ...head, range: { min: entry.min, max: entry.max, step: entry.step } }
        case 'boolean':
          return { ...head, type: 'boolean' }
        case 'colour':
          return { ...head, type: 'hex' }
        case 'image':
          return { ...head, type: 'image' }
        case 'colour-value':
          return { ...head, type: 'hex-or-role', roles: [...entry.roles] }
        case 'colour-list':
          return {
            ...head,
            type: 'list-of-hex-or-role',
            roles: [...entry.roles],
            items: { min: entry.min, max: entry.max },
          }
      }
    })
}
