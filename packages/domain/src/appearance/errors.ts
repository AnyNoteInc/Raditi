import type { z } from 'zod'

import { DomainError } from '../errors.ts'

// The refusals of the cabinet's look (docs/plan/109-appearance.md, §C.2, §E.6). The English message
// is for the logs and the agent; the client reads the Russian text of the code
// (`appearanceRefusalTexts`). A message never repeats a value it was given (С3, ОН15): only the
// path of the field and what the field takes.

export const appearanceRefusalCodes = [
  'APPEARANCE_INVALID',
  'APPEARANCE_TURN_LIMIT',
  'APPEARANCE_IMAGE_NOT_FOUND',
  'APPEARANCE_IMAGES_LIMIT',
  'APPEARANCE_VERSION_CHANGED',
  'APPEARANCE_THEMES_LIMIT',
  'APPEARANCE_THEME_NAME_TAKEN',
  'APPEARANCE_THEME_NOT_FOUND',
  'APPEARANCE_CHANGE_NOT_FOUND',
  'APPEARANCE_CHANGE_SETTLED',
  'APPEARANCE_CHANGED_SINCE',
] as const
export type AppearanceRefusalCode = (typeof appearanceRefusalCodes)[number]

const refusal = (code: AppearanceRefusalCode, message: string, httpStatus: number): DomainError =>
  new DomainError(code, message, httpStatus)

/** A spec, a change or a reset that is not one: the path and what it takes, never the value. */
export const appearanceInvalid = (message = 'The look does not pass its checks'): DomainError =>
  refusal('APPEARANCE_INVALID', message, 400)
export const appearanceTurnLimit = (): DomainError =>
  refusal(
    'APPEARANCE_TURN_LIMIT',
    'At most 5 changes of the look a turn: put everything into one appearance_set',
    409,
  )
/** Not there, someone else's, or deleted: never told apart. */
export const appearanceImageNotFound = (): DomainError =>
  refusal(
    'APPEARANCE_IMAGE_NOT_FOUND',
    'No such picture among the pictures the client uploaded for the background',
    404,
  )
export const appearanceImagesLimit = (): DomainError =>
  refusal('APPEARANCE_IMAGES_LIMIT', 'The account has 12 background pictures already', 409)
export const appearanceVersionChanged = (): DomainError =>
  refusal('APPEARANCE_VERSION_CHANGED', 'The look was changed since it was read', 409)
export const appearanceThemesLimit = (): DomainError =>
  refusal('APPEARANCE_THEMES_LIMIT', 'The account has 24 saved looks already', 409)
export const appearanceThemeNameTaken = (): DomainError =>
  refusal('APPEARANCE_THEME_NAME_TAKEN', 'A saved look with this name exists', 409)
export const appearanceThemeNotFound = (): DomainError =>
  refusal('APPEARANCE_THEME_NOT_FOUND', 'No such saved look', 404)
/** Not there or another person's: never told apart. */
export const appearanceChangeNotFound = (): DomainError =>
  refusal('APPEARANCE_CHANGE_NOT_FOUND', 'No such change of the look', 404)
/** A proposal applied, declined or reverted already. */
export const appearanceChangeSettled = (): DomainError =>
  refusal('APPEARANCE_CHANGE_SETTLED', 'This change of the look was decided already', 409)
/** «Вернуть как было» after the look changed again: only with `force`. */
export const appearanceChangedSince = (): DomainError =>
  refusal('APPEARANCE_CHANGED_SINCE', 'The look was changed again after this change', 409)

/** What the client reads for each code: «вы», no jargon, without a final period. */
export const appearanceRefusalTexts: Readonly<Record<AppearanceRefusalCode, string>> =
  Object.freeze({
    APPEARANCE_INVALID: 'Такие настройки оформления не подходят',
    APPEARANCE_TURN_LIMIT: 'Агент меняет оформление не больше 5 раз за один ответ',
    APPEARANCE_IMAGE_NOT_FOUND: 'Этой картинки больше нет — загрузите её снова',
    APPEARANCE_IMAGES_LIMIT: 'Картинок для фона уже 12 — удалите ненужные',
    APPEARANCE_VERSION_CHANGED:
      'Оформление изменилось в другом окне или его поменял агент. Загрузите новое',
    APPEARANCE_THEMES_LIMIT: 'Сохранённых оформлений уже 24 — удалите ненужные',
    APPEARANCE_THEME_NAME_TAKEN: 'Оформление с таким названием уже есть',
    APPEARANCE_THEME_NOT_FOUND: 'Такого оформления больше нет',
    APPEARANCE_CHANGE_NOT_FOUND: 'Такого изменения оформления нет',
    APPEARANCE_CHANGE_SETTLED: 'Это изменение оформления уже применено или отклонено',
    APPEARANCE_CHANGED_SINCE: 'После этого оформление меняли ещё раз',
  })

const SEGMENT = /^(?:[a-zA-Z]{1,24}|\d{1,2})$/

/** The path of an issue as `changes.colors.accent` — only names of the schema and indices. */
function pathText(path: readonly PropertyKey[]): string {
  const segments = path.map((segment) =>
    typeof segment === 'number' || (typeof segment === 'string' && SEGMENT.test(segment))
      ? String(segment)
      : '?',
  )
  return segments.length > 0 ? segments.join('.') : '(root)'
}

/** What an issue says the field takes, from the schema alone. */
function acceptsText(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_format':
      return issue.format === 'regex'
        ? 'a colour as #RRGGBB'
        : `a value in the format ${issue.format}`
    case 'invalid_value':
      return `one of: ${issue.values
        .filter((value) => typeof value === 'string' || typeof value === 'number')
        .map(String)
        .join(', ')}`
    case 'invalid_union':
      return 'one of the forms the field takes'
    case 'invalid_type':
      return `a value of type ${issue.expected}`
    case 'too_small':
      return issue.origin === 'array'
        ? `at least ${String(issue.minimum)} items`
        : `at least ${String(issue.minimum)}`
    case 'too_big':
      return issue.origin === 'array'
        ? `at most ${String(issue.maximum)} items`
        : `at most ${String(issue.maximum)}`
    case 'not_multiple_of':
      return `a multiple of ${String(issue.divisor)}`
    case 'unrecognized_keys':
      return 'no other fields: remove the unknown ones'
    case 'custom':
      return SAFE_MESSAGE.test(issue.message) ? issue.message : 'a value of the catalog'
    default:
      return 'a value of the catalog'
  }
}

// The messages of the schemas of this module: a range and a step, the size, «nothing to change».
const SAFE_MESSAGE = /^[a-zA-Z0-9 .,:()-]{1,80}$/

/**
 * The message of APPEARANCE_INVALID for an error of zod (§C.1): up to five issues as «path: what
 * it takes». The values given are never repeated — not even a key the schema does not know.
 */
export function appearanceInvalidMessage(error: z.ZodError): string {
  const lines = error.issues
    .slice(0, 5)
    .map((issue) => `${pathText(issue.path)}: ${acceptsText(issue)}`)
  return `The look does not pass its checks. ${lines.join('; ')}`
}

/** APPEARANCE_INVALID for an error of zod. */
export const appearanceInvalidOf = (error: z.ZodError): DomainError =>
  appearanceInvalid(appearanceInvalidMessage(error))
