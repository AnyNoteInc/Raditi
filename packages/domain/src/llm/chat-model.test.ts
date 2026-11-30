import { describe, expect, it } from 'vitest'

import {
  chatModelNames,
  chatModelOf,
  chatModels,
  chatModelSchema,
  chatProfileSlug,
  defaultChatModel,
} from './chat-model.ts'

describe('chat models (docs/plan/108-chat-models.md)', () => {
  it('offers the four models the owner approved, GLM-5.3 first and by default', () => {
    expect(chatModels).toEqual(['glm-5.3', 'glm-5.3-flashx', 'glm-5.3-flash', 'glm-4.7-flash'])
    expect(defaultChatModel).toBe('glm-5.3')
    expect(Object.keys(chatModelNames)).toEqual([...chatModels])
  })

  it('reads a stored model, NULL and anything unknown as the default model', () => {
    expect(chatModelOf('glm-5.3-flash')).toBe('glm-5.3-flash')
    expect(chatModelOf(null)).toBe('glm-5.3')
    expect(chatModelOf(undefined)).toBe('glm-5.3')
    expect(chatModelOf('glm-4.5-air')).toBe('glm-5.3')
    expect(chatModelSchema.safeParse('gigachat-2-max').success).toBe(false)
  })

  it('names the profile of a model at a class, GLM-5.3 keeping its slugs', () => {
    expect(chatProfileSlug('glm-5.3', 'standard')).toBe('glm-5.3-standard')
    expect(chatProfileSlug('glm-5.3-flashx', 'heavy')).toBe('glm-5.3-flashx-heavy')
  })
})
