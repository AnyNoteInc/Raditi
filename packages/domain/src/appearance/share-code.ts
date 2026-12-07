import { appearanceLimits } from './limits.ts'
import { canonicalJson } from '../canonical-json.ts'
import { appearanceSpecSchema, type AppearanceSpec } from './schema.ts'

// The code of a look to share (docs/plan/109-appearance.md, §E.2, Оф29): `RDT1.` and the base64url
// of the canonical JSON of the spec. A picture is the client's own: its id never leaves in a code,
// and an image background becomes solid. A code read back goes through the schema like any input.

export const APPEARANCE_CODE_PREFIX = 'RDT1.'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const INDEX = new Map([...ALPHABET].map((char, index) => [char, index]))

function base64url(bytes: Uint8Array): string {
  let out = ''
  for (let at = 0; at < bytes.length; at += 3) {
    const a = bytes[at] ?? 0
    const b = bytes[at + 1]
    const c = bytes[at + 2]
    const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += ALPHABET[(triple >> 18) & 63]
    out += ALPHABET[(triple >> 12) & 63]
    if (b !== undefined) out += ALPHABET[(triple >> 6) & 63]
    if (c !== undefined) out += ALPHABET[triple & 63]
  }
  return out
}

function fromBase64url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null
  const bytes: number[] = []
  for (let at = 0; at < text.length; at += 4) {
    const chunk = text.slice(at, at + 4)
    const values = [...chunk].map((char) => INDEX.get(char))
    if (values.some((value) => value === undefined)) return null
    const [a = 0, b = 0, c = 0, d = 0] = values as number[]
    const triple = (a << 18) | (b << 12) | (c << 6) | d
    bytes.push((triple >> 16) & 255)
    if (chunk.length > 2) bytes.push((triple >> 8) & 255)
    if (chunk.length > 3) bytes.push(triple & 255)
  }
  return new Uint8Array(bytes)
}

/** The spec a code carries: an image background — whose picture is the client's own — is solid. */
function shareable(spec: AppearanceSpec): AppearanceSpec {
  return spec.background?.kind === 'image' ? { ...spec, background: { kind: 'solid' } } : spec
}

/** null — the code would be longer than 4096 characters. */
export function encodeAppearanceCode(spec: AppearanceSpec): string | null {
  const json = canonicalJson(shareable(spec))
  const code = `${APPEARANCE_CODE_PREFIX}${base64url(new TextEncoder().encode(json))}`
  return code.length <= appearanceLimits.codeChars ? code : null
}

export type AppearanceCodeResult =
  | { ok: true; spec: AppearanceSpec }
  /** `format` — not a code; `version` — a code of a newer version; `length` — too long; `invalid`. */
  | { ok: false; reason: 'format' | 'version' | 'length' | 'invalid' }

/** A code read back (§E.7): never throws; the spec passes the schema, its picture is dropped. */
export function decodeAppearanceCode(code: string): AppearanceCodeResult {
  const text = code.trim()
  if (text.length > appearanceLimits.codeChars) return { ok: false, reason: 'length' }
  if (!text.startsWith(APPEARANCE_CODE_PREFIX))
    return /^RDT\d+\./.test(text)
      ? { ok: false, reason: 'version' }
      : { ok: false, reason: 'format' }
  const bytes = fromBase64url(text.slice(APPEARANCE_CODE_PREFIX.length))
  if (bytes === null || bytes.length === 0) return { ok: false, reason: 'format' }
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { ok: false, reason: 'format' }
  }
  const parsed = appearanceSpecSchema.safeParse(value)
  if (!parsed.success) return { ok: false, reason: 'invalid' }
  return { ok: true, spec: shareable(parsed.data) }
}
