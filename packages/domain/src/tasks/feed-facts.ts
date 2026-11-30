import { z } from 'zod'

import { pluralRu } from '../plural.ts'

/**
 * `feed.facts` v1 — what the platform itself knows of a turn's work, below its answer
 * (docs/plan/101-harness-reliability.md, С2, ОН13): how many of the frames the turn changed passed
 * `artifact_layout` since their last change, and how many links of the answer and of the blocks
 * the turn wrote lead to pages the agent did not open. Written by core at the end of a completed
 * turn, never by the model, and only when something is unchecked: a turn where all is checked
 * gets no row. Counts and a closed word only — no address, no title, no text of the turn.
 *
 * `claims` (К3, ОН20) — what the audit of the answer found worth checking again, in a row of its
 * own written after the audit: at most three short quotes of the turn's own words, each found
 * verbatim in its answer or its blocks by core, with a closed reason. The auditor's words never
 * reach the client: only the quote and the platform's phrase of the reason.
 *
 * `turn` (plan 102, И4) — the number of the turn the row tells of: the audit comes up to 30 s after
 * the answer, and the client may have written again by then; the feed shows the row in its turn
 * (`factsInTheirTurns`), not below the client's next words. A row written before it has none and
 * stays where its id puts it.
 */

const version = z.literal(1)
const count = z.number().int().min(0).max(1000)
const turnNo = z.number().int().min(1).max(999_999)

/**
 * What the frames are called: the kind of the artifacts the turn changed — slides of a
 * presentation, screens of a canvas, pictures — or `frame` when the turn changed several kinds.
 */
export const feedFactsUnits = ['slide', 'screen', 'picture', 'frame'] as const
export type FeedFactsUnit = (typeof feedFactsUnits)[number]

const layoutSchema = z
  .strictObject({
    unit: z.enum(feedFactsUnits),
    /** Top-level frames the turn changed and that are still there. */
    changed: count.min(1),
    /**
     * Of them, drawn by `artifact_layout` in this turn after their last change, or brought back by
     * the turn's last edit to the revisions that check drew (plan 106, Н4).
     */
    checked: count,
    /** Of the checked ones, those whose last check found problems. */
    flagged: count,
  })
  .refine((layout) => layout.checked <= layout.changed && layout.flagged <= layout.checked, {
    message: 'checked ≤ changed and flagged ≤ checked',
  })

const sourcesSchema = z.strictObject({
  /**
   * Links (distinct addresses) whose site the agent never opened in this chat; a contact (a phone,
   * a mail, a dialog of a messenger) is no link of a source (plan 106, Н4).
   */
  unopened: count,
  /**
   * Of the links whose site the agent never opened, those the platform's search of this turn
   * found (their hashes among its results, plan 102, finding B): the agent knew them from the
   * snippets only, not from the page. Not counted in `unopened`.
   */
  snippet: count,
})

/**
 * Why a claim is worth checking again (К3): it disagrees with something the turn itself read
 * (`refuted`), a figure has no source (`unsourced`), one figure stands for different things
 * (`scope`), a calculation of the turn does not add up (`arithmetic`).
 */
export const feedClaimKinds = ['refuted', 'arithmetic', 'scope', 'unsourced'] as const
export type FeedClaimKind = (typeof feedClaimKinds)[number]

export const feedClaimLimits = Object.freeze({
  /** Items of one line. */
  items: 3,
  /** Characters of one quote. */
  quote: 90,
})

/**
 * A quote of the turn's own words: one line, short, no link, no guillemets of its own (the line
 * puts it in «»). Core checks it is a part of the answer or of the blocks the turn wrote.
 */
export const feedClaimQuoteSchema = z
  .string()
  .min(2)
  .max(feedClaimLimits.quote)
  .refine((quote) => quote.trim() === quote && !/[\n\r«»<>]|https?:|www\./iu.test(quote), {
    message: 'a quote is one line of plain words, no link',
  })

const claimSchema = z.strictObject({
  kind: z.enum(feedClaimKinds),
  quote: feedClaimQuoteSchema,
})

export const feedFactsPayloadSchema = z
  .strictObject({
    v: version,
    layout: layoutSchema.nullable(),
    sources: sourcesSchema.nullable(),
    claims: z.array(claimSchema).min(1).max(feedClaimLimits.items).optional(),
    turn: turnNo.optional(),
  })
  .refine((row) => feedFactsShown(row), { message: 'a feed.facts row tells something unchecked' })
export type FeedFactsPayload = z.infer<typeof feedFactsPayloadSchema>

type Facts = {
  layout: { unit: FeedFactsUnit; changed: number; checked: number; flagged: number } | null
  sources: { unopened: number; snippet: number } | null
  claims?: readonly { kind: FeedClaimKind | 'other'; quote: string }[] | undefined
}

/** Whether the facts hold anything to tell: the platform says nothing when all is checked. */
export function feedFactsShown(row: Facts): boolean {
  const layout =
    row.layout !== null && (row.layout.checked < row.layout.changed || row.layout.flagged > 0)
  const sources = row.sources !== null && row.sources.unopened + row.sources.snippet > 0
  const claims = (row.claims?.length ?? 0) > 0
  return layout || sources || claims
}

/** The tolerant reading: a unit added later reads as `frame`; a broken row is unreadable. */
export const readFeedFacts = z.object({
  layout: z
    .object({
      unit: z.string().transform((unit): FeedFactsUnit => {
        const known = feedFactsUnits.find((each) => each === unit)
        return known ?? 'frame'
      }),
      changed: z.number().int().min(1),
      checked: z.number().int().min(0),
      flagged: z.number().int().min(0),
    })
    .nullable(),
  sources: z
    .object({ unopened: z.number().int().min(0), snippet: z.number().int().min(0) })
    .nullable(),
  /** A reason added later reads as `other`: the quote is told without a reason. */
  claims: z
    .array(
      z.object({
        kind: z.string().transform((kind): FeedClaimKind | 'other' => {
          const known = feedClaimKinds.find((each) => each === kind)
          return known ?? 'other'
        }),
        quote: z.string().min(1),
      }),
    )
    .optional(),
  /** A turn that does not read is no turn: the row stays where its id puts it. */
  turn: turnNo.optional().catch(undefined),
})

/**
 * The rows of a feed with each `feed.facts` row that names its turn shown in that turn (plan 102,
 * И4): a row that came after the client's next words — the audit of claims answers up to 30 s
 * after the turn — goes back to the end of its turn, before the first request after that turn's
 * `feed.result`. A row whose turn's answer is not among the rows, or that already stands in its
 * turn, keeps its place; the order of every other row is kept.
 */
export function factsInTheirTurns<T extends { type: string }>(rows: readonly T[]): T[] {
  const turnOf = (row: T): unknown => (row as { turn?: unknown }).turn
  const out: T[] = []
  for (const row of rows) {
    const turn = row.type === 'feed.facts' ? turnOf(row) : undefined
    if (typeof turn !== 'number') {
      out.push(row)
      continue
    }
    const result = out.findLastIndex((each) => each.type === 'feed.result' && turnOf(each) === turn)
    const next =
      result < 0
        ? -1
        : out.findIndex((each, index) => index > result && each.type === 'feed.request')
    if (next < 0) out.push(row)
    else out.splice(next, 0, row)
  }
  return out
}

/** «из 22 слайдов» — the genitive after «из». */
const ofWords: Record<FeedFactsUnit, readonly [string, string]> = {
  slide: ['слайда', 'слайдов'],
  screen: ['экрана', 'экранов'],
  picture: ['изображения', 'изображений'],
  frame: ['кадра', 'кадров'],
}
/** «на 2 слайдах» — the prepositional after «на». */
const onWords: Record<FeedFactsUnit, readonly [string, string]> = {
  slide: ['слайде', 'слайдах'],
  screen: ['экране', 'экранах'],
  picture: ['изображении', 'изображениях'],
  frame: ['кадре', 'кадрах'],
}

/** The platform's phrase of a reason (К3): neutral, of the words, never of the agent. */
const claimWords: Record<FeedClaimKind, string> = {
  refuted: 'расходится с источником',
  arithmetic: 'не сходится расчёт',
  scope: 'одна цифра в разных значениях',
  unsourced: 'не указан источник',
}

/** A quote as the line shows it: one line, within the bound, the guillemets its own. */
function shownQuote(quote: string): string {
  const flat = quote.replace(/[«»]/gu, '"').replace(/\s+/gu, ' ').trim()
  return flat.length > feedClaimLimits.quote
    ? `${flat.slice(0, feedClaimLimits.quote - 1).trimEnd()}…`
    : flat
}

/**
 * The line of the platform (С2, ОН13): short, neutral, only what is unchecked —
 * «Проверено оформление 20 из 22 слайдов. Ссылки, которые агент не открывал: 2.» An empty string —
 * nothing to tell (a row the writer would never write).
 */
export function feedFactsText(row: Facts): string {
  const parts: string[] = []
  const { layout, sources } = row
  if (layout !== null && (layout.checked < layout.changed || layout.flagged > 0)) {
    const [ofOne, ofMany] = ofWords[layout.unit]
    const [onOne, onMany] = onWords[layout.unit]
    const checked = Math.min(layout.checked, layout.changed)
    let line = `Проверено оформление ${checked} из ${layout.changed} ${pluralRu(layout.changed, ofOne, ofMany, ofMany)}`
    const flagged = Math.min(layout.flagged, checked)
    if (flagged > 0)
      line += `, замечания остались на ${flagged} ${pluralRu(flagged, onOne, onMany, onMany)}`
    parts.push(`${line}.`)
  }
  if (sources !== null && sources.unopened > 0)
    parts.push(`Ссылки, которые агент не открывал: ${sources.unopened}.`)
  if (sources !== null && sources.snippet > 0)
    parts.push(`Ссылки, которые агент видел только в результатах поиска: ${sources.snippet}.`)
  // К3: «Что стоит перепроверить: «…» — не указан источник; «…» — не сходится расчёт.»
  const claims = (row.claims ?? [])
    .filter((claim) => claim.quote.trim() !== '')
    .slice(0, feedClaimLimits.items)
  if (claims.length > 0)
    parts.push(
      `Что стоит перепроверить: ${claims
        .map((claim) =>
          claim.kind === 'other'
            ? `«${shownQuote(claim.quote)}»`
            : `«${shownQuote(claim.quote)}» — ${claimWords[claim.kind]}`,
        )
        .join('; ')}.`,
    )
  return parts.join(' ')
}
