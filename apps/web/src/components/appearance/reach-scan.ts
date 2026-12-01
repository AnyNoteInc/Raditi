import ts from 'typescript'

/**
 * The literal sizes of the cabinet that an appearance cannot reach (docs/plan/109-appearance.md,
 * §A.10, Оф15): a numeric `fontSize` (MUI makes pixels of it), a pixel `borderRadius`, a duration
 * in milliseconds in a transition or an animation, `brandColors.` outside the fixed pages. Read by
 * the codemod that rewrites them (`scripts/codemods/appearance-reach.ts`) and by the scanner test
 * that keeps new ones out. Nothing of the app imports this module: it parses with TypeScript.
 */

/**
 * What a literal is: a size of text, a corner, a duration, a platform colour taken directly, a
 * focus ring of its own (`focusRing` of `@/lib/look`, §K, Оф39), a pill forced on a button with
 * text (it follows «Форма кнопок» through the theme, Оф38).
 */
export type ReachKind = 'fontSize' | 'radius' | 'duration' | 'brandColors' | 'focus' | 'buttonShape'

/** A replacement of `source.slice(start, end)`. */
export type ReachEdit = { start: number; end: number; text: string }

export type ReachFinding = {
  kind: ReachKind
  /** 1-based. */
  line: number
  /** The literal as written. */
  text: string
  /** Kept on purpose: marked `appearance: fixed`. */
  fixed: boolean
}

export type ReachScan = {
  findings: ReachFinding[]
  edits: ReachEdit[]
  /** The helpers of `@/lib/look` the edits call. */
  helpers: Set<'radius' | 'motionMs'>
}

/** Marks a literal kept on purpose: on its line, or before the statement or property holding it. */
export const FIXED_MARK = 'appearance: fixed'

/** Files under `src/` that keep their literals: the landing, the public pages, content sheets. */
export const FIXED_FILES: readonly RegExp[] = [
  /^components\/landing\//,
  /^components\/public\//,
  /^app\/\(about\)\//,
  /^app\/a\//,
  /^app\/v\//,
  /^app\/onboarding\//,
  // Painted without the theme, when the app itself has failed.
  /^app\/global-error\.tsx$/,
  // Content sheets (§A.11): the document, the canvas, the slides are the client's content.
  /^components\/chat\/agent-document\.tsx$/,
  /^components\/artifacts\/artifact-document-text\.tsx$/,
  /^components\/artifacts\/artifact-document\.tsx$/,
  /^components\/artifacts\/editor\//,
  /^components\/artifacts\/canvas\//,
  /^components\/artifacts\/slides\//,
]

/** Files that may take `brandColors.` directly (§A.10): icons, the manifest, fixed looks. */
export const BRAND_COLOR_FILES: readonly RegExp[] = [
  /^app\/manifest\.ts$/,
  /^app\/apple-icon\.tsx$/,
  /^app\/icon\.tsx$/,
  /^app\/global-error\.tsx$/,
  /^components\/landing\//,
  /^components\/public\//,
  // The previews of the platform's fixed looks («Тема оформления»; plan 109, §A.10).
  /^components\/appearance\//,
  /^components\/account\/settings-panel\.tsx$/,
]

export const isFixedFile = (path: string) => FIXED_FILES.some((pattern) => pattern.test(path))
export const mayUseBrandColors = (path: string) =>
  BRAND_COLOR_FILES.some((pattern) => pattern.test(path))

const RADIUS_KEYS = new Set([
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderStartStartRadius',
  'borderStartEndRadius',
  'borderEndStartRadius',
  'borderEndEndRadius',
])
const DURATION_KEYS = new Set([
  'transition',
  'transitionDuration',
  'transitionDelay',
  'animation',
  'animationDuration',
  'animationDelay',
])

/** Constants that hold a size of text: `fontSize`, `sectionTitleSize`, `labelFontSize`. */
const FONT_SIZE_NAME = /(?:^fontSize|FontSize|TitleSize)$/

/** Pixel radii that are not a scale of the look: a pill and a circle. */
const KEPT_RADII = new Set(['999'])

const PX = /(?<![\w.$-])(\d+(?:\.\d+)?)px\b/g
/**
 * A duration in milliseconds or in seconds: `120ms`, `1.6s` (a pulse of 1.6 s is `motionMs(1600)`),
 * or a short duration of the platform, `var(--raditi-motion-fast)`, which no appearance scales.
 */
const MS = /(?<![\w.$-])(\d+(?:\.\d+)?)(m?s)\b|var\(--raditi-motion-(press|fast|base)\)/g

/** `motionTokens` of `@repo/ui` in milliseconds. */
const PLATFORM_DURATIONS: Readonly<Record<string, string>> = {
  press: '90',
  fast: '160',
  base: '240',
}

/** The argument of the call for one match: pixels as written, a duration in milliseconds. */
function argumentOf(match: readonly (string | undefined)[]): string {
  const [, number = '', unit, token] = match
  if (token !== undefined) return PLATFORM_DURATIONS[token] ?? number
  return unit === 's' ? String(Number((Number(number) * 1000).toFixed(3))) : number
}

function keyOf(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text
  return null
}

/** `17` → `'1.0625rem'`: the same pixels at the root of 16 px. */
export function remOf(px: number): string {
  return `'${Number((px / 16).toFixed(6))}rem'`
}

/** Text of a template literal part, escaped for a template. */
const escapeTemplate = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')

/**
 * A string with its numbers replaced by calls: `'0 8px 8px 0'` → `` `0 ${radius(8)} ${radius(8)} 0` ``,
 * `'8px'` → `radius(8)`. Null when nothing changes.
 */
function rewriteString(
  value: string,
  pattern: RegExp,
  call: string,
  keep: (number: string) => boolean,
): string | null {
  const whole = new RegExp(`^(?:${pattern.source})$`).exec(value.trim())
  if (whole && !keep(whole[1] ?? '') && value.trim() === value) {
    return `${call}(${argumentOf(whole)})`
  }
  let changed = false
  const parts: string[] = []
  let last = 0
  for (const match of value.matchAll(new RegExp(pattern.source, 'g'))) {
    const number = match[1] ?? ''
    if (keep(number)) continue
    changed = true
    parts.push(escapeTemplate(value.slice(last, match.index)), `\${${call}(${argumentOf(match)})}`)
    last = (match.index ?? 0) + match[0].length
  }
  if (!changed) return null
  parts.push(escapeTemplate(value.slice(last)))
  return `\`${parts.join('')}\``
}

/** Template text with its numbers replaced by substitutions (the raw text, kept escaped). */
function rewriteTemplateText(
  raw: string,
  pattern: RegExp,
  call: string,
  keep: (number: string) => boolean,
): string | null {
  let changed = false
  const text = raw.replace(
    new RegExp(pattern.source, 'g'),
    (whole: string, ...groups: unknown[]) => {
      const match = [whole, ...groups.slice(0, 3)].map((group) =>
        typeof group === 'string' ? group : undefined,
      )
      if (keep(match[1] ?? '')) return whole
      changed = true
      return `\${${call}(${argumentOf(match)})}`
    },
  )
  return changed ? text : null
}

function hasFixedMark(node: ts.Node, source: ts.SourceFile): boolean {
  const text = source.text
  const lineOf = (position: number) => source.getLineAndCharacterOfPosition(position).line
  const lineEnd = (line: number) => {
    const starts = source.getLineStarts()
    return line + 1 < starts.length ? (starts[line + 1] ?? text.length) : text.length
  }
  const lineText = (line: number) => text.slice(source.getLineStarts()[line] ?? 0, lineEnd(line))
  // On the line of the literal, or on the line its property ends.
  const start = node.getStart(source)
  if (lineText(lineOf(start)).includes(FIXED_MARK)) return true
  if (lineText(lineOf(node.getEnd())).includes(FIXED_MARK)) return true
  // Before a property, a statement or a JSX attribute that holds it.
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (
      ts.isPropertyAssignment(current) ||
      ts.isStatement(current) ||
      ts.isJsxAttribute(current) ||
      ts.isVariableDeclaration(current)
    ) {
      const ranges = ts.getLeadingCommentRanges(text, current.getFullStart()) ?? []
      if (ranges.some((range) => text.slice(range.pos, range.end).includes(FIXED_MARK))) return true
    }
    if (ts.isSourceFile(current)) break
  }
  return false
}

/** Finds the literals of one file under `src/` and the edits that make them follow the look. */
export function scanReach(sourceText: string, path: string): ReachScan {
  const source = ts.createSourceFile(
    path,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const scan: ReachScan = { findings: [], edits: [], helpers: new Set() }
  const lineOf = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const fixedFile = isFixedFile(path)

  /** Reports a literal; true when it is to be rewritten. */
  const report = (kind: ReachKind, node: ts.Node): boolean => {
    const fixed = kind !== 'brandColors' && hasFixedMark(node, source)
    scan.findings.push({ kind, line: lineOf(node), text: node.getText(source), fixed })
    return !fixed
  }

  /** The values a property takes: itself, the branches of a condition, a responsive object. */
  function leaves(value: ts.Expression, visit: (leaf: ts.Expression) => void) {
    if (ts.isParenthesizedExpression(value) || ts.isAsExpression(value)) {
      leaves(value.expression, visit)
    } else if (ts.isConditionalExpression(value)) {
      leaves(value.whenTrue, visit)
      leaves(value.whenFalse, visit)
    } else if (
      ts.isBinaryExpression(value) &&
      value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ) {
      leaves(value.left, visit)
      leaves(value.right, visit)
    } else if (ts.isObjectLiteralExpression(value)) {
      for (const property of value.properties) {
        if (ts.isPropertyAssignment(property)) leaves(property.initializer, visit)
      }
    } else if (ts.isArrayLiteralExpression(value)) {
      for (const element of value.elements) leaves(element, visit)
    } else {
      visit(value)
    }
  }

  function fontSize(leaf: ts.Expression) {
    if (!ts.isNumericLiteral(leaf)) return
    const px = Number(leaf.text)
    if (px === 0) return
    if (report('fontSize', leaf)) {
      scan.edits.push({ start: leaf.getStart(source), end: leaf.getEnd(), text: remOf(px) })
    }
  }

  function inString(
    leaf: ts.Expression,
    kind: ReachKind,
    pattern: RegExp,
    call: 'radius' | 'motionMs',
    keep: (number: string) => boolean,
  ) {
    if (ts.isStringLiteral(leaf) || ts.isNoSubstitutionTemplateLiteral(leaf)) {
      const text = ts.isNoSubstitutionTemplateLiteral(leaf)
        ? (leaf.rawText ?? leaf.text)
        : leaf.text
      const next = ts.isNoSubstitutionTemplateLiteral(leaf)
        ? rewriteTemplateText(text, pattern, call, keep)
        : rewriteString(text, pattern, call, keep)
      if (next === null) return
      if (!report(kind, leaf)) return
      scan.helpers.add(call)
      scan.edits.push({
        start: leaf.getStart(source),
        end: leaf.getEnd(),
        text: ts.isNoSubstitutionTemplateLiteral(leaf) ? `\`${next}\`` : next,
      })
    } else if (ts.isTemplateExpression(leaf)) {
      const spans: { node: ts.Node; raw: string; open: string; close: string }[] = [
        { node: leaf.head, raw: leaf.head.rawText ?? leaf.head.text, open: '`', close: '${' },
        ...leaf.templateSpans.map((span) => ({
          node: span.literal,
          raw: span.literal.rawText ?? span.literal.text,
          open: '}',
          close: ts.isTemplateTail(span.literal) ? '`' : '${',
        })),
      ]
      let found = false
      const edits: ReachEdit[] = []
      for (const span of spans) {
        const next = rewriteTemplateText(span.raw, pattern, call, keep)
        if (next === null) continue
        found = true
        edits.push({
          start: span.node.getStart(source),
          end: span.node.getEnd(),
          text: `${span.open}${next}${span.close}`,
        })
      }
      if (!found) return
      if (!report(kind, leaf)) return
      scan.helpers.add(call)
      scan.edits.push(...edits)
    }
  }

  /** A ring of its own: a pixel width or the accent colour instead of «Рамка фокуса». */
  function focusLeaf(key: 'outline' | 'outlineColor', leaf: ts.Expression) {
    const text =
      ts.isStringLiteral(leaf) || ts.isNoSubstitutionTemplateLiteral(leaf) ? leaf.text : null
    const own =
      key === 'outlineColor'
        ? text === 'primary.main'
        : ts.isNumericLiteral(leaf) || (text !== null && /^\d+(?:\.\d+)?px solid\b/.test(text))
    if (own) report('focus', leaf)
  }

  /** `sx={{ borderRadius: '999px' }}` on a `Button`: the theme gives it «Форма кнопок». */
  function buttonShape(attribute: ts.JsxAttribute) {
    const element = attribute.parent.parent
    const tag =
      ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element)
        ? element.tagName.getText(source)
        : ''
    if (tag !== 'Button' || attribute.name.getText(source) !== 'sx') return
    const look = (node: ts.Node) => {
      if (
        ts.isPropertyAssignment(node) &&
        keyOf(node.name) === 'borderRadius' &&
        (ts.isStringLiteral(node.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(node.initializer)) &&
        node.initializer.text === '999px'
      ) {
        report('buttonShape', node.initializer)
      }
      ts.forEachChild(node, look)
    }
    if (attribute.initializer) look(attribute.initializer)
  }

  function visit(node: ts.Node) {
    if (!fixedFile && ts.isJsxAttribute(node)) buttonShape(node)
    if (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === 'brandColors') {
      if (!mayUseBrandColors(path)) report('brandColors', node)
    }
    // A size of text kept in a constant and spread into `sx` later: `const fontSize = { xs: 18 }`.
    if (
      !fixedFile &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      FONT_SIZE_NAME.test(node.name.text) &&
      node.initializer
    ) {
      leaves(node.initializer, fontSize)
    }
    if (!fixedFile && ts.isPropertyAssignment(node)) {
      const key = keyOf(node.name)
      if (key === 'fontSize') {
        leaves(node.initializer, fontSize)
      } else if (key !== null && RADIUS_KEYS.has(key)) {
        leaves(node.initializer, (leaf) =>
          inString(leaf, 'radius', PX, 'radius', (number) => KEPT_RADII.has(number)),
        )
      } else if (key !== null && DURATION_KEYS.has(key)) {
        leaves(node.initializer, (leaf) => inString(leaf, 'duration', MS, 'motionMs', () => false))
      } else if (key === 'outline' || key === 'outlineColor') {
        leaves(node.initializer, (leaf) => focusLeaf(key, leaf))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return scan
}

/** The source with the edits applied (they never overlap). */
export function applyEdits(sourceText: string, edits: readonly ReachEdit[]): string {
  let text = sourceText
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  }
  return text
}

/**
 * The import of the helpers the edits call, merged into an import of `@/lib/look` already there.
 * Placed after the last import of the file; the formatter and ESLint sort it.
 */
export function withLookImport(sourceText: string, helpers: ReadonlySet<string>): string {
  if (helpers.size === 0) return sourceText
  const source = ts.createSourceFile('file.tsx', sourceText, ts.ScriptTarget.Latest, true)
  const imports = source.statements.filter(ts.isImportDeclaration)
  const existing = imports.find(
    (statement) =>
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === '@/lib/look',
  )
  if (existing) {
    const bindings = existing.importClause?.namedBindings
    const names = new Set(
      bindings && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : [],
    )
    for (const helper of helpers) names.add(helper)
    const text = `import { ${[...names].sort().join(', ')} } from '@/lib/look'`
    return (
      sourceText.slice(0, existing.getStart(source)) + text + sourceText.slice(existing.getEnd())
    )
  }
  const line = `import { ${[...helpers].sort().join(', ')} } from '@/lib/look'`
  const specifier = (statement: ts.ImportDeclaration) =>
    ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : ''
  const insertAt = (at: number, text: string) =>
    `${sourceText.slice(0, at)}${text}${sourceText.slice(at)}`
  // The groups of the repository: packages, then `@/…`, then relative paths, a blank line apart.
  const alias = imports.filter((statement) => specifier(statement).startsWith('@/'))
  const lastAlias = alias.at(-1)
  if (lastAlias) return insertAt(lastAlias.getEnd(), `\n${line}`)
  const firstRelative = imports.find((statement) => specifier(statement).startsWith('.'))
  if (firstRelative) return insertAt(firstRelative.getStart(source), `${line}\n\n`)
  const last = imports.at(-1)
  if (last) return insertAt(last.getEnd(), `\n\n${line}`)
  // After a directive such as 'use client', or at the top.
  const directive = source.statements.find(
    (statement) => ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression),
  )
  return directive ? insertAt(directive.getEnd(), `\n\n${line}`) : `${line}\n\n${sourceText}`
}
