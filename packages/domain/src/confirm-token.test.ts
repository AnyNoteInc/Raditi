import { describe, expect, it } from 'vitest'

import { readRepoConfirmToken } from './repo/confirm-token.ts'
import { readVkConfirmToken, signVkConfirmToken, type VkConfirmClaims } from './vk/confirm-token.ts'

// A stand-in of the HMAC the transport passes (the domain does no crypto).
const mac = (secret: string) => (material: string) => {
  let hash = 0x811c9dc5
  for (const char of `${secret}\n${material}`) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

const now = new Date('2026-12-07T10:00:00Z')
const claims: VkConfirmClaims = {
  kind: 'post',
  userId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  workspaceId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c',
  communityId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2d',
  reservationId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2e',
  taskId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2f',
  textSha256: 'a'.repeat(64),
  publishAt: null,
  nonce: '0'.repeat(32),
  expiresAt: Math.floor(now.getTime() / 1000) + 600,
}
const secret = mac('s'.repeat(40))
const refusal = (code: string) => expect.objectContaining({ code })

describe('the token of a confirmation, by the codec every kind shares', () => {
  it('reads back what it signed, and only by the same secret', () => {
    const token = signVkConfirmToken(claims, secret)
    expect(readVkConfirmToken(token, secret, now)).toEqual(claims)
    expect(() => readVkConfirmToken(token, mac('t'.repeat(40)), now)).toThrow(
      refusal('VK_CONFIRM_INVALID'),
    )
  })

  it('refuses a changed claim, a broken form and a token longer than its limit', () => {
    const token = signVkConfirmToken(claims, secret)
    const [body, sig] = token.split('.')
    const other = signVkConfirmToken({ ...claims, textSha256: 'b'.repeat(64) }, secret)
    const bad = [`${other.split('.')[0]}.${sig}`, body!, `${token}.x`, `${body}=.${sig}`, '', '.']
    for (const value of [...bad, 'x'.repeat(2049)])
      expect(() => readVkConfirmToken(value, secret, now)).toThrow(refusal('VK_CONFIRM_INVALID'))
  })

  it('expires at its second, and says so only of a token whose MAC holds', () => {
    const token = signVkConfirmToken(claims, secret)
    const end = claims.expiresAt * 1000
    expect(readVkConfirmToken(token, secret, new Date(end - 1))).toEqual(claims)
    expect(() => readVkConfirmToken(token, secret, new Date(end))).toThrow(
      refusal('VK_CONFIRM_EXPIRED'),
    )
    expect(() => readVkConfirmToken(token, mac('t'.repeat(40)), new Date(end))).toThrow(
      refusal('VK_CONFIRM_INVALID'),
    )
  })

  it('is not read as a token of another kind', () => {
    const token = signVkConfirmToken(claims, secret)
    expect(() => readRepoConfirmToken(token, secret, now)).toThrow(refusal('REPO_CONFIRM_INVALID'))
  })
})
