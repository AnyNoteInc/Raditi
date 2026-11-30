import { letterBoundedWord as word } from '../memory/rules.ts'

// When the agent may change the look of the cabinet at once (docs/plan/109-appearance.md, §C.1,
// §C.3, Оф17, Оф20): the family of tools is offered only when the chat has an author who allows it
// and someone watches the pass; a change applies at once only when the author's own words of this
// pass speak of the look. Built on word ends, so «телефон», «фонд» and «цветы» are not «фон» and
// «цвет». A false hit is a change the client sees at once and undoes in one click.

const L = String.raw`\p{L}*`
/** The nouns of the look a «тема», «тёмный» or «светлый» must stand near (up to two words apart). */
// Whole word forms, not bare stems: «темп», «фонд», «цветы», «видео» and «обо всём» are not the look.
const lookNoun = String.raw`(?:тем(?:а|у|ы|е|ой|ою|ам|ах|ами)|схем${L}|режим${L}|фон(?:а|у|ом|е|ы|ов)?|оформлени${L}|кабинет${L}|интерфейс${L}|цвет(?:а|у|ом|е|ов|ами|ах)?|вид(?:а|у|ом|е|ы)?|обо(?:и|ев|ям|ями|ях)|дизайн${L})`
const near = (first: string, second: string) =>
  word(String.raw`${first}(?:\s+\p{L}+){0,2}\s+${second}|${second}(?:\s+\p{L}+){0,2}\s+${first}`)

const asks = [
  word(String.raw`оформлени${L}`),
  // «тема» only beside the words of the look: «тема письма» is not one.
  near(String.raw`тем(?:а|у|ы|е|ой|ою)`, lookNoun),
  // «тёмный», «светлый» only beside them too: «тёмный шоколад» is not one.
  near(String.raw`(?:темн|светл)${L}`, lookNoun),
  word(String.raw`(?:по)?(?:темнее|светлее)`),
  word(String.raw`фон(?:а|у|ом|е|ы|ов)?`),
  word(String.raw`обо(?:и|ев|ям|ями|ях)`),
  word(String.raw`цвет(?:а|у|ом|е|ов|ами|ах)?`),
  word(String.raw`палитр${L}`),
  word(String.raw`шрифт${L}`),
  word(String.raw`акцент${L}`),
  word(String.raw`скругл${L}`),
  word(String.raw`как\s+на\s+(?:моем|нашем)\s+сайте`),
  word(String.raw`дизайн${L}\s+кабинет${L}`),
  word(String.raw`dark\s+mode|light\s+mode|themes?|backgrounds?|fonts?|colou?rs?`),
]

/**
 * Whether the author's own words of a pass speak of the look (§C.3, Оф20). Only their words: the
 * instructions, the files and what the tools brought are never read here.
 */
export function askedAboutAppearance(words: string): boolean {
  const text = words.normalize('NFC').replace(/ё/gu, 'е').replace(/Ё/gu, 'Е')
  return asks.some((pattern) => pattern.test(text))
}

/**
 * Whether a pass gets the families `appearance` and `appearance_changes` (§C.1, К12): mcp decides
 * the tools, core the section of the instructions, both by this one predicate.
 */
export function appearanceToolsOffered(input: {
  authorId: string | null
  agentMayChange: boolean
  unattended: boolean
}): boolean {
  return input.authorId !== null && input.agentMayChange && !input.unattended
}
