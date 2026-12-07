import { z } from 'zod'

import { createConfirmTokenCodec, type ConfirmMac } from '../confirm-token.ts'
import { DomainError } from '../errors.ts'
import { vkActionKinds } from './feed.ts'

// The press of «Опубликовать» on a card of VK (docs/plan/99-vk-community.md, §3.3, rule 4): web,
// after it checks the session, signs the claims by VK_CONFIRM_SECRET and writes a row of
// `vk_actions` that holds the token itself; core checks it again before it calls VK — one user of
// PostgreSQL for every service, so a row inserted without a press must not run. The text the client
// publishes — maybe edited on the card — is named by its hash: core publishes only that text.

export const VK_CONFIRM_TTL_SECONDS = 10 * 60

export const vkConfirmClaimsSchema = z.strictObject({
  kind: z.enum(vkActionKinds),
  userId: z.uuid(),
  workspaceId: z.uuid(),
  communityId: z.uuid(),
  reservationId: z.uuid(),
  taskId: z.uuid(),
  textSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** A delayed post: when VK publishes it; null — at once, and for a reply. */
  publishAt: z.iso.datetime().nullable(),
  nonce: z.string().regex(/^[0-9a-f]{32}$/),
  /** Unix seconds. */
  expiresAt: z.number().int().positive(),
})
export type VkConfirmClaims = z.infer<typeof vkConfirmClaimsSchema>

export function vkConfirmMaterial(claims: VkConfirmClaims): string {
  const value = vkConfirmClaimsSchema.parse(claims)
  return [
    'raditi-vk-confirm:v1',
    value.kind,
    value.userId,
    value.workspaceId,
    value.communityId,
    value.reservationId,
    value.taskId,
    value.textSha256,
    value.publishAt ?? '-',
    value.nonce,
    value.expiresAt,
  ].join('\n')
}

/** HMAC-SHA256 of the material by VK_CONFIRM_SECRET, base64url: the transport's, passed in. */
export type VkConfirmMac = ConfirmMac

export const vkConfirmInvalid = (): DomainError =>
  new DomainError('VK_CONFIRM_INVALID', 'The confirmation of the publication is not valid', 409)
export const vkConfirmExpired = (): DomainError =>
  new DomainError('VK_CONFIRM_EXPIRED', 'The confirmation of the publication has expired', 409)

/** `read…` — the claims of a token whose HMAC holds and whose time has not passed; a refusal otherwise. */
export const { sign: signVkConfirmToken, read: readVkConfirmToken } = createConfirmTokenCodec({
  schema: vkConfirmClaimsSchema,
  material: vkConfirmMaterial,
  invalid: vkConfirmInvalid,
  expired: vkConfirmExpired,
})
