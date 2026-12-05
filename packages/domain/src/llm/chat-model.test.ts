import { describe, expect, it } from 'vitest'

import {
  chatModelContextTokens,
  chatModelNames,
  chatModelOf,
  chatModels,
  retiredChatModels,
  chatModelSchema,
  chatProfileSlug,
  defaultChatModel,
} from './chat-model.ts'

describe('chat models (docs/plan/108-chat-models.md)', () => {
  it('offers four models, the newest flagship GLM-5.4 first and by default (plan 114)', () => {
    expect(chatModels).toEqual(['glm-5.4', 'glm-5.3-flashx', 'glm-5.3-flash', 'glm-4.7-flash'])
    expect(defaultChatModel).toBe('glm-5.4')
    expect(Object.keys(chatModelNames)).toEqual([...chatModels])
  })

  it('reads a stored model, NULL and anything unknown as the default model', () => {
    expect(chatModelOf('glm-5.3-flash')).toBe('glm-5.3-flash')
    expect(chatModelOf(null)).toBe('glm-5.4')
    expect(chatModelOf(undefined)).toBe('glm-5.4')
    expect(chatModelOf('glm-4.5-air')).toBe('glm-5.4')
    // The flagship that left the list is no chat's model (plan 114).
    expect(retiredChatModels).toEqual(['glm-5.3'])
    expect(chatModelOf('glm-5.3')).toBe('glm-5.4')
    expect(chatModelSchema.safeParse('gigachat-2-max').success).toBe(false)
  })

  it('names the profile of a model at a class', () => {
    expect(chatProfileSlug('glm-5.4', 'standard')).toBe('glm-5.4-standard')
    expect(chatProfileSlug('glm-5.3-flashx', 'heavy')).toBe('glm-5.3-flashx-heavy')
  })

  it('holds 1M tokens on GLM-5.4 and 200K on the others', () => {
    expect(chatModelContextTokens('glm-5.4')).toBe(1_000_000)
    expect(chatModelContextTokens('glm-4.6v')).toBe(200_000)
    expect(chatModels.filter((model) => chatModelContextTokens(model) === 200_000)).toEqual([
      'glm-5.3-flashx',
      'glm-5.3-flash',
      'glm-4.7-flash',
    ])
  })
})
