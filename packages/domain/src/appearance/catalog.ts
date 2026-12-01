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

const overlayEntries = (kind: BackgroundKind, dim = 0): AppearanceCatalogEntry[] => [
  {
    path: `background.${kind}.overlay.dim`,
    name: 'Приглушить',
    group: 'overlay',
    scheme: null,
    who: BOTH,
    backgroundKind: kind,
    type: 'number',
    min: 0,
    max: 0.7,
    step: 0.05,
    default: dim,
  },
  {
    path: `background.${kind}.overlay.vignette`,
    name: 'Виньетка',
    group: 'overlay',
    scheme: null,
    who: BOTH,
    backgroundKind: kind,
    type: 'number',
    min: 0,
    max: 0.6,
    step: 0.05,
    default: 0,
  },
  {
    path: `background.${kind}.overlay.grain`,
    name: 'Зерно',
    group: 'overlay',
    scheme: null,
    who: BOTH,
    backgroundKind: kind,
    type: 'number',
    min: 0,
    max: 0.06,
    step: 0.01,
    default: 0,
  },
  {
    path: `background.${kind}.overlay.tint`,
    name: 'Подкрасить',
    group: 'overlay',
    scheme: 'common',
    who: BOTH,
    backgroundKind: kind,
    type: 'colour-value',
    roles: colourRoleRefs,
    default: null,
  },
  {
    path: `background.${kind}.overlay.tintStrength`,
    name: 'Сила оттенка',
    group: 'overlay',
    scheme: null,
    who: BOTH,
    backgroundKind: kind,
    type: 'number',
    min: 0,
    max: 0.6,
    step: 0.05,
    default: 0,
  },
]

const fontValues = (ids: readonly (keyof typeof appearanceFonts)[]) =>
  values(ids.map((id) => [id, appearanceFonts[id].name] as const))

export const appearanceCatalog: readonly AppearanceCatalogEntry[] = Object.freeze([
  {
    path: 'preset',
    name: 'Готовое оформление',
    group: 'look',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values(appearancePresetIds.map((id) => [id, appearancePresets[id].name] as const)),
    default: 'raditi',
  },
  {
    path: 'scheme',
    name: 'Схема',
    group: 'look',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['device', 'Как выбрано на этом устройстве'],
      ['system', 'Как в системе'],
      ['light', 'Светлая'],
      ['dark', 'Тёмная'],
    ]),
    default: 'device',
  },
  {
    path: 'colors.accent',
    name: 'Акцент',
    group: 'colors',
    scheme: 'common',
    who: BOTH,
    type: 'colour',
    default: DEFAULT_SEEDS.accent,
  },
  {
    path: 'colors.highlight',
    name: 'Второй цвет',
    group: 'colors',
    scheme: 'common',
    who: BOTH,
    type: 'colour',
    default: DEFAULT_SEEDS.highlight,
  },
  {
    path: 'colors.neutral',
    name: 'Оттенок фона',
    group: 'colors',
    scheme: 'common',
    who: BOTH,
    type: 'colour',
    default: DEFAULT_SEEDS.neutral,
  },
  {
    path: 'colors.tint',
    name: 'Насыщенность оттенка',
    group: 'colors',
    scheme: 'common',
    who: BOTH,
    type: 'number',
    min: 0,
    max: 1.5,
    step: 0.05,
    default: DEFAULT_SEEDS.tint,
  },
  {
    path: 'colors.contrast',
    name: 'Контрастность',
    group: 'colors',
    scheme: 'common',
    who: BOTH,
    type: 'enum',
    values: values([
      ['standard', 'Обычная'],
      ['high', 'Высокая'],
    ]),
    default: 'standard',
  },
  ...appearanceRoleIds.map((role): AppearanceCatalogEntry => ({
    path: `roles.${role}`,
    name: appearanceRoleNames[role],
    group: 'roles',
    scheme: 'per-scheme',
    who: USER,
    type: 'colour',
    default: roleDefault(role),
  })),
  {
    path: 'text.body',
    name: 'Шрифт текста',
    group: 'text',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: fontValues(bodyFontIds),
    default: 'golos',
  },
  {
    path: 'text.heading',
    name: 'Шрифт заголовков',
    group: 'text',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: fontValues(headingFontIds),
    default: 'unbounded',
  },
  {
    path: 'text.mono',
    name: 'Шрифт кода',
    group: 'text',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: fontValues(monoFontIds),
    default: 'jetbrains-mono',
  },
  {
    path: 'text.headingWeight',
    name: 'Насыщенность заголовков',
    group: 'text',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      [500, 'Средняя'],
      [600, 'Полужирная'],
      [700, 'Жирная'],
    ]),
    default: 600,
  },
  {
    path: 'text.size',
    name: 'Размер текста',
    group: 'text',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['standard', 'Обычный'],
      ['large', 'Крупный'],
      ['larger', 'Ещё крупнее'],
    ]),
    default: 'standard',
  },
  {
    path: 'shape.corners',
    name: 'Скругления',
    group: 'shape',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['sharp', 'Острые'],
      ['soft', 'Мягкие'],
      ['standard', 'Обычные'],
      ['round', 'Круглые'],
    ]),
    default: 'standard',
  },
  {
    path: 'shape.buttons',
    name: 'Форма кнопок',
    group: 'shape',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['pill', 'Овальные'],
      ['rounded', 'Скруглённые'],
    ]),
    default: 'pill',
  },
  {
    path: 'shape.borders',
    name: 'Границы карточек',
    group: 'shape',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['hairline', 'Тонкие'],
      ['strong', 'Чёткие'],
      ['none', 'Без границ'],
    ]),
    default: 'hairline',
  },
  {
    path: 'shape.shadows',
    name: 'Тени',
    group: 'shape',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['none', 'Без теней'],
      ['soft', 'Мягкие'],
      ['lifted', 'Заметные'],
    ]),
    default: 'none',
  },
  {
    path: 'shape.surfaces',
    name: 'Карточки',
    group: 'shape',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['solid', 'Обычные'],
      ['tinted', 'С оттенком'],
    ]),
    default: 'solid',
  },
  {
    path: 'focus.ring',
    name: 'Рамка фокуса',
    group: 'focus',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['accent', 'Цвета ссылок'],
      ['contrast', 'Цвета текста'],
    ]),
    default: 'accent',
  },
  {
    path: 'focus.width',
    name: 'Толщина рамки фокуса',
    group: 'focus',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      [2, '2 пикселя'],
      [3, '3 пикселя'],
    ]),
    default: 2,
  },
  {
    path: 'motion.interface',
    name: 'Движение интерфейса',
    group: 'motion',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['standard', 'Обычное'],
      ['calm', 'Спокойное'],
      ['reduced', 'Без анимации'],
    ]),
    default: 'standard',
  },
  {
    path: 'chat.userBubble',
    name: 'Ваши сообщения',
    group: 'chat',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['soft', 'Мягкие'],
      ['accent', 'Цвета акцента'],
      ['outline', 'С контуром'],
      ['filled', 'С заливкой'],
    ]),
    default: 'soft',
  },
  {
    path: 'chat.agentBubble',
    name: 'Ответы агента',
    group: 'chat',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['plain', 'Просто текст'],
      ['card', 'На карточке'],
    ]),
    default: 'plain',
  },
  {
    path: 'chat.width',
    name: 'Ширина ленты',
    group: 'chat',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      ['narrow', 'Узкая'],
      ['standard', 'Обычная'],
      ['wide', 'Широкая'],
    ]),
    default: 'standard',
  },
  {
    path: 'chat.wallpaper',
    name: 'Фон в чате',
    group: 'chat',
    scheme: null,
    who: BOTH,
    type: 'boolean',
    default: false,
  },
  {
    path: 'frame.gap',
    name: 'Поля вокруг карточек',
    group: 'frame',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values([
      [10, '10 пикселей'],
      [16, '16 пикселей'],
      [24, '24 пикселя'],
      [32, '32 пикселя'],
    ]),
    default: 10,
  },
  {
    path: 'background.kind',
    name: 'Фон',
    group: 'background',
    scheme: null,
    who: BOTH,
    type: 'enum',
    values: values(Object.entries(backgroundKindNames)),
    default: 'solid',
  },
  {
    path: 'background.solid.color',
    name: 'Цвет',
    group: 'background',
    scheme: 'common',
    who: BOTH,
    backgroundKind: 'solid',
    type: 'colour-value',
    roles: colourRoleRefs,
    default: { role: 'ground' },
  },
  {
    path: 'background.gradient.type',
    name: 'Вид градиента',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'gradient',
    type: 'enum',
    values: values(
      gradientTypes.map(
        (id) =>
          [
            id,
            { linear: 'Линейный', radial: 'Круговой', conic: 'Конический', mesh: 'Пятна' }[id],
          ] as const,
      ),
    ),
    default: 'linear',
  },
  {
    path: 'background.gradient.angle',
    name: 'Угол',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'gradient',
    appliesTo: ['linear', 'conic', 'mesh'],
    type: 'number',
    min: 0,
    max: 345,
    step: 15,
    default: 160,
  },
  {
    path: 'background.gradient.center',
    name: 'Центр',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'gradient',
    appliesTo: ['radial', 'conic'],
    type: 'enum',
    values: values(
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
    ),
    default: 'center',
  },
  {
    path: 'background.gradient.stops',
    name: 'Цвета градиента',
    group: 'background',
    scheme: 'common',
    who: BOTH,
    backgroundKind: 'gradient',
    type: 'colour-list',
    roles: colourRoleRefs,
    min: 2,
    max: 4,
    default: Object.freeze([{ role: 'ground' }, { role: 'accentSoft' }] as const),
  },
  {
    path: 'background.gradient.drift',
    name: 'Плавное движение',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'gradient',
    type: 'enum',
    values: values([
      ['off', 'Нет'],
      ['slow', 'Медленно'],
    ]),
    default: 'off',
  },
  ...overlayEntries('gradient'),
  {
    path: 'background.pattern.pattern',
    name: 'Узор',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'pattern',
    type: 'enum',
    values: values(patternIds.map((id) => [id, patternNames[id]] as const)),
    default: 'dots',
  },
  {
    path: 'background.pattern.ink',
    name: 'Цвет узора',
    group: 'background',
    scheme: 'common',
    who: BOTH,
    backgroundKind: 'pattern',
    type: 'colour-value',
    roles: colourRoleRefs,
    default: { role: 'text' },
  },
  {
    path: 'background.pattern.base',
    name: 'Цвет под узором',
    group: 'background',
    scheme: 'common',
    who: BOTH,
    backgroundKind: 'pattern',
    type: 'colour-value',
    roles: colourRoleRefs,
    default: { role: 'ground' },
  },
  {
    path: 'background.pattern.scale',
    name: 'Размер узора',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'pattern',
    type: 'number',
    min: 8,
    max: 64,
    step: 2,
    default: 24,
  },
  {
    path: 'background.pattern.weight',
    name: 'Толщина линий',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'pattern',
    appliesTo: ['dots', 'grid', 'lines', 'diagonal', 'cross'],
    type: 'enum',
    values: values([
      [1, 'Тонкие'],
      [2, 'Средние'],
      [3, 'Толстые'],
    ]),
    default: 1,
  },
  {
    path: 'background.pattern.strength',
    name: 'Заметность узора',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'pattern',
    type: 'number',
    min: 0.03,
    max: 0.2,
    step: 0.01,
    default: 0.08,
  },
  {
    path: 'background.pattern.angle',
    name: 'Наклон узора',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'pattern',
    appliesTo: ['grid', 'lines', 'diagonal', 'cross'],
    type: 'number',
    min: 0,
    max: 165,
    step: 15,
    default: 0,
  },
  ...overlayEntries('pattern'),
  {
    path: 'background.image.imageId',
    name: 'Картинка',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'image',
  },
  {
    path: 'background.image.fit',
    name: 'Размещение',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'enum',
    values: values([
      ['cover', 'Заполнить экран'],
      ['contain', 'Целиком'],
    ]),
    default: 'cover',
  },
  {
    path: 'background.image.focusX',
    name: 'Главное по горизонтали',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'number',
    min: 0,
    max: 100,
    step: 1,
    default: 50,
  },
  {
    path: 'background.image.focusY',
    name: 'Главное по вертикали',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'number',
    min: 0,
    max: 100,
    step: 1,
    default: 50,
  },
  {
    path: 'background.image.blur',
    name: 'Размытие',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'number',
    min: 0,
    max: 24,
    step: 1,
    default: 0,
  },
  {
    path: 'background.image.grayscale',
    name: 'Чёрно-белая',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'image',
    type: 'boolean',
    default: false,
  },
  ...overlayEntries('image'),
  {
    path: 'background.motion.preset',
    name: 'Живой фон',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'motion',
    type: 'enum',
    values: values(motionPresetIds.map((id) => [id, motionPresetNames[id]] as const)),
    default: 'drift',
  },
  {
    path: 'background.motion.colors',
    name: 'Цвета',
    group: 'background',
    scheme: 'common',
    who: BOTH,
    backgroundKind: 'motion',
    type: 'colour-list',
    roles: colourRoleRefs,
    min: 2,
    max: 3,
    default: Object.freeze([
      { role: 'background' },
      { role: 'accent' },
      { role: 'highlight' },
    ] as const),
  },
  {
    path: 'background.motion.speed',
    name: 'Скорость',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'motion',
    type: 'number',
    min: 0.2,
    max: 1,
    step: 0.05,
    default: 0.5,
  },
  {
    path: 'background.motion.intensity',
    name: 'Яркость движения',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'motion',
    type: 'number',
    min: 0.2,
    max: 1,
    step: 0.05,
    default: 0.6,
  },
  {
    path: 'background.motion.scale',
    name: 'Размер',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'motion',
    type: 'number',
    min: 0.5,
    max: 2,
    step: 0.1,
    default: 1,
  },
  {
    path: 'background.motion.cursor',
    name: 'Следовать за указателем',
    group: 'background',
    scheme: null,
    who: BOTH,
    backgroundKind: 'motion',
    type: 'boolean',
    default: false,
  },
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
