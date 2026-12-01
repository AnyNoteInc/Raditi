import { z } from 'zod'

/** Stable provider slugs, shared with llm_providers; provider details belong in adapters. */
export const llmBackendIds = ['zai-coding', 'zai-api'] as const
export const llmBackendIdSchema = z.enum(llmBackendIds)
export type LlmBackendId = z.infer<typeof llmBackendIdSchema>

/**
 * How the capacity of a backend's account is known. `windows`: the provider reports usage
 * windows (a plan's periods), and an account without a readable report is unknown capacity.
 * `none`: the provider has no windows (pay per token); an account is limited by its pauses
 * alone, and its stored windows mean nothing.
 */
export const llmCapacitySchema = z.enum(['windows', 'none'])
export type LlmCapacity = z.infer<typeof llmCapacitySchema>

export interface LlmRoute {
  method: 'POST' | 'GET'
  path: `/${string}`
}

export interface LlmStreamEvent {
  event: string
  data: string
}

/**
 * The JSON object of a forwarded event's data, as its inspector read it: the usage meter takes
 * it from there instead of parsing the event again. Null — the data is not a JSON object; left
 * out — the inspector did not read it, and the meter reads it itself. A failure never carries
 * it: nothing of the provider's failed event stays in the inspection (its meter, once per
 * stream, reads that event itself).
 */
export type LlmStreamPayload = Record<string, unknown> | null

export interface LlmStreamFailure {
  kind: 'failure'
  /** What goes to the CLI in place of the provider's event. */
  event: LlmStreamEvent
  signal: CallSignal
}

export type LlmStreamInspection =
  | { kind: 'forward'; event: LlmStreamEvent; terminal?: true; parsed?: LlmStreamPayload }
  | LlmStreamFailure
  | { kind: 'skip' }
  | { kind: 'invalid' }

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const nullableDate = z.date().nullable()

/**
 * Gateway usage from the provider, not the CLI's informational TokenUsage. Input is the
 * total, including both cache buckets; output already includes reasoning. Inconsistent
 * provider usage must become an estimate, never a negative cost (spec §9 «Учёт»).
 */
export const callUsageSchema = z
  .object({
    input: count,
    cacheRead: count,
    cacheWrite: count,
    output: count,
    reasoning: count,
  })
  .strict()
  .superRefine((usage, ctx) => {
    // Subtract instead of adding the cache buckets: their sum could exceed safe integers.
    if (usage.cacheRead > usage.input || usage.cacheWrite > usage.input - usage.cacheRead)
      ctx.addIssue({
        code: 'custom',
        path: ['input'],
        message: 'input must include cache reads and writes',
      })
    if (usage.reasoning > usage.output)
      ctx.addIssue({
        code: 'custom',
        path: ['reasoning'],
        message: 'reasoning must be included in output',
      })
  })
export type CallUsage = z.infer<typeof callUsageSchema>

export const limitWindowSchema = z
  .object({
    name: z.enum(['5h', 'week', 'month']),
    usedPct: z.number().min(0).max(100),
    resetsAt: nullableDate,
    /**
     * The size of the window and what it has used, in plan credits, when the provider names them
     * (`usage`, `currentValue`/`remaining` of Z.ai). Absent in snapshots of before 11.11.2026 and
     * from a provider that names a share only: the pool reads such a window in percents.
     */
    limitCredits: z.number().positive().max(1e9).optional(),
    usedCredits: z.number().nonnegative().max(1e9).optional(),
  })
  .strict()
  .refine((window) => (window.limitCredits === undefined) === (window.usedCredits === undefined), {
    message: 'A window names both of its credits or neither',
  })
export type LimitWindow = z.infer<typeof limitWindowSchema>

export const limitWindowsSchema = z
  .array(limitWindowSchema)
  .max(3)
  .refine((windows) => new Set(windows.map((window) => window.name)).size === windows.length, {
    message: 'limit window names must be unique',
  })

const hourMs = 3_600_000
/**
 * How far ahead of now a window's reset can lie: its length plus slack. A later reset is a
 * corrupted report (milliseconds read as seconds), never a reason to cool an account for years
 * or to outrank later snapshots. Adapters void such a report; the gateway checks again before
 * it writes a pause.
 */
export const limitResetHorizonMs: Readonly<Record<LimitWindow['name'], number>> = Object.freeze({
  '5h': 6 * hourMs,
  week: 8 * 24 * hourMs,
  month: 32 * 24 * hourMs,
})

/** An exhaustion signal names no window: without one the weekly horizon applies. */
export function limitResetPlausible(
  resetsAt: Date,
  now: Date,
  window: LimitWindow['name'] = 'week',
): boolean {
  return resetsAt.getTime() - now.getTime() <= limitResetHorizonMs[window]
}

/** The adapter maps provider errors to allowlisted codes, never raw response text. */
const signalCode = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)
export const callSignalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ok') }).strict(),
  // The code names what the provider answered (its own number, or `<provider>_http_<status>`)
  // for the journal of calls; the gateway decides by the kind alone.
  z
    .object({ kind: z.literal('transient'), retryAfterMs: count, code: signalCode.optional() })
    .strict(),
  z.object({ kind: z.literal('window_exhausted'), until: nullableDate }).strict(),
  // The account has no money left with the provider (a pay-per-token key): it waits for a
  // top-up, which no probe and no relogin can see. Not a risk to the account.
  z.object({ kind: z.literal('balance_exhausted') }).strict(),
  z.object({ kind: z.literal('auth') }).strict(),
  z.object({ kind: z.literal('account_risk'), reason: signalCode }).strict(),
  z.object({ kind: z.literal('region') }).strict(),
  // A block nobody has confirmed: the account is probed. The code is the adapter's own name
  // for what the provider answered, kept for the log of the role.
  z.object({ kind: z.literal('unconfirmed_block'), code: signalCode.optional() }).strict(),
  z.object({ kind: z.literal('policy_flagged'), code: signalCode }).strict(),
  // The plan or the catalogue lacks the model of the turn's profile.
  z.object({ kind: z.literal('profile'), code: signalCode }).strict(),
  // The provider rejected this one request (it does not fit the model's window, a shape it
  // does not accept). Final for the turn; the profile, account, limits and egress are fine.
  z.object({ kind: z.literal('request_rejected'), code: signalCode }).strict(),
])
export type CallSignal = z.infer<typeof callSignalSchema>

export const probeResultSchema = z
  .object({
    status: z.enum(['ok', 'auth', 'region', 'suspended', 'unknown']),
    windows: limitWindowsSchema.nullable(),
    plan: z.string().min(1).nullable(),
  })
  .strict()
export type ProbeResult = z.infer<typeof probeResultSchema>

export const meterResultSchema = z
  .object({
    usage: callUsageSchema.nullable(),
    /** incomplete means no complete provider terminal, including a disconnected SSE tail. */
    outcome: z.enum(['completed', 'failed', 'incomplete']),
    signal: callSignalSchema.nullable(),
    usageIssue: z.enum(['no_usage', 'invalid_usage']).nullable(),
    deltaTextBytes: count,
  })
  .strict()
  .superRefine((result, ctx) => {
    if ((result.usage === null) !== (result.usageIssue !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['usageIssue'],
        message: 'missing usage needs a reason',
      })
    if (result.signal !== null && (result.outcome !== 'failed' || result.signal.kind === 'ok'))
      ctx.addIssue({
        code: 'custom',
        path: ['signal'],
        message: 'only failed streams carry a signal',
      })
  })
export type MeterResult = z.infer<typeof meterResultSchema>

export const normalizedBodySchema = z
  .object({ body: z.instanceof(Uint8Array), estInputTokens: count })
  .strict()
export type NormalizedBody = z.infer<typeof normalizedBodySchema>

export const gatewayRefusalSchema = z.enum([
  'transient',
  'budget',
  'subscription_limit',
  'account',
  'provider_off',
  'egress',
  'policy',
  'policy_flagged',
  'profile',
  'request_rejected',
  // The workspace of the key spent its window of 5 hours or of the week (docs/plan/71): not the
  // pool's limit and not the client's credits — the work goes on after the reset.
  'workspace_limit',
])
export type GatewayRefusal = z.infer<typeof gatewayRefusalSchema>

/**
 * The refusal a provider signal stands for: the one mapping behind the HTTP answer, the event
 * of an already started stream and llm_keys.last_refusal. A new signal kind does not compile
 * until it is given its refusal here.
 */
export function refusalForSignal(signal: CallSignal): GatewayRefusal {
  switch (signal.kind) {
    case 'ok':
    case 'transient':
      return 'transient'
    case 'window_exhausted':
    case 'balance_exhausted':
      return 'subscription_limit'
    case 'auth':
    case 'account_risk':
    case 'unconfirmed_block':
      return 'account'
    case 'region':
      return 'egress'
    case 'policy_flagged':
    case 'profile':
    case 'request_rejected':
      return signal.kind
    default: {
      const unknown: never = signal
      void unknown
      throw new Error('Unknown call signal')
    }
  }
}

/**
 * Adapter-owned Vault payload: the common port does not know the meaning of its fields.
 * credentialSchema validates the full versioned shape in each adapter. Values exist only in
 * Vault and the llm process's memory, never in plans, logs or DTOs.
 */
export type SubscriptionCredential = Readonly<Record<string, unknown>>

/** Provider-neutral facts an import or a relogin reads off the credential it was given. */
export const credentialMetadataSchema = z
  .object({
    externalAccountId: z.string().min(1).nullable(),
    plan: z.string().min(1).nullable(),
    accessExpiresAt: nullableDate,
    accessIssuedAt: nullableDate,
  })
  .strict()
  .refine(
    (value) =>
      value.accessExpiresAt === null ||
      value.accessIssuedAt === null ||
      value.accessExpiresAt.getTime() > value.accessIssuedAt.getTime(),
    { path: ['accessExpiresAt'], message: 'access expiry must be after issuance' },
  )
export type CredentialMetadata = z.infer<typeof credentialMetadataSchema>

/**
 * One fixed provider origin and every request an adapter sends there: generation and the probe.
 * Nothing else leaves: the transport refuses a request outside these lists before any
 * connection, through the egress node and without it alike.
 */
export interface LlmEgressOrigin {
  /** An https origin: scheme, host and optional port only. */
  readonly origin: string
  /** Exact requests under the origin as `METHOD URL`, without query or fragment. */
  readonly requests: readonly string[]
  /** The variable that points the origin at a loopback fake on a stand; refused in production. */
  readonly overrideEnv: string
  /**
   * True: the provider needs no egress node, and a role that has none configured connects to
   * this origin itself. Otherwise the origin is reached through the node's proxy only, and
   * without one not at all. With a proxy configured every origin goes through it.
   */
  readonly direct?: boolean
}

/** Checked by every consumer before use: a declaration must never read wider than written. */
export const llmEgressOriginSchema = z
  .strictObject({
    origin: z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/),
    requests: z
      .array(z.string().regex(/^(?:GET|POST) https:\/\/[^\s?#]+$/))
      .min(1)
      .readonly(),
    overrideEnv: z.string().regex(/^LLM_[A-Z0-9_]+$/),
    direct: z.boolean().optional(),
  })
  .refine(
    (entry) =>
      entry.requests.every((request) =>
        ['GET', 'POST'].some((method) => request.startsWith(`${method} ${entry.origin}/`)),
      ),
    { path: ['requests'], message: 'requests must stay under their origin' },
  )

/** An in-memory upstream request; its headers/body may contain subscription secrets. */
export interface EgressRequest {
  url: string
  method: 'POST' | 'GET'
  headers: Headers
  body?: Uint8Array
}

/** Bounded, buffered control response; generation streams use the gateway's streaming path. */
export interface EgressResponse {
  status: number
  headers: Headers
  body: Uint8Array
}

/**
 * Injected transport for the probe. Implementations use only the configured egress, reject
 * redirects and bound response size. Every request needs a bounded AbortSignal supplied by
 * the adapter/gateway, including body read. The domain declares the contract and performs
 * no I/O.
 */
export interface EgressHttp {
  request(request: EgressRequest, options: { signal: AbortSignal }): Promise<EgressResponse>
}

/**
 * Who calls the gateway with a key: `cli` — the pinned CLI of the sandbox (OpenCode); `platform`
 * — core itself, for a quick edit of an artifact (docs/plan/98-quick-edits.md, БПр1, БПр6). The
 * client follows from the driver of the key, never from the request.
 */
export const llmClientKinds = ['cli', 'platform'] as const
export type LlmClientKind = (typeof llmClientKinds)[number]

/** The drivers whose keys core uses itself; every other driver is a CLI of a sandbox. */
export const platformDriverIds = ['quick'] as const

export const llmClientOf = (driverId: string): LlmClientKind =>
  (platformDriverIds as readonly string[]).includes(driverId) ? 'platform' : 'cli'

/** Subscription backend port (spec §9; p3-design §11). No provider branches in the core. */
export interface LlmBackend {
  readonly id: LlmBackendId
  /** Whether the pool reads this backend's accounts by their windows (llmCapacitySchema). */
  readonly capacity: LlmCapacity
  readonly routes: readonly LlmRoute[]
  readonly credentialSchema: z.ZodType<SubscriptionCredential>
  /**
   * Lower-case names of the client headers this adapter reads or forwards. The gateway hands
   * `validateClientHeaders` and `upstream` these and its own neutral ones only, and refuses a
   * request that repeats one of them. The rules for their values stay in the adapter.
   */
  readonly clientHeaders: readonly string[]
  /** Lower-case names of the provider response headers that go back to the CLI. */
  readonly responseHeaders: readonly string[]
  /** Every provider request of this adapter; the egress and its configuration derive from it. */
  readonly egress: readonly LlmEgressOrigin[]
  /**
   * The provider's model ids that take images (docs/plan/88-artifacts.md, Ар32): a key's profile
   * of one of them may send pictures, `normalizeBody` refuses them to every other. Absent — none.
   */
  readonly imageModels?: readonly string[]
  /**
   * The identity of the platform's own calls (a quick edit, docs/plan/98-quick-edits.md, БПр1):
   * only a backend whose provider allows embedding has one. Absent — core never calls it itself,
   * and no account of a platform driver is imported on it.
   */
  readonly platformUserAgent?: string
  /** Extract facts without making the caller interpret provider-specific token fields. */
  credentialMetadata(credential: SubscriptionCredential): CredentialMetadata
  /**
   * Client identity is checked by its adapter before any call is reserved. An adapter whose
   * provider forbids calls of the platform's own (a personal plan) refuses `platform` here.
   */
  validateClientHeaders(headers: Headers, client?: LlmClientKind): void
  /**
   * Per-stream policy: provider failure metadata must never reach the sandbox. `end` is asked
   * once when the provider closes the stream cleanly before an event the inspector took for
   * its end: an adapter whose CLI cannot stop on a silently ended stream answers with the
   * failure to send as the last event; null leaves the ending to the gateway.
   */
  streamInspector(): {
    inspect(event: LlmStreamEvent): LlmStreamInspection
    end?(): LlmStreamFailure | null
  }
  /** Null effort leaves provider defaults; a client cannot select its own effort in that case. */
  normalizeBody(
    route: LlmRoute,
    body: Uint8Array,
    ctx: {
      model: string
      reasoningEffort: string | null
      /** The key's profile that sees images is the one of this call (Ар32). */
      images?: boolean
      /** A cap of the output below the provider's own: the reserve of a quick edit (БПр6). */
      maxOutputTokens?: number
    },
  ): NormalizedBody
  upstream(
    route: LlmRoute,
    body: NormalizedBody,
    clientHeaders: Headers,
    credential: SubscriptionCredential,
    client?: LlmClientKind,
  ): { url: string; method: string; headers: Headers }
  /**
   * The meter of one stream. It reads each event the gateway decoded, in order, with what the
   * inspector of the same stream made of it; it is not told of an event after the inspector has
   * found the stream invalid, failed or ended.
   */
  usageMeter(): {
    observe(event: LlmStreamEvent, inspection: LlmStreamInspection): void
    end(): MeterResult
  }
  classify(status: number, headers: Headers, errorJson: unknown | null): CallSignal
  /** CLI-shaped refusal, assembled locally; provider bodies never go back to the sandbox. */
  refusal(
    kind: GatewayRefusal,
    retryAfterMs?: number,
  ): { status: number; headers: Headers; body: Uint8Array }
  /**
   * A content-free check of the account through the egress. Rejects when there is no answer
   * to judge the account by (transport failure, 5xx, an unknown status): the caller changes
   * nothing. `unknown` is an answer that drops the account's known capacity until a later probe.
   * A backend of capacity `none` answers `ok` with no windows for a key the provider accepts.
   */
  probe(credential: SubscriptionCredential, http: EgressHttp): Promise<ProbeResult>
  /** Import-only secret input; the adapter builds its versioned credential before a probe. */
  importCredential?(secret: string): SubscriptionCredential
}
