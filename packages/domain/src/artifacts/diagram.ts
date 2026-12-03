import { z } from 'zod'

import { artifactBlockKeySchema } from './blocks.ts'
import { artifactRenderLimits } from './limits.ts'

// The diagrams of chat answers (docs/plan/91-chat-diagrams.md; first made for the «Схема» artifact of
// plan 88, §7.13, removed in plan 93, АТ3; spike 7): Mermaid text rendered on the server by one engine — Mermaid 12 in a Chromium of `apps/browser` — cleaned by DOMPurify and shown
// as `<img>`. Pure: the text before the engine, the error for people, the contract of the route.

/**
 * Formatting tags Mermaid shows as text with `htmlLabels: false`; `<br>` stays. `<<choice>>` and
 * `<|--` are no tags. A tag is cut whole, within one label — never across a line (spike 7).
 */
const FORMAT_TAGS =
  /(?<!<)<\/?(?:b|i|u|em|strong|span|font|small|big|sup|sub|mark|code|s|strike|del|ins|p|div)\b[^<>\n]*>/gi
/** A whole text in one fence of one of the languages, or of none: group 2 is its body. */
const fenceOf = (languages: string) =>
  new RegExp(
    String.raw`^\s*(\x60{3,}|~{3,})[ \t]*(?:${languages})?[ \t]*\n([\s\S]*?)\n[ \t]*\1[ \t]*$`,
    'i',
  )
const FENCE = fenceOf('mermaid')
/** `%%{init: …}%%` and its kin: a directive would change the labels, the font or the CSS. */
const DIRECTIVE = /%%\{[\s\S]*?\}%%/g
const NO_BREAK = /[\u00a0\u2007\u202f]/g

/**
 * The text the engine sees (§7.13): no fence, no no-break space, no directive, no `config` of the
 * frontmatter (its `title` stays), formatting tags cut. Nothing else is rewritten: a parse error goes
 * back to its author instead.
 */
export function normalizeDiagramSource(source: string): string {
  let text = source.replace(/\r\n?/g, '\n')
  const fence = FENCE.exec(text)
  if (fence) text = fence[2]!
  text = text.replace(NO_BREAK, ' ').replace(DIRECTIVE, '')
  text = frontmatterTitleOnly(text)
  return text.replace(FORMAT_TAGS, '')
}

/** A frontmatter keeps only its `title`: `config` there is a directive by another name. */
function frontmatterTitleOnly(text: string): string {
  const start = /^\s*---[ \t]*\n/.exec(text)
  if (!start) return text
  const rest = text.slice(start[0].length)
  const end = /^---[ \t]*$/m.exec(rest)
  if (!end) return text
  const head = rest.slice(0, end.index)
  const body = rest.slice(end.index + end[0].length).replace(/^\n/, '')
  const title = head.split('\n').find((line) => /^title:\s*\S/.test(line))
  return title ? `---\n${title}\n---\n${body}` : body
}

/** The line Mermaid named in its error, when it named one: «Parse error on line 3». */
export function diagramErrorLine(message: string): number | null {
  const found = /\bline\s+(\d{1,6})\b/i.exec(message)
  if (!found) return null
  const line = Number(found[1])
  return line > 0 ? line : null
}

/** The words for people: Mermaid's English goes to the agent only (§7.5, §7.7). */
export function diagramErrorRu(line: number | null): string {
  return line === null
    ? 'Схема не нарисована: в тексте ошибка'
    : `Схема не нарисована: ошибка в строке ${line}`
}

/**
 * The engines of a diagram (docs/plan/91-chat-diagrams.md, Д2): Mermaid 12 and PlantUML of
 * `@plantuml/core` (TeaVM), both in the Chromium of the render pool, never in the cabinet.
 */
export const diagramEngines = ['mermaid', 'plantuml'] as const
export type DiagramEngine = (typeof diagramEngines)[number]
export const diagramEngineSchema = z.enum(diagramEngines)

/** The languages of a fenced block PlantUML draws. */
const PLANTUML_LANGUAGES = ['plantuml', 'puml', 'uml']

/** The engine the language of a fenced block names; null — the block is code, not a diagram. */
export function diagramEngineOf(language: string): DiagramEngine | null {
  const name = language.trim().toLowerCase()
  if (name === 'mermaid') return 'mermaid'
  if (PLANTUML_LANGUAGES.includes(name)) return 'plantuml'
  return null
}

const PLANTUML_FENCE = fenceOf(PLANTUML_LANGUAGES.join('|'))
const PLANTUML_START = /^\s*@start\w+/m
const PLANTUML_BOUND = /^\s*@(?:start|end)\w+.*$/gm

/** The text an engine sees, the lines the platform added before the author's, and its emptiness. */
export interface DiagramSource {
  text: string
  /** Lines before the author's first: an error's line minus these is the author's line. */
  addedLines: number
  /** Nothing to draw: the engine is not asked. */
  empty: boolean
}

/**
 * The text PlantUML sees: no fence, no no-break space; a text without `@start…` is wrapped in
 * `@startuml`/`@enduml`. Leading blank lines stay: PlantUML counts them. `!include` and `!theme`
 * stay: the page has no network and no files, so they fail and the error goes back to the author
 * (Д2).
 */
function plantUmlSource(source: string): DiagramSource {
  let text = source.replace(/\r\n?/g, '\n')
  const fence = PLANTUML_FENCE.exec(text)
  if (fence) text = fence[2]!
  text = text.replace(NO_BREAK, ' ').replace(/\s+$/, '')
  const empty = text.replace(PLANTUML_BOUND, '').trim() === ''
  return PLANTUML_START.test(text)
    ? { text, addedLines: 0, empty }
    : { text: `@startuml\n${text}\n@enduml`, addedLines: 1, empty }
}

/** What an engine is given of a text (docs/plan/91-chat-diagrams.md, Д2). */
export function diagramSourceFor(engine: DiagramEngine, source: string): DiagramSource {
  if (engine === 'plantuml') return plantUmlSource(source)
  const text = normalizeDiagramSource(source)
  return { text, addedLines: 0, empty: text.trim() === '' }
}

/** The text an engine sees. */
export function normalizeDiagramFor(engine: DiagramEngine, source: string): string {
  return diagramSourceFor(engine, source).text
}

export interface MessageDiagram {
  engine: DiagramEngine
  /** The text of the block as Markdown gives it: the lines between the fences, unindented. */
  source: string
}

const OPEN_FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/

/** A diagram fence found in a text: the diagram and the lines it takes, its fences included. */
interface DiagramFence {
  diagram: MessageDiagram
  /** The line of the opening fence. */
  first: number
  /** The line of the closing fence; of an unclosed fence, the last line of the text. */
  last: number
}

/**
 * The one scan of the fences of a text, by lines without their ends (`messageDiagrams`,
 * `replaceMessageDiagrams`): as CommonMark reads a fence — an opening of three or more backticks
 * or tildes indented by at most three spaces, a closing of the same character at least as long,
 * the indent of the opening taken off every line. A fence of another language is passed whole, so
 * a diagram fence inside it is code.
 */
function diagramFences(lines: readonly string[]): DiagramFence[] {
  const found: DiagramFence[] = []
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN_FENCE.exec(lines[i]!)
    if (!open) continue
    const [, indent, fence, language] = open
    const mark = fence![0]!
    const close = new RegExp(`^ {0,3}\\${mark}{${fence!.length},}[ \\t]*$`)
    let end = i + 1
    while (end < lines.length && !close.test(lines[end]!)) end++
    const engine = diagramEngineOf(language ?? '')
    if (engine) {
      const strip = new RegExp(`^ {0,${indent!.length}}`)
      const body = lines.slice(i + 1, end).map((line) => line.replace(strip, ''))
      found.push({
        diagram: { engine, source: body.join('\n') },
        first: i,
        last: Math.min(end, lines.length - 1),
      })
    }
    i = end
  }
  return found
}

/**
 * The diagrams of an answer of the agent, in their order (docs/plan/91-chat-diagrams.md, Д4): the
 * fenced blocks of `mermaid`, `plantuml`, `puml` or `uml`. A fence in a list or a quote is not seen:
 * its text then stays code in the chat.
 */
export function messageDiagrams(text: string): MessageDiagram[] {
  return diagramFences(text.replace(/\r\n?/g, '\n').split('\n')).map((fence) => fence.diagram)
}

/**
 * The text with each diagram of `messageDiagrams` — its whole fence, from the opening line to the
 * closing one — replaced by what `replace` returns for it; every other character stays as it was,
 * line ends included (docs/plan/113-document-diagrams.md, СД15: Telegram says «Схема N — картинкой
 * ниже.» and sends the picture after the text). `raw` is the fence as written, to keep one.
 */
export function replaceMessageDiagrams(
  text: string,
  replace: (diagram: MessageDiagram, index: number, raw: string) => string,
): string {
  // Lines and their own ends: `split` with a group keeps the ends at the odd places.
  const pieces = text.split(/(\r\n|\r|\n)/)
  const lines = pieces.filter((_, at) => at % 2 === 0)
  const ends = pieces.filter((_, at) => at % 2 === 1)
  const fences = diagramFences(lines)
  if (fences.length === 0) return text
  /** Lines `from` to `to`, inclusive, with the ends between them but not the last one's. */
  const written = (from: number, to: number) => {
    let out = lines[from]!
    for (let line = from + 1; line <= to; line++) out += ends[line - 1]! + lines[line]!
    return out
  }
  let out = ''
  let next = 0
  for (const [index, fence] of fences.entries()) {
    if (fence.first > next) out += written(next, fence.first - 1) + ends[fence.first - 1]!
    out += replace(fence.diagram, index, written(fence.first, fence.last))
    out += ends[fence.last] ?? ''
    next = fence.last + 1
  }
  return next < lines.length ? out + written(next, lines.length - 1) : out
}

/**
 * What a person is shown of a diagram the server draws (§7.7; plan 91, Д1): drawing, the clean
 * picture, or only the line of an error. The artifact adds its `empty`.
 */
export const diagramViewSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('drawing') }),
  z.strictObject({
    state: z.literal('drawn'),
    svg: z.string().max(artifactRenderLimits.diagramSvgBytes),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.strictObject({ state: z.literal('failed'), line: z.number().int().positive().nullable() }),
])
export type DiagramView = z.infer<typeof diagramViewSchema>

/**
 * The place of a diagram in a section of a document (docs/plan/113-document-diagrams.md, СД3, СД6):
 * the cabinet names the artifact, the block and the order of the diagram in its checked text — never
 * the text: the server reads it itself, so the cabinet is no open renderer.
 */
export const artifactDiagramPlaceSchema = z.strictObject({
  artifactId: z.uuid(),
  block: artifactBlockKeySchema,
  /** The order among `messageDiagrams` of the block's text. */
  index: z.number().int().min(0).max(49),
  /**
   * The revision of the block the cabinet shows: a key of its cache only, never read by the server.
   * The cabinet keys a picture by the text of its diagram too: the check of an agent's write puts
   * new text in at the same revision (plan 88, Ар11).
   */
  rev: z.number().int().min(0).optional(),
})
export type ArtifactDiagramPlace = z.infer<typeof artifactDiagramPlaceSchema>

export const ARTIFACT_DIAGRAM_PATH = '/v1/diagram'

/** `POST /v1/diagram` of `apps/browser`: one text, drawn on the page of its workspace. */
export const artifactDiagramRenderRequestSchema = z.strictObject({
  /** The page is one a workspace (§7.13): a script that ever ran draws no other client's diagram. */
  workspaceId: z.uuid(),
  source: z.string().min(1).max(artifactRenderLimits.diagramChars),
  /** The engine; none — Mermaid (plan 91, Д2). */
  engine: diagramEngineSchema.optional(),
})
export type ArtifactDiagramRenderRequest = z.infer<typeof artifactDiagramRenderRequestSchema>

export const artifactDiagramRenderResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    /** Clean XML of an SVG with its own width and height, for `<img>`. */
    svg: z.string().max(artifactRenderLimits.diagramSvgBytes),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Mermaid's name of the kind of the diagram: flowchart-v2, sequence, gantt… */
    type: z.string().max(40),
  }),
  z.strictObject({
    ok: z.literal(false),
    /** `parse` — the text; `timeout`, `too_large`, `render` — the engine or the picture. */
    reason: z.enum(['parse', 'render', 'timeout', 'too_large']),
    line: z.number().int().positive().nullable(),
    /** The engine's words, for the agent: never shown to a person. */
    message: z.string().max(300),
  }),
])
export type ArtifactDiagramRenderResponse = z.infer<typeof artifactDiagramRenderResponseSchema>

/**
 * A picture of a diagram as PNG (docs/plan/113-document-diagrams.md, СД15): Telegram shows no SVG,
 * so the browser worker draws a kept clean SVG on white in a page without network — at most 2× and
 * 4096 px the long side, padded to the proportions Telegram takes for a photo.
 */
export const ARTIFACT_DIAGRAM_PNG_PATH = '/v1/diagram/png'

/** The bounds of the PNG of a diagram: the sides of a kept SVG, and the answer under 10 MB. */
export const diagramPngLimits = Object.freeze({
  /** The largest side of the SVG and of the PNG, in pixels. */
  sidePx: 20_000,
  /** The PNG in base64: about 10.5 MB of bytes, Telegram takes a photo of at most 10 MB. */
  base64Chars: 14 * 1024 * 1024,
})

const pngSide = z.number().int().positive().max(diagramPngLimits.sidePx)

/** `POST /v1/diagram/png` of `apps/browser`: a clean SVG of the cache and its size. */
export const diagramPngRequestSchema = z.strictObject({
  /**
   * Whose picture it is. No page of the workspace is kept for it: each PNG is drawn in a context of
   * its own, scripts off, closed after it.
   */
  workspaceId: z.uuid(),
  svg: z.string().min(1).max(artifactRenderLimits.diagramSvgBytes),
  width: pngSide,
  height: pngSide,
})
export type DiagramPngRequest = z.infer<typeof diagramPngRequestSchema>

export const diagramPngResponseSchema = z.strictObject({
  png: z.base64().min(1).max(diagramPngLimits.base64Chars),
  /** The size of the PNG, padding included. */
  width: pngSide,
  height: pngSide,
})
export type DiagramPngResponse = z.infer<typeof diagramPngResponseSchema>
