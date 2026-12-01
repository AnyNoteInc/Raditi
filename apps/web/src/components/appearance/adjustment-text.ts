import {
  appearanceRoleNames,
  luminanceOf,
  parseHex,
  type Adjustment,
  type AppearanceRoleId,
} from '@repo/domain/appearance'

// The adjustments of the resolver in words (docs/plan/109-appearance.md, §A.1, §E.7): «Мы чуть
// затемнили цвет «Ссылки и выделенный текст» в светлой схеме, чтобы текст читался». Built only from
// the enumerations of the adjustment, never from a value of the client.

/** The names of the roles the client cannot set but the resolver may move. */
const derivedNames: Readonly<Record<string, string>> = Object.freeze({
  onAccent: 'Текст на главной кнопке',
  onAccentText: 'Текст на выделении',
  onHighlight: 'Текст на втором цвете',
  onBubble: 'Текст ваших сообщений',
  accentHover: 'Главная кнопка под указателем',
  accentSoft: 'Мягкий акцент',
  markerSoft: 'Мягкий второй цвет',
  plate: 'Карточки',
  success: 'Цвет «Готово»',
  error: 'Цвет ошибок',
  warning: 'Цвет предупреждений',
  info: 'Цвет подсказок',
  selected: 'Выделенная строка',
})

function roleName(role: string): string | null {
  if (role in appearanceRoleNames) return appearanceRoleNames[role as AppearanceRoleId]
  if (role.startsWith('dot')) return 'Точки состояний'
  return derivedNames[role] ?? null
}

const schemeWords = { light: ' в светлой схеме', dark: ' в тёмной схеме' } as const

/** «затемнили» or «осветлили», by how the luminance moved; «изменили» when it cannot be told. */
function direction(from: string | null, to: string | null): string {
  if (!from || !to || !parseHex(from) || !parseHex(to)) return 'изменили'
  const before = luminanceOf(from)
  const after = luminanceOf(to)
  if (after < before) return 'затемнили'
  if (after > before) return 'осветлили'
  return 'изменили'
}

/** One adjustment in words, or null for one nothing can be said about. */
export function adjustmentText(adjustment: Adjustment): string | null {
  const where = adjustment.scheme ? schemeWords[adjustment.scheme] : ''
  const name = adjustment.role ? roleName(adjustment.role) : null
  const colour = name ? `цвет «${name}»` : 'один из цветов'
  const moved = direction(adjustment.from, adjustment.to)
  switch (adjustment.why) {
    case 'invalid':
      return 'Эти настройки не подошли, поэтому показано оформление Радити'
    case 'text_contrast':
      return `Мы чуть ${moved} ${colour}${where}, чтобы текст читался`
    case 'outline_contrast':
      return `Мы чуть ${moved} ${colour}${where}, чтобы контуры было видно`
    case 'on_colour':
      return `Мы подобрали ${colour}${where}, чтобы надписи читались`
    case 'polarity':
      return adjustment.scheme === 'dark'
        ? `Мы ${moved} ${colour}${where}: в тёмной схеме фон остаётся тёмным`
        : `Мы ${moved} ${colour}${where}: в светлой схеме фон остаётся светлым`
    case 'distinct':
      return `Мы чуть ${moved} ${colour}${where}, чтобы он отличался от соседних`
    case 'gamut':
      return `Экран не покажет ${colour}${where} точно, поэтому взяли ближайший`
    case 'motion_flash':
      return adjustment.role === 'background.intensity'
        ? 'Мы приглушили живой фон, чтобы он не мерцал'
        : 'Мы замедлили живой фон, чтобы он не мерцал'
    case 'image_gone':
      return 'Картинки фона больше нет, поэтому фон сплошной'
    case 'backdrop_contrast':
      return 'Мы приглушили фон, чтобы текст на нём читался'
    case 'borders':
      return 'Без границ карточки сливаются с подложкой, поэтому оставили тонкие границы'
    case 'fallback':
      return name
        ? `${colour[0]!.toUpperCase()}${colour.slice(1)}${where} не удалось сделать читаемым, поэтому взяли надёжный`
        : `Цвета${where} не удалось согласовать, поэтому взяли надёжные`
  }
}

/** The adjustments in words, each said once, in the order of the resolver. */
export function adjustmentTexts(adjustments: readonly Adjustment[]): string[] {
  const texts = adjustments.map(adjustmentText).filter((text): text is string => text !== null)
  return [...new Set(texts)]
}
