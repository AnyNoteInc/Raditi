import type { z } from 'zod'

/**
 * What is wrong with the arguments of a call, in words built from the platform's schema alone
 * (docs/plan/101-harness-reliability.md, С3, ОН15): a path of the schema's own keys and numeric
 * indexes, what the field takes, its bounds and values as the schema names them. Nothing the caller
 * wrote is echoed — not a value, not the name of a key the schema does not know (a key of a record,
 * an unknown key of an object): the walk stops at the last node of the schema itself.
 */

const maxIssues = 3
const maxMessageChars = 900
/** A message the schema's own rule gives (a `refine`, a regex with its words): static platform text. */
const ownWords = /^[\p{L}\p{N} "'/<>.,:;()–—-]{1,160}$/u

type Def = {
  type: string
  innerType?: z.ZodType
  in?: z.ZodType
  out?: z.ZodType
  shape?: Record<string, z.ZodType>
  element?: z.ZodType
  options?: z.ZodType[]
  discriminator?: string
  valueType?: z.ZodType
  entries?: Record<string, unknown>
  values?: unknown[]
  format?: string
}
const defOf = (schema: z.ZodType) => (schema as unknown as { _zod: { def: Def } })._zod.def

interface Node {
  schema: z.ZodType
  optional: boolean
  nullable: boolean
}

/** The schema under its wrappers: optional, nullable, default, a preprocess (`absentIfNull`). */
function unwrap(schema: z.ZodType): Node {
  let current = schema
  let optional = false
  let nullable = false
  for (let depth = 0; depth < 16; depth += 1) {
    const def = defOf(current)
    if (def.type === 'optional' || def.type === 'default' || def.type === 'prefault') {
      optional = true
      current = def.innerType!
    } else if (def.type === 'nullable') {
      nullable = true
      current = def.innerType!
    } else if (def.type === 'readonly' || def.type === 'catch' || def.type === 'nonoptional') {
      current = def.innerType!
    } else if (def.type === 'pipe') {
      // A preprocess is a transform piped into the schema; any other pipe is read by its input.
      current = defOf(def.in!).type === 'transform' ? def.out! : def.in!
    } else break
  }
  return { schema: current, optional, nullable }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The option of a discriminated union the value names, if it names one. */
function optionOf(def: Def, value: unknown): z.ZodType | undefined {
  if (!def.discriminator || !isObject(value)) return undefined
  const tag = value[def.discriminator]
  return def.options!.find((option) => {
    const field = unwrap(option).schema
    const literal = defOf(field).shape?.[def.discriminator!]
    return literal !== undefined && literalValues(unwrap(literal).schema).includes(tag)
  })
}

function literalValues(schema: z.ZodType): unknown[] {
  const def = defOf(schema)
  if (def.type === 'literal') return def.values ?? []
  if (def.type === 'enum') return Object.values(def.entries ?? {})
  return []
}

interface Walk {
  /** `ops[3].content`; empty — the arguments themselves. */
  path: string
  node: Node
  /** The value at the path, only to tell a missing key from a wrong one. */
  value: unknown
  /** The path went on past this node into what the schema does not name. */
  cut: boolean
  /** The path ends at the tag of a discriminated union that no option has. */
  tag?: boolean
}

/** Follow the issue's path through the schema; the path is rendered only by the schema's keys. */
function walk(root: z.ZodType, args: unknown, path: readonly PropertyKey[]): Walk {
  let node = unwrap(root)
  let value = args
  let rendered = ''
  for (const segment of path) {
    const def = defOf(node.schema)
    let next: z.ZodType | undefined
    if (def.type === 'object' && typeof segment === 'string' && Object.hasOwn(def.shape!, segment))
      next = def.shape![segment]
    else if (def.type === 'array' && typeof segment === 'number') next = def.element
    else if (def.type === 'union' && def.discriminator) {
      const option = optionOf(def, value)
      const shape = option ? defOf(unwrap(option).schema).shape : undefined
      if (typeof segment === 'string' && shape && Object.hasOwn(shape, segment))
        next = shape[segment]
      else if (segment === def.discriminator)
        // A tag no option has: the path names the discriminator, the words its values.
        return {
          path: `${rendered}.${segment}`.replace(/^\./, ''),
          node,
          value,
          cut: false,
          tag: true,
        }
    } else if (def.type === 'union') {
      // A plain union (`frames`: a list or "all"): the one option the segment goes into.
      const into = def.options!.map((option) => defOf(unwrap(option).schema))
      const list = into.filter((option) => option.type === 'array')
      const objects = into.filter(
        (option) =>
          option.type === 'object' &&
          typeof segment === 'string' &&
          Object.hasOwn(option.shape!, segment),
      )
      if (typeof segment === 'number' && list.length === 1) next = list[0]!.element
      else if (objects.length === 1) next = objects[0]!.shape![segment as string]
    }
    if (!next) return { path: rendered.replace(/^\./, ''), node, value, cut: true }
    rendered += typeof segment === 'number' ? `[${segment}]` : `.${String(segment)}`
    value = isObject(value) || Array.isArray(value) ? (value as never)[segment] : undefined
    node = unwrap(next)
  }
  // An operation of a batch is read as the option its tag names.
  const def = defOf(node.schema)
  const option = def.type === 'union' ? optionOf(def, value) : undefined
  if (option) node = { ...unwrap(option), optional: node.optional, nullable: node.nullable }
  return { path: rendered.replace(/^\./, ''), node, value, cut: false }
}

/** What a field of this schema takes, in the schema's own words. */
function expected(schema: z.ZodType, depth = 0): string {
  const def = defOf(schema)
  switch (def.type) {
    case 'string':
      return defOf(schema).format === 'uuid' ? 'a UUID' : 'a string'
    case 'number':
      return (schema as unknown as { isInt?: boolean }).isInt ? 'an integer' : 'a number'
    case 'boolean':
      return 'true or false'
    case 'literal':
    case 'enum':
      return oneOf(literalValues(schema))
    case 'array':
      return 'a list'
    case 'record':
      return 'an object'
    case 'object':
      return `an object with the keys ${Object.keys(def.shape!).join(', ')}`
    case 'union':
      if (def.discriminator) return `an object whose ${def.discriminator} is ${tagsOf(def)}`
      return depth > 2
        ? 'another value'
        : def.options!.map((option) => expected(unwrap(option).schema, depth + 1)).join(', or ')
    default:
      return 'another value'
  }
}

/** The values of the tag of a discriminated union, as its options name them. */
function tagsOf(def: Def): string {
  return def
    .options!.flatMap((option) => {
      const tag = defOf(unwrap(option).schema).shape?.[def.discriminator!]
      return tag ? literalValues(unwrap(tag).schema) : []
    })
    .map((value) => JSON.stringify(value))
    .join(', ')
}

const oneOf = (values: readonly unknown[]) =>
  values.length === 1
    ? `exactly ${JSON.stringify(values[0])}`
    : `one of ${values.map((value) => JSON.stringify(value)).join(', ')}`

const bound = (side: 'at least' | 'at most', count: unknown, origin: unknown) => {
  const noun = origin === 'string' ? 'character' : origin === 'array' ? 'item' : ''
  if (!noun) return `${side} ${String(count)}`
  return `${side} ${String(count)} ${noun}${Number(count) === 1 ? '' : 's'}`
}

/** One issue in words: its path and what the field takes. */
function issueWords(root: z.ZodType, args: unknown, issue: z.core.$ZodIssue): string {
  const at = walk(root, args, issue.path)
  const where = at.path || 'arguments'
  const { node } = at
  const def = defOf(node.schema)
  if (at.cut) {
    // Past a record: the key and its value are the caller's own, only the rule of the record shows.
    if (def.type === 'record') {
      if (issue.code === 'invalid_key') {
        const pattern = (issue.issues[0] as { pattern?: unknown } | undefined)?.pattern
        return `${where}: a key of the form ${typeof pattern === 'string' ? pattern : 'the schema names'}`
      }
      return `${where}: each value is ${expected(unwrap(def.valueType!).schema)}`
    }
    return `${where}: does not fit the schema`
  }
  const leaveOut = node.optional ? ', or leave the key out' : ''
  const orNull = node.nullable ? ', or null' : ''
  switch (issue.code) {
    case 'unrecognized_keys':
      return def.type === 'object'
        ? `${where}: an unknown key — leave it out; the keys are ${Object.keys(def.shape!).join(', ')}`
        : `${where}: an unknown key — leave it out`
    case 'invalid_type':
      if (at.value === undefined && !node.optional)
        return `${where}: required — ${expected(node.schema)}${orNull}`
      return `${where}: ${expected(node.schema)}${orNull}${leaveOut}`
    case 'invalid_value':
      return `${where}: ${oneOf(issue.values)}${leaveOut}`
    case 'invalid_union':
      // A tag no option has: the values of the tag.
      if (def.type === 'union' && def.discriminator && at.tag)
        return `${where}: one of ${tagsOf(def)}`
      return `${where}: ${expected(node.schema)}${orNull}${leaveOut}`
    case 'too_small':
      return issue.origin === 'string' && Number(issue.minimum) === 1
        ? `${where}: a non-empty string${leaveOut}`
        : `${where}: ${bound('at least', issue.minimum, issue.origin)}`
    case 'too_big':
      return `${where}: ${bound('at most', issue.maximum, issue.origin)}`
    case 'invalid_format':
      if (issue.format === 'uuid') return `${where}: a UUID${leaveOut}`
      if (
        issue.format === 'regex' &&
        !issue.message.startsWith('Invalid') &&
        ownWords.test(issue.message)
      )
        return `${where}: ${issue.message}${leaveOut}`
      return issue.format === 'regex' && issue.pattern
        ? `${where}: a string of the form ${issue.pattern}${leaveOut}`
        : `${where}: a ${issue.format}${leaveOut}`
    case 'custom':
      return ownWords.test(issue.message)
        ? `${where}: ${issue.message}`
        : `${where}: does not pass the rule of the field`
    default:
      return `${where}: does not fit the schema`
  }
}

/**
 * The refusal of a call whose arguments do not fit its tool's schema (`ARTIFACT_OP_INVALID`): up to
 * three fields, each by its path and what it takes. Nothing changed; the caller fixes and calls again.
 */
export function argumentsRefusal(
  tool: string,
  schema: z.ZodType,
  args: unknown,
  issues: readonly z.core.$ZodIssue[],
): string {
  const words = [...new Set(issues.map((issue) => issueWords(schema, args, issue)))]
  const shown = words.slice(0, maxIssues)
  const more = words.length > shown.length ? `; and ${words.length - shown.length} more` : ''
  const message = `The arguments of ${tool} do not fit its schema, nothing was done: ${shown.join('; ')}${more}. Fix these fields and call again.`
  return message.length > maxMessageChars ? `${message.slice(0, maxMessageChars - 1)}…` : message
}
