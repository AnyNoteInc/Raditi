// Reference data for the idempotent seed (prisma/seed.ts). Pure: no I/O, no Prisma runtime.
// Money and prices are decimal strings, never JS numbers (spec §16).
import {
  chatModelContextTokens,
  defaultChatModel,
  chatModelNames,
  chatModels,
  chatProfileSlug,
  platformDriverIds,
  type AgentCapabilities,
  type AgentDriverId,
} from '@repo/domain'

import type { ModelClass, PlanKind } from '../../src/generated/prisma/enums.ts'

/** A decimal number as a string, e.g. "1990.00": money never passes through a JS number. */
export type DecimalString = string

/** Start of a Moscow calendar day: tariffs and our rules switch at local midnight. */
export function moscowMidnight(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00+03:00`)
}

// ─── Plans (docs/business.md §6) ──────────────────────────────────────────────
//
// The terms are those of the pricing of 06.11.2026 (docs/plan/63-new-pricing.md, Ц1–Ц6) with
// the credits of 13.11.2026 (docs/plan/72-pricing-api-margin.md, ЦА1–ЦА4): «Старт» 200 credits,
// «Бизнес» 9 990 ₽ and 1 000, priced for a margin of 10 % on the Z.ai API; no tariff limits the
// credits of a day. A database seeded with the terms of before gets them by migrations that run
// before this seed: billing_credit_amounts (the credits of the credits model),
// billing_daily_credits (the day of 17.10.2026), billing_pricing_2026_11 (06.11.2026),
// usage_windows (the windows of plan 71) and billing_pricing_api_margin (13.11.2026).

/** Everything except name and sortOrder is a plan term: the seed creates it but never changes it. */
export interface PlanSeed {
  slug: string
  name: string
  kind: PlanKind
  /** RUB without VAT (the seller is self-employed), Decimal(12,2). */
  price: DecimalString
  creditsPerMonth: number | null
  /**
   * Tariff credits of a Moscow day, never more than the month; NULL: no daily cap — every plan
   * since 06.11.2026 (Ц6). The limit stays in the code for a plan that sets one.
   */
  creditsPerDay: number | null
  /**
   * Credits the work of a workspace may take in 5 hours and in a week, (plan 71, Л4); NULL on a pack and on pay-per-action, which tier nobody.
   */
  creditsPer5h: number | null
  creditsPerWeek: number | null
  packCredits: number | null
  /** Sites of pages on the tariff (docs/plan/73-pages-sites.md, Дер36); NULL — none of its own. */
  pageSites: number | null
  /** The own name of a site of pages (Дер32): «Бизнес» and above. */
  pageCustomNames: boolean
  sortOrder: number
}

export const planSeeds = [
  {
    slug: 'start',
    name: 'Старт',
    kind: 'quota',
    price: '1990.00',
    creditsPerMonth: 200,
    creditsPerDay: null,
    creditsPer5h: null,
    creditsPerWeek: 73,
    packCredits: null,
    pageSites: 20,
    pageCustomNames: false,
    sortOrder: 10,
  },
  {
    slug: 'business',
    name: 'Бизнес',
    kind: 'quota',
    price: '9990.00',
    creditsPerMonth: 1000,
    creditsPerDay: null,
    creditsPer5h: null,
    creditsPerWeek: 350,
    packCredits: null,
    pageSites: 100,
    pageCustomNames: true,
    sortOrder: 20,
  },
  {
    slug: 'agency',
    name: 'Агентство',
    kind: 'quota',
    price: '19990.00',
    creditsPerMonth: 2000,
    creditsPerDay: null,
    creditsPer5h: null,
    creditsPerWeek: 700,
    packCredits: null,
    pageSites: 200,
    pageCustomNames: true,
    sortOrder: 30,
  },
  // The name says what the pack holds, in credits, and the slug carries no number; Appendix 1 of
  // the public offer names the pack by the same words. A pack stored under an earlier name is
  // renamed by the next seed run: names follow the seed, the terms below do not change.
  {
    slug: 'pack',
    name: 'Пакет из 100 кредитов',
    kind: 'pack',
    price: '1490.00',
    creditsPerMonth: null,
    creditsPerDay: null,
    creditsPer5h: null,
    creditsPerWeek: null,
    packCredits: 100,
    pageSites: null,
    pageCustomNames: false,
    sortOrder: 40,
  },
  // Placeholder limits: the wallet minimum for pay-per-action is still open
  // (docs/business.md §6, «Открытые вопросы»). No subscription fee: the price is 0.
  {
    slug: 'payg',
    name: 'Оплата за действие',
    kind: 'payg',
    price: '0.00',
    creditsPerMonth: null,
    creditsPerDay: null,
    creditsPer5h: null,
    creditsPerWeek: null,
    packCredits: null,
    pageSites: null,
    pageCustomNames: false,
    sortOrder: 50,
  },
] as const satisfies readonly PlanSeed[]

export type PlanSlug = (typeof planSeeds)[number]['slug']

// ─── Pricing rules for pay-per-action (spec §17, docs/business.md §6) ─────────

export interface PricingRuleSeed {
  planSlug: PlanSlug
  modelClass: ModelClass
  effectiveFrom: Date
  /** Decimal(8,4). */
  markup: DecimalString
  /** RUB, Decimal(12,2). */
  feePerAction: DecimalString
  minCharge: DecimalString
  holdAmount: DecimalString
}

/** Launch hypothesis: markup ×2.0, fee 30 ₽, minimum 50 ₽, hold by model class. */
export const PAYG_RULES_EFFECTIVE_FROM = moscowMidnight('2026-09-26')

const paygRule = (modelClass: ModelClass, holdAmount: DecimalString): PricingRuleSeed => ({
  planSlug: 'payg',
  modelClass,
  effectiveFrom: PAYG_RULES_EFFECTIVE_FROM,
  markup: '2.0000',
  feePerAction: '30.00',
  minCharge: '50.00',
  holdAmount,
})

export const pricingRuleSeeds: readonly PricingRuleSeed[] = [
  paygRule('light', '300.00'),
  paygRule('standard', '600.00'),
  paygRule('heavy', '1500.00'),
]

// ─── Agent drivers (spec §8, §9) ──────────────────────────────────────────────

export interface AgentDriverSeed {
  id: AgentDriverId
  /**
   * Unread placeholder, set on create only: drivers run the shared SANDBOX_IMAGE pinned by
   * digest (spec §8). The column waits for the B16 contract migration.
   */
  image: string
  /** Mirrors the adapter in packages/agent-drivers (db may not import an adapter). */
  capabilities: AgentCapabilities
  /** Set on create only: operators switch drivers in the database. */
  enabled: boolean
}

const placeholderImage = (id: AgentDriverId): string => `raditi/agent-${id}`

// The product runs one shell, OpenCode. The seeds create no row of an earlier shell: a database
// seeded before the removal keeps those rows for the history that names them, switched off by
// the migration 20261011090000_switch_to_opencode, and a seed run leaves them as they are.
export const agentDriverSeeds: readonly AgentDriverSeed[] = [
  {
    id: 'opencode',
    image: placeholderImage('opencode'),
    // No forced output schema, no image input.
    capabilities: {
      resume: true,
      jsonEvents: true,
      outputSchema: false,
      mcp: true,
      images: false,
      reasoningEvents: true,
      compaction: true,
    },
    enabled: true,
  },
]

/**
 * Drivers that are not shells: the keys core issues for its own model calls of a quick edit of an
 * artifact (docs/plan/98-quick-edits.md, БПр1, БПр4). An account of such a driver exists only on
 * `zai-api`, and the gateway admits its calls only there. Off until the operator turns it on.
 */
export interface PlatformDriverSeed {
  id: (typeof platformDriverIds)[number]
  image: 'none'
  enabled: false
}

export const platformDriverSeeds: readonly PlatformDriverSeed[] = platformDriverIds.map((id) => ({
  id,
  image: 'none',
  enabled: false,
}))

// ─── Subscription catalogue (spec §9, §17; p3-design §15, B6) ──────────────────

/** Defaults apply only to missing rows; all existing catalogue settings are operator-owned. */
export interface LlmProviderSeed {
  slug: string
  name: string
  kind: 'subscription'
  enabled: false
}

// In the order of the domain's backend ids. `subscription` is the kind of a provider the
// gateway's pool serves, a pay-per-token one included (owner's decision of 16.10.2026, П15).
export const llmProviderSeeds = [
  { slug: 'zai-coding', name: 'Z.ai GLM Coding Plan', kind: 'subscription', enabled: false },
  { slug: 'zai-api', name: 'Z.ai API', kind: 'subscription', enabled: false },
] as const satisfies readonly LlmProviderSeed[]

export interface LlmModelSeed {
  providerSlug: string
  /** A stable profile id: standard and heavy can use the same upstream model. */
  slug: string
  name: string
  providerModelId: string | null
  modelClass: Exclude<ModelClass, 'service'>
  reserveOutputTokens: number
  /** Tokens one request holds (`/context`); the catalogue of the pinned OpenCode CLI. */
  contextTokens: number
  /** The profile that sees images (plan 88, Ар32): never the main model of its class. */
  vision: boolean
  /** The profile of quick edits (plan 98, БПр3): never a turn's. */
  quick?: true
  enabled: false
}

// One GLM model for every class, on the plan and on the pay-per-token API alike: the classes
// differ by the level of reasoning of the turn (low, high, max). The profiles of both providers
// share slugs: a profile is named by its provider and its slug. The reserve is the output
// ceiling of the adapter's request policy, one for both offers. Switched off: the operator
// enables one provider, its profiles and an approved rate.
//
// The fourth profile of each provider is the one that sees images (docs/plan/88-artifacts.md, Ар32,
// slice 88.15в): GLM-5.3-Flash at the level `low` for the helper `look` of the driver, never the main
// model of a turn. Switched off too, and no rate: the owner approves its numbers by `billing:rates`
// (16,306 / 3,261 / 54,352 ₽ for 1M input / cached input / output, П3 — waiting for him).
export const llmModelSeeds: readonly LlmModelSeed[] = (['zai-coding', 'zai-api'] as const).flatMap(
  (providerSlug) => [
    // The models a client picks for a chat (docs/plan/108-chat-models.md), each at the three
    // classes: `glm-5.4-standard`, `glm-5.3-flash-heavy`… The context: 1M for GLM-5.4, 200K for the
    // others. The profiles of GLM-5.3, the flagship before plan 114, are no longer seeded: a database
    // that has them keeps them, and the operator switches them off.
    ...chatModels.flatMap((model) =>
      (['light', 'standard', 'heavy'] as const).map((modelClass): LlmModelSeed => ({
        providerSlug,
        slug: chatProfileSlug(model, modelClass),
        name: `${chatModelNames[model]} · ${modelClass}`,
        providerModelId: model,
        modelClass,
        reserveOutputTokens: 32_000,
        contextTokens: chatModelContextTokens(model),
        vision: false,
        enabled: false,
      })),
    ),
    {
      providerSlug,
      slug: 'glm-5.3-flash-low',
      name: 'GLM-5.3-Flash · зрение',
      providerModelId: 'glm-5.3-flash',
      modelClass: 'light',
      reserveOutputTokens: 32_000,
      contextTokens: 200_000,
      vision: true,
      enabled: false,
    },
    // A quick edit of an artifact (docs/plan/98-quick-edits.md, БПр3): one call of core at the level
    // `low` with a small reserve, only where the terms allow the platform's own calls — the API.
    ...(providerSlug === 'zai-api'
      ? [
          {
            providerSlug,
            // The flagship, as a chat of the default model (plan 114).
            slug: `${defaultChatModel}-quick`,
            name: `${chatModelNames[defaultChatModel]} · быстрая правка`,
            providerModelId: defaultChatModel,
            modelClass: 'light',
            reserveOutputTokens: 2_000,
            contextTokens: chatModelContextTokens(defaultChatModel),
            vision: false,
            quick: true,
            enabled: false,
          } satisfies LlmModelSeed,
        ]
      : []),
  ],
)

// Accounting rates need owner approval and are never seeded (not even placeholder zeros).

// ─── Everything the seed writes ───────────────────────────────────────────────

export interface ReferenceData {
  plans: readonly PlanSeed[]
  pricingRules: readonly PricingRuleSeed[]
  agentDrivers: readonly AgentDriverSeed[]
  platformDrivers: readonly PlatformDriverSeed[]
  llmProviders: readonly LlmProviderSeed[]
  llmModels: readonly LlmModelSeed[]
}

export const referenceData: ReferenceData = {
  plans: planSeeds,
  pricingRules: pricingRuleSeeds,
  agentDrivers: agentDriverSeeds,
  platformDrivers: platformDriverSeeds,
  llmProviders: llmProviderSeeds,
  llmModels: llmModelSeeds,
}
