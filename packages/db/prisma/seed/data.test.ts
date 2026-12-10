import { describe, expect, it } from 'vitest'

import { agentDriverIds, chatModels, llmBackendIds } from '@repo/domain'
import { PlanKind } from '../../src/generated/prisma/enums.ts'
import {
  agentDriverSeeds,
  llmModelSeeds,
  llmProviderSeeds,
  planSeeds,
  platformDriverSeeds,
  pricingRuleSeeds,
} from './data.ts'

// Exact string formats per column precision (spec §16).
const money12x2 = /^\d{1,10}\.\d{2}$/
const markup8x4 = /^\d{1,4}\.\d{4}$/

describe('seed data invariants', () => {
  it('plans have unique slugs, valid kinds, and Decimal(12,2) price strings', () => {
    expect(new Set(planSeeds.map((p) => p.slug)).size).toBe(planSeeds.length)
    for (const plan of planSeeds) {
      expect(Object.values(PlanKind)).toContain(plan.kind)
      expect(plan.price).toMatch(money12x2)
      expect(typeof plan.price).toBe('string')
    }
  })

  it('pricing rules satisfy migration CHECKs and reference a payg plan', () => {
    const payg = planSeeds.filter((p) => p.kind === 'payg').map((p) => p.slug)
    const kopecks = (s: string) => BigInt(s.replace('.', ''))
    for (const rule of pricingRuleSeeds) {
      expect(payg).toContain(rule.planSlug)
      expect(rule.markup).toMatch(markup8x4)
      for (const amount of [rule.feePerAction, rule.minCharge, rule.holdAmount]) {
        expect(amount).toMatch(money12x2)
      }
      expect(kopecks(rule.holdAmount) >= kopecks(rule.minCharge)).toBe(true)
    }
  })

  it('agent drivers match the domain driver list', () => {
    expect(agentDriverSeeds.map(({ id }) => id)).toEqual(agentDriverIds)
  })

  it('subscription providers and model profiles stay disabled with safe output reserves', () => {
    const turnProfiles = llmModelSeeds.filter((model) => !model.quick)
    expect(llmProviderSeeds.map(({ slug }) => slug)).toEqual(llmBackendIds)
    for (const provider of llmProviderSeeds) {
      expect(provider.kind).toBe('subscription')
      expect(provider.enabled).toBe(false)
    }

    expect([...new Set(llmModelSeeds.map((model) => model.providerSlug))]).toEqual(llmBackendIds)
    const naturalKeys = llmModelSeeds.map((model) => `${model.providerSlug}/${model.slug}`)
    expect(new Set(naturalKeys).size).toBe(llmModelSeeds.length)

    // Both Z.ai offers keep identical profile names so billing readers resolve them consistently.
    const profilesOf = (slug: string) =>
      turnProfiles
        .filter((model) => model.providerSlug === slug)
        .map(({ providerSlug: _provider, ...profile }) => profile)
    expect(profilesOf('zai-api')).toEqual(profilesOf('zai-coding'))

    // Must never be below zaiMaxOutputTokens (32_000) so one call cannot outgrow its gateway hold.
    const policyMaxOutputTokens = 32_000
    expect(turnProfiles).toHaveLength(2 * (chatModels.length * 3 + 1))
    for (const model of turnProfiles) {
      expect(model.enabled).toBe(false)
      expect(model.reserveOutputTokens).toBeGreaterThanOrEqual(policyMaxOutputTokens)
    }

    const quick = llmModelSeeds.filter((model) => model.quick)
    expect(quick).toHaveLength(1)
    expect(quick[0]).toMatchObject({ providerSlug: 'zai-api', quick: true, enabled: false })
    expect(platformDriverSeeds).toEqual([{ id: 'quick', enabled: false }])
  })
})
