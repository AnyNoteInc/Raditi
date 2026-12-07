import type { z } from 'zod'

import type { DomainError } from './errors.ts'

// The token of a press on a trusted card (a button of a repository, «Опубликовать» of VK): web
// signs the claims, the row of the action holds the token itself, and core checks it again before
// it acts. The domain fixes the claims, the material and the form of the token; the HMAC is the
// transport's, by a function it passes.

/** HMAC-SHA256 of the material by the secret of the confirmation, in base64url: the transport's. */
export type ConfirmMac = (material: string) => string

/** At most this long: claims of a few hundred bytes and a MAC. */
const CONFIRM_TOKEN_MAX = 2048

const toBase64Url = (text: string): string => {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const fromBase64Url = (value: string): string | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null
  try {
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    )
  } catch {
    return null
  }
}

/** Constant time for strings of one length; a length differs — false at once. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/**
 * The token of one kind of confirmation, `<claims in base64url>.<mac>`. `sign` hands it out;
 * `read` gives the claims of a token the platform signed and that has not expired — `invalid` for
 * anything else, `expired` once `expiresAt` (Unix seconds) has come, and only for a token whose
 * MAC holds. What the client reads for each is the kind's own text.
 */
export function createConfirmTokenCodec<T extends { expiresAt: number }>(options: {
  schema: z.ZodType<T>
  /** The text the HMAC is computed over: every claim, in a fixed order. */
  material: (claims: T) => string
  invalid: () => DomainError
  expired: () => DomainError
}): {
  sign: (claims: T, mac: ConfirmMac) => string
  read: (token: string, mac: ConfirmMac, now: Date) => T
} {
  const { schema, material, invalid, expired } = options
  return {
    sign(claims, mac) {
      const value = schema.parse(claims)
      return `${toBase64Url(JSON.stringify(value))}.${mac(material(value))}`
    },
    read(token, mac, now) {
      if (typeof token !== 'string' || token.length > CONFIRM_TOKEN_MAX) throw invalid()
      const [body, given, ...rest] = token.split('.')
      if (!body || !given || rest.length) throw invalid()
      const json = fromBase64Url(body)
      if (json === null) throw invalid()
      let parsed: ReturnType<typeof schema.safeParse>
      try {
        parsed = schema.safeParse(JSON.parse(json))
      } catch {
        throw invalid()
      }
      if (!parsed.success) throw invalid()
      if (!sameText(mac(material(parsed.data)), given)) throw invalid()
      if (now.getTime() >= parsed.data.expiresAt * 1000) throw expired()
      return parsed.data
    },
  }
}
