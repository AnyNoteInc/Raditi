import { z } from 'zod'

import { pluralRu } from '../plural.ts'

/**
 * `feed.facts` v1 — what the platform itself knows of a turn's work, below its answer
 * (docs/plan/101-harness-reliability.md, С2, ОН13): how many of the frames the turn changed passed
 * `artifact_layout` since their last change, and how many links of the answer and of the blocks
 * the turn wrote lead to pages the agent did not open. Written by core at the end of a completed
 * turn, never by the model, and only when something is unchecked: a turn where all is checked
 * gets no row. Counts and a closed word only — no address, no title, no text of the turn.
 */

const version = z.literal(1)
const count = z.number().int().min(0).max(1000)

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
    /** Of them, drawn by `artifact_layout` in this turn after their last change. */
    checked: count,
    /** Of the checked ones, those whose last check found problems. */
    flagged: count,
  })
  .refine((layout) => layout.checked <= layout.changed && layout.flagged <= layout.checked, {
    message: 'checked ≤ changed and flagged ≤ checked',
  })

const sourcesSchema = z.strictObject({
  /** Links (distinct addresses) whose site the agent never opened in this chat. */
  unopened: count,
  /**
   * The same, in a turn that searched the web: the agent knew them from the results of the
   * search only (their snippets), not from the page.
   */
  snippet: count,
})

export const feedFactsPayloadSchema = z
  .strictObject({
    v: version,
    layout: layoutSchema.nullable(),
    sources: sourcesSchema.nullable(),
  })
  .refine((row) => feedFactsShown(row), { message: 'a feed.facts row tells something unchecked' })
export type FeedFactsPayload = z.infer<typeof feedFactsPayloadSchema>

type Facts = {
  layout: { unit: FeedFactsUnit; changed: number; checked: number; flagged: number } | null
  sources: { unopened: number; snippet: number } | null
}

/** Whether the facts hold anything to tell: the platform says nothing when all is checked. */
export function feedFactsShown(row: Facts): boolean {
  const layout =
    row.layout !== null && (row.layout.checked < row.layout.changed || row.layout.flagged > 0)
  const sources = row.sources !== null && row.sources.unopened + row.sources.snippet > 0
  return layout || sources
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
})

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
  return parts.join(' ')
}
