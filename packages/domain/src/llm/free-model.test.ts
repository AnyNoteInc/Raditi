import { describe, expect, it } from 'vitest'

import { refusedForCredits, taskRefusalReasons } from '../billing/errors.ts'
import { chatModels, freeChatModel, isFreeChatModel } from './chat-model.ts'

describe('the free model (docs/plan/111-free-model.md)', () => {
  it('is GLM-4.7-Flash, one of the models of a chat, and the only free one', () => {
    expect(freeChatModel).toBe('glm-4.7-flash')
    expect(chatModels.filter(isFreeChatModel)).toEqual(['glm-4.7-flash'])
  })

  it('takes over only when the credits are missing, not when they are held or bounded', () => {
    expect(taskRefusalReasons.filter(refusedForCredits)).toEqual([
      'gift_spent',
      'gift_below_start',
      'empty',
      'below_start',
      'past_due',
    ])
    expect(refusedForCredits(null)).toBe(false)
  })
})
