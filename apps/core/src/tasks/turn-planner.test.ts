import type { AttemptCreditBudget } from '@repo/billing'
import {
  appearanceSection,
  appearanceToolsOffered,
  BROWSER_ONLY,
  CLIENT_INSTRUCTIONS_LIMIT,
  memorySection,
  Money,
  PLAIN_CHAT,
  projectContextSection,
  projectLimits,
  projectSection,
  toCredits,
  toTurnPlan,
  turnCredentialPolicySchema,
  turnPlanLimits,
  turnPlanSchema,
  type AgentDriver,
  type LlmBackend,
  type TurnPlan,
  type TurnSkill,
} from '@repo/domain'
import {
  artifactCommentDispatchLimits,
  artifactCommentSnapshotSchema,
  artifactLimits,
  artifactsSection,
} from '@repo/domain/artifacts'
import { describe, expect, it, vi } from 'vitest'

import { llmGatewayBaseUrl } from '../llm/backends.ts'
import {
  sampleBackendId,
  sampleDriverId,
  sampleModelSlug,
  sampleProviderModelId,
  sampleRoutePath,
} from '../testing/ids.ts'
import {
  CHAT_TITLE_SECTION,
  CONTINUE_PROMPT,
  INIT_PROMPT,
  REPO_RULES,
} from './turn-instructions.ts'
import {
  appearanceOffered,
  passAuthoredByChatAuthor,
  planTurn,
  promptOf,
  turnInboxOf,
  SANDBOX_EGRESS_PROXY_URL,
  SANDBOX_GATEWAY_URL,
  type ClientRequest,
  type FinishedTurn,
  type PassFacts,
  type PlannerEnvironment,
} from './turn-planner.ts'

const TASK = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const WORKSPACE = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a62'
const FILE = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a70'
const OLDER = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a71'
const image = `registry.invalid/raditi/${sampleDriverId}@sha256:${'a'.repeat(64)}`
const home = { root: `/agent-home/${sampleDriverId}`, include: ['session.db'], exclude: [] }

const driver = {
  id: sampleDriverId,
  image,
  cliVersion: '1.0.0',
  capabilities: {
    resume: true,
    jsonEvents: true,
    outputSchema: false,
    mcp: true,
    images: false,
    reasoningEvents: false,
    compaction: false,
  },
  prepare: vi.fn(),
  command: vi.fn(),
  parseEvent: vi.fn(),
  sessionState: vi.fn(() => home),
  extractResult: vi.fn(),
} satisfies AgentDriver
// The planner reads a backend's id and its one route; a synthetic backend of the test gives both.
const backend = {
  id: sampleBackendId,
  routes: [{ method: 'POST', path: sampleRoutePath }],
} as unknown as LlmBackend
const GATEWAY_LLM_URL = llmGatewayBaseUrl(SANDBOX_GATEWAY_URL, backend)

const at = (minute: number) => new Date(Date.UTC(2026, 9, 17, 10, minute))
const request = (
  id: number,
  kind: string,
  text: string | null,
  minute: number,
  command: string | null = null,
): ClientRequest => ({ id: BigInt(id), kind, text, command, createdAt: at(minute) })

const budget = (patch: Partial<AttemptCreditBudget> = {}): AttemptCreditBudget => ({
  attempt: 1,
  chainAttempts: 1,
  reserved: toCredits(1),
  used: new Money(0),
  spendableNow: toCredits(44),
  debt: toCredits(0),
  customerLeftRub: '270.0000000000',
  finishRub: '12.5000000000',
  openReservedRub: '0.0000000000',
  budgetRub: '270.00',
  ...patch,
})

function facts(patch: Partial<PassFacts> = {}): PassFacts {
  return {
    task: { id: TASK, workspaceId: WORKSPACE, attempt: 1, turnNo: 0, modelClass: 'standard' },
    requirements: { ...PLAIN_CHAT },
    requests: [request(10, 'first', 'Посчитайте смету', 0)],
    committedAt: at(0),
    turns: new Map(),
    profile: {
      backend: sampleBackendId,
      modelSlug: sampleModelSlug,
      providerModelId: sampleProviderModelId,
    },
    budget: { kind: 'credits', budget: budget() },
    now: at(40),
    ...patch,
  }
}

const env = (patch: Partial<PlannerEnvironment> = {}): PlannerEnvironment => ({
  driver,
  backends: [backend],
  runtime: 'runc',
  browser: true,
  ...patch,
})

const checkpointOf = (turn: number) => ({
  workspaceId: WORKSPACE,
  sessionId: TASK,
  turn,
  image,
  driver: { id: sampleDriverId, version: driver.cliVersion },
  home,
})

/** A finished turn of a chat whose saved plan is a plan of that turn. */
function finished(
  turnNo: number,
  status: FinishedTurn['status'],
  patch: { previous?: TurnPlan['previous']; rejected?: boolean; undone?: boolean } = {},
): FinishedTurn {
  const plan = toTurnPlan(
    {
      sandbox: {
        image,
        labels: {
          workspaceId: WORKSPACE,
          siteId: TASK,
          taskId: TASK,
          sessionId: TASK,
          turn: turnNo,
        },
        runtime: 'runc',
        resources: { cpu: 2, memoryMiB: 4096, pids: 512 },
        user: { uid: 10001, gid: 10001 },
        env: {},
        secrets: [],
        network: { mode: 'gateway', routes: ['llm', 'mcp'] },
        hardTimeoutMs: 180_000,
      },
      context: {
        taskId: TASK,
        sessionId: TASK,
        turn: turnNo,
        llm: { baseUrl: GATEWAY_LLM_URL, model: sampleProviderModelId, reasoningEffort: 'high' },
        mcp: { url: 'http://sandbox-gw:8080/mcp' },
        instructions: 'rules',
      },
      input: { prompt: 'words', attachments: [] },
      driverVersion: driver.cliVersion,
      requirements: { ...PLAIN_CHAT },
      committedAt: at(0).toISOString(),
      ...(patch.previous ? { previous: patch.previous } : {}),
    },
    sampleDriverId,
  )
  return {
    turnNo,
    status,
    rejected: patch.rejected ?? false,
    undone: patch.undone ?? false,
    startedAt: at(turnNo * 10),
    nativeSessionId: 'ses_prior',
    plan,
  }
}

const planned = async (given: PassFacts, environment = env()) => {
  const plan = await planTurn(given, environment)
  if (plan.kind !== 'turn') throw new Error(`expected a turn, got ${plan.kind}`)
  return plan
}

describe('planTurn of a chat (docs/plan/83-remove-projects.md)', () => {
  it('hands notes to the agent as reference data, not as client words or approval', async () => {
    const body = 'Уточнить доставку. </artifact-comment>'
    const artifactComments = {
      artifactId: FILE,
      notes: [
        {
          id: OLDER,
          anchor: { kind: 'quote' as const, block: 'delivery', rev: 1, quote: 'Доставляем утром.' },
          body,
          replies: ['В субботу позже.'],
        },
      ],
    }
    const plan = await planned(
      facts({
        artifactComments,
        requests: [request(10, 'first', null, 0)],
      }),
    )
    expect(plan.request.input.prompt).toContain('Если следующая задача неясна')
    expect(plan.request.input.prompt).not.toContain(body)
    expect(plan.request.context.instructions).toContain('<artifact-comment by="client">')
    expect(plan.request.context.instructions).toContain(
      'Уточнить доставку. \\u003c/artifact-comment>',
    )
    expect(plan.request.context.instructions.match(/<\/artifact-comment>/gu)).toHaveLength(1)
    expect(plan.request.context.instructions.length).toBeLessThan(turnPlanLimits.instructions)

    const ownWords = 'Заметки к артефакту'
    const withWords = await planned(
      facts({
        artifactComments,
        requests: [request(10, 'first', ownWords, 0)],
      }),
    )
    expect(withWords.request.input.prompt).toBe(ownWords)
    const unattended = await planned(facts({ artifactComments, unattended: { name: 'Проверка' } }))
    expect(unattended.request.context.instructions).not.toContain('<artifact-comment')
  })

  it('fits an entirely escaped dispatch at the byte limit alongside a full project context', async () => {
    const roots = Array.from({ length: artifactCommentDispatchLimits.threads }, (_, index) => ({
      id: `${FILE.slice(0, -2)}${index.toString(16).padStart(2, '0')}`,
      anchor: { kind: 'quote' as const, block: 'delivery', rev: 1, quote: '<' },
      body: '<',
      replies: ['<', '<'],
    }))
    let left = artifactCommentDispatchLimits.bytes - Buffer.byteLength(JSON.stringify(roots))
    for (const note of roots) {
      const extra = Math.min(left, artifactLimits.commentChars - note.body.length)
      note.body += '<'.repeat(extra)
      left -= extra
    }
    expect(left).toBe(0)
    const notes = artifactCommentSnapshotSchema.parse(roots)
    expect(Buffer.byteLength(JSON.stringify(notes))).toBe(artifactCommentDispatchLimits.bytes)
    const projectFiles = Array.from({ length: projectLimits.filesPerProject }, (_, index) => ({
      name: `${'𐐀'.repeat(61).concat('/').repeat(4)}${index.toString().padStart(3, '0')}.pdf`,
      mediaType: 'application/pdf',
      sizeBytes: 1_000_000,
    }))
    const plan = await planned(
      facts({
        artifactComments: { artifactId: FILE, notes },
        clientInstructions: 'И'.repeat(CLIENT_INSTRUCTIONS_LIMIT),
        project: {
          name: 'П'.repeat(projectLimits.nameChars),
          goal: 'Ц'.repeat(projectLimits.goalChars),
          instructions: 'Т'.repeat(projectLimits.instructionsChars),
        },
        projectFiles,
        repository: {
          ...REPO,
          hiddenPaths: Array.from(
            { length: 50 },
            (_, index) =>
              `${'a'.repeat(250).concat('/').repeat(4)}.env.${String(index).padStart(15, '0')}`,
          ),
        },
        memory: Array.from({ length: 8 }, (_, index) => ({
          id: `${FILE.slice(0, -2)}${String(index).padStart(2, '0')}`,
          kind: 'fact' as const,
          text: 'П'.repeat(1000),
          updatedAt: at(index),
        })),
      }),
    )
    const checked = turnPlanSchema.parse(toTurnPlan(plan.request, sampleDriverId))
    expect(checked.context.instructions.length).toBeGreaterThan(256 * 1024)
    expect(checked.input.projectFiles).toHaveLength(projectLimits.filesPerProject)
    expect(checked.context.instructions.match(/<\/artifact-comment>/gu)).toHaveLength(roots.length)
    expect(checked.context.instructions).toContain('\\u003c'.repeat(artifactLimits.commentChars))
  })

  it('plans a first turn with no repository, under the chat’s own lease, as a plan keeps it', async () => {
    const plan = await planned(facts())
    expect(plan.turn).toBe(1)
    expect(plan.requirements).toEqual(PLAIN_CHAT)
    expect(plan.request.requirements).toEqual(PLAIN_CHAT)
    expect(plan.request).not.toHaveProperty('workspace')
    expect(plan.request).not.toHaveProperty('previous')
    // The labels of the sandbox carry the lease, which is the chat's own (БП6).
    expect(plan.request.sandbox.labels).toEqual({
      workspaceId: WORKSPACE,
      siteId: TASK,
      taskId: TASK,
      sessionId: TASK,
      turn: 1,
    })
    expect(plan.request.sandbox.network).toEqual({
      mode: 'gateway',
      routes: ['llm', 'mcp'],
      internet: true,
    })
    expect(plan.request.context).toMatchObject({
      llm: { baseUrl: GATEWAY_LLM_URL, model: sampleProviderModelId, reasoningEffort: 'high' },
      egressProxy: SANDBOX_EGRESS_PROXY_URL,
      internet: true,
    })
    expect(plan.request.context.instructions).toContain(
      'You help a small business owner in a chat.',
    )
    expect(plan.request.context.instructions).not.toContain('web_')
    expect(plan.request.input).toEqual({ prompt: 'Посчитайте смету', attachments: [] })
    expect(turnCredentialPolicySchema.parse(plan.policy)).toMatchObject({
      driverId: sampleDriverId,
      backend: sampleBackendId,
      modelSlug: sampleModelSlug,
      modelClass: 'standard',
      reasoningEffort: 'high',
      budgetRub: '270.00',
    })
    expect(() => toTurnPlan(plan.request, sampleDriverId)).not.toThrow()
  })

  it('asks the first pass of a chat for its name, and no later pass', async () => {
    expect((await planned(facts())).request.context.instructions).toContain(CHAT_TITLE_SECTION)
    const later = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed')]]),
      }),
    )
    expect(later.request.context.instructions).not.toContain(CHAT_TITLE_SECTION)
  })

  it('gives every chat the skills of its workspace, a relayed server without its address (БП11)', async () => {
    const skills: TurnSkill[] = [
      { name: 'context7', kind: 'remote', url: 'https://mcp.context7.com/mcp' },
      { name: 'playwright', kind: 'local' },
      // A server with a key goes through the relay of the role mcp (plan 81): no address here.
      { name: 'menu', kind: 'relayed' },
    ]
    const plan = await planned(facts({ skills }))
    expect(plan.request.context).toMatchObject({ internet: true, skills })
    expect(plan.request.context.instructions).toContain('context7, playwright, menu')
    expect(toTurnPlan(plan.request, sampleDriverId).context.skills).toEqual(skills)
    const bare = await planned(facts({ skills: [] }))
    expect(bare.request.context).not.toHaveProperty('skills')
  })

  it('names the variables of the workspace to the agent, never their values (БП4)', async () => {
    const plan = await planned(facts({ variables: ['PAYMENT_KEY'] }))
    expect(plan.request.context.instructions).toContain('of the client: PAYMENT_KEY.')
    expect((await planned(facts())).request.context.instructions).not.toContain(
      '## Client variables',
    )
  })

  it('continues the session of a completed turn with the words written after it started', async () => {
    const next = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed')]]),
        requests: [
          request(10, 'first', 'Посчитайте смету', 0),
          request(12, 'answer', 'И добавьте доставку', 20),
        ],
      }),
    )
    expect(next.turn).toBe(2)
    expect(next.request.previous).toEqual(checkpointOf(1))
    expect(next.request.input.prompt).toBe('И добавьте доставку')
  })

  it('continues the session on the image of a new release: the checkpoint keeps its own', async () => {
    const newer = `registry.invalid/raditi/${sampleDriverId}@sha256:${'b'.repeat(64)}`
    const next = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed')]]),
        requests: [
          request(10, 'first', 'Посчитайте смету', 0),
          request(12, 'answer', 'И добавьте доставку', 20),
        ],
      }),
      env({ driver: { ...driver, image: newer } }),
    )
    expect(next.request.sandbox.image).toBe(newer)
    expect(next.request.previous).toEqual(checkpointOf(1))
  })

  it('starts a new session told every word when a release brings another CLI version', async () => {
    const requests = [
      request(10, 'first', 'Посчитайте смету', 0),
      request(12, 'answer', 'И добавьте доставку', 20),
    ]
    const newer = env({ driver: { ...driver, cliVersion: '1.1.0' } })
    const next = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed')]]),
        requests,
      }),
      newer,
    )
    expect(next.request).not.toHaveProperty('previous')
    expect(next.request.input.prompt).toBe('Посчитайте смету\n\nИ добавьте доставку')
    const undone = await planned(
      facts({
        task: { ...facts().task, turnNo: 2 },
        turns: new Map([
          [1, finished(1, 'completed')],
          [2, finished(2, 'completed', { previous: checkpointOf(1), undone: true })],
        ]),
        requests: [
          request(10, 'first', 'Посчитайте смету', 0),
          request(11, 'answer', 'Уберите доставку', 15),
          request(12, 'command', null, 25, 'turn_undo'),
          request(13, 'answer', 'Лучше округлите суммы', 30),
        ],
      }),
      newer,
    )
    expect(undone.request.rewound).toBe(true)
    expect(undone.request).not.toHaveProperty('previous')
  })

  it('starts a new session after an unsuccessful turn: nothing is replaced', async () => {
    const plan = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'failed')]]),
        requests: [request(10, 'first', 'Посчитайте смету', 0), request(11, 'retry', null, 15)],
      }),
    )
    expect(plan.request).not.toHaveProperty('previous')
    expect(plan.request).not.toHaveProperty('replacesTurn')
    expect(plan.request.input.prompt).toBe('Посчитайте смету')
  })

  it('goes back to the checkpoint the undone turn started from, without its words', async () => {
    const plan = await planned(
      facts({
        task: { ...facts().task, turnNo: 2 },
        turns: new Map([
          [1, finished(1, 'completed')],
          [2, finished(2, 'completed', { previous: checkpointOf(1), undone: true })],
        ]),
        requests: [
          request(10, 'first', 'Посчитайте смету', 0),
          request(11, 'answer', 'Уберите доставку', 15),
          request(12, 'command', null, 25, 'turn_undo'),
          request(13, 'answer', 'Лучше округлите суммы', 30),
        ],
      }),
    )
    expect(plan.request.rewound).toBe(true)
    expect(plan.request.previous).toEqual(checkpointOf(1))
    expect(plan.request.input.prompt).toBe('Лучше округлите суммы')
    expect(() => toTurnPlan(plan.request, sampleDriverId)).not.toThrow()
  })

  it('starts a new session after the first turn is undone: its words are gone', async () => {
    const plan = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed', { undone: true })]]),
        requests: [
          request(10, 'first', 'Удалите смету', 0),
          request(11, 'command', null, 15, 'turn_undo'),
          request(12, 'answer', 'Посчитайте смету', 20),
        ],
      }),
    )
    expect(plan.request.rewound).toBe(true)
    expect(plan.request).not.toHaveProperty('previous')
    expect(plan.request.input.prompt).toBe('Посчитайте смету')
  })

  it('asks the turn for `/compact` over the session of the last turn, and tells it no words', async () => {
    const plan = await planned(
      facts({
        task: { ...facts().task, turnNo: 1 },
        turns: new Map([[1, finished(1, 'completed')]]),
        requests: [
          request(10, 'first', 'Посчитайте смету', 0),
          { ...request(11, 'agent_command', null, 11), action: 'compact' },
        ],
      }),
    )
    expect(plan.request.input.action).toBe('compact')
    expect(plan.request.input.attachments).toEqual([])
    expect(plan.request.input.prompt).not.toContain('смету')
    expect(plan.request.previous?.turn).toBe(1)
  })

  it('puts the files of a chat into the sandbox by path and tells the agent of them', async () => {
    const plan = await planned(
      facts({
        attachments: [
          { id: FILE, fileName: 'смета.pdf', contentType: 'application/pdf', sizeBytes: 2048 },
        ],
      }),
    )
    expect(plan.request.input.attachments).toEqual([`/workspace/inbox/${FILE}/смета.pdf`])
    expect(plan.request.context.instructions).toContain(
      "- The client's files are in /workspace/inbox: read them there.",
    )
    // Without the browser the words stay the client's alone.
    expect(plan.request.input.prompt).toBe('Посчитайте смету')
  })

  it('lists the files of a chat with the browser by path and by the id `web_upload` takes', async () => {
    const plan = await planned(
      facts({
        requirements: { ...BROWSER_ONLY },
        attachments: [
          { id: FILE, fileName: 'смета.pdf', contentType: 'application/pdf', sizeBytes: 2048 },
        ],
      }),
    )
    expect(plan.request.context.instructions).toContain('open any public `https://` site')
    expect(plan.request.input.prompt).toContain(
      `- ${FILE}: смета.pdf, application/pdf, 2.0 KiB, at /workspace/inbox/${FILE}/смета.pdf`,
    )
    // Without files a chat with the browser is told nothing more.
    const bare = await planned(facts({ requirements: { ...BROWSER_ONLY } }))
    expect(bare.request.input.prompt).toBe('Посчитайте смету')
  })

  it('goes on without a word of `web_*` while core has no browser worker (§5.4)', async () => {
    const plan = await planned(
      facts({ requirements: { ...BROWSER_ONLY } }),
      env({ browser: false }),
    )
    expect(plan.request.context.instructions).not.toContain('web_')
  })

  it('asks «Продолжить?» when the key cannot cover a first call', async () => {
    const plan = await planTurn(
      facts({
        task: { ...facts().task, turnNo: 2 },
        budget: {
          kind: 'credits',
          budget: budget({
            budgetRub: '3.10',
            finishRub: '12.5000000000',
            used: new Money('44.4'),
            customerLeftRub: '3.1000000000',
          }),
        },
      }),
      env(),
    )
    expect(plan).toEqual({
      kind: 'ceiling',
      question: { v: 1, kind: 'ceiling', turn: 2, reason: 'step', spent: 45, held: 89, left: 44 },
    })
  })

  it('takes the class ceiling for a task that holds no reserve by design', async () => {
    const plan = await planTurn(facts({ budget: { kind: 'quota' } }), env())
    expect(plan.kind === 'turn' && plan.policy.budgetRub).toBe('285.00')
  })

  it('refuses what cannot be planned', async () => {
    expect(await planTurn(facts({ profile: null }), env())).toEqual({
      kind: 'refused',
      code: 'unavailable',
    })
    expect(await planTurn(facts(), env({ backends: [] }))).toEqual({
      kind: 'refused',
      code: 'unavailable',
    })
    // A completed turn whose plan no longer passes its schema cannot be continued.
    const unreadable = { ...finished(1, 'completed'), plan: null }
    expect(
      await planTurn(
        facts({ task: { ...facts().task, turnNo: 1 }, turns: new Map([[1, unreadable]]) }),
        env(),
      ),
    ).toEqual({ kind: 'refused', code: 'technical' })
  })

  it('ends the instructions with the client’s own, absent when the client wrote none (И2)', async () => {
    const plan = await planned(facts({ clientInstructions: 'Мы — кофейня. Отвечайте коротко.' }))
    expect(plan.request.context.instructions).toContain(
      '<client-instructions>\nМы — кофейня. Отвечайте коротко.\n</client-instructions>',
    )
    expect((await planned(facts())).request.context.instructions).not.toContain(
      'client-instructions',
    )
  })
})

describe('the sections of the instructions of a pass (docs/plan/84-projects.md, ПР7)', () => {
  const words = 'Мы — кофейня. Отвечайте коротко.'

  it('keeps a chat without a project as it was, byte for byte', async () => {
    const plan = await planned(facts({ clientInstructions: words }))
    expect(plan.request.context.instructions).toMatchSnapshot()
    expect(plan.request.context.instructions).not.toContain('## The project')
    expect((await planned(facts({ clientInstructions: words, project: null }))).request).toEqual(
      plan.request,
    )
  })

  it('puts the project after the client’s own instructions, at the end of the rules (snapshot)', async () => {
    const project = {
      name: 'Кофейня «Зерно»',
      goal: 'Сезонное меню',
      instructions: 'Пишите тепло, без эмодзи.',
    }
    const bare = (await planned(facts({ clientInstructions: words }))).request.context.instructions
    const instructions = (await planned(facts({ clientInstructions: words, project }))).request
      .context.instructions
    // The section of artifacts closes the rules of every chat (docs/plan/88-artifacts.md, Ар26).
    const artifacts = artifactsSection()
    expect(bare.endsWith(artifacts)).toBe(true)
    expect(instructions).toBe(
      `${bare.slice(0, -artifacts.length)}${projectSection(project)}${artifacts}`,
    )
    // Platform rules → the client's own instructions → the project (§4.4).
    const order = ["## The client's own instructions", '## The project', '<project-instructions>']
    const places = order.map((heading) => instructions.indexOf(heading))
    expect(places.every((place) => place > 0)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    expect(instructions.slice(instructions.indexOf('## The client'))).toMatchSnapshot()
  })

  it('gives the project to a chat whose client wrote no instructions of their own', async () => {
    const plan = await planned(facts({ project: { name: 'Сайт', goal: null, instructions: null } }))
    expect(plan.request.context.instructions).toMatch(
      /\n## The project\nThis chat belongs to the client's project «Сайт»\.\n\n## Artifacts\n/u,
    )
    expect(plan.request.context.instructions).not.toContain('client-instructions')
  })
})

describe('the files of the project in a pass (docs/plan/84-projects.md, ПР8)', () => {
  const project = { name: 'Пекарня', goal: null, instructions: null }
  const files = [
    { name: 'Прайс зима 2026.xlsx', mediaType: 'application/x', sizeBytes: 86_016 },
    { name: 'Фото/витрина.jpg', mediaType: 'image/jpeg', sizeBytes: 2048 },
  ]

  it('lists them after the project and gives the turn their paths under /workspace/project', async () => {
    const plan = await planned(facts({ project, projectFiles: files }))
    const instructions = plan.request.context.instructions
    expect(
      instructions.endsWith(
        `${projectSection(project)}${projectContextSection(files)}${artifactsSection()}`,
      ),
    ).toBe(true)
    expect(instructions.indexOf('## The project')).toBeLessThan(
      instructions.indexOf('## Project files'),
    )
    expect(plan.request.input.projectFiles).toEqual([
      '/workspace/project/Прайс зима 2026.xlsx',
      '/workspace/project/Фото/витрина.jpg',
    ])
    expect(plan.request.input.attachments).toEqual([])
  })

  it('gives none without a project, and a chat without files keeps its plan byte for byte', async () => {
    const without = await planned(facts({ project: null, projectFiles: files }))
    expect(without.request.input.projectFiles).toBeUndefined()
    expect(without.request.context.instructions).not.toContain('## Project files')
    const bare = await planned(facts({ project }))
    expect((await planned(facts({ project, projectFiles: [] }))).request).toEqual(bare.request)
    expect(bare.request.input).not.toHaveProperty('projectFiles')
  })
})

describe('the skills of the account in a pass (docs/plan/97-skills.md, Нв13–Нв18)', () => {
  const skills = [
    { name: 'skill-creator', builtin: true, userOnly: false },
    {
      name: 'price-offer',
      builtin: false,
      userOnly: true,
      versionId: '01960000-0000-7000-8000-0000000000f1',
      files: [
        { path: 'SKILL.md', sizeBytes: 300, executable: false },
        { path: 'scripts/build.py', sizeBytes: 40, executable: true },
      ],
    },
  ]

  it('names the skills to the driver, places the files of the own ones and tells the agent', async () => {
    const plan = await planned(facts({ accountSkills: skills }))
    expect(plan.request.context.accountSkills).toEqual([
      { name: 'skill-creator', builtin: true, userOnly: false },
      { name: 'price-offer', builtin: false, userOnly: true },
    ])
    expect(plan.request.context.calledSkill).toBeUndefined()
    expect(plan.request.input.skillFiles).toEqual([
      '/workspace/skills/price-offer/SKILL.md',
      '/workspace/skills/price-offer/scripts/build.py',
    ])
    expect(plan.request.context.instructions).toContain('## Skills of the client')
    expect(plan.request.context.instructions).not.toContain('The client called the skill')
  })

  it('reads the skill the client called with /<name> in the words of this pass', async () => {
    const plan = await planned(
      facts({
        accountSkills: skills,
        requests: [request(10, 'first', '/price-offer для ООО «Колос»', 0)],
      }),
    )
    expect(plan.request.context.calledSkill).toBe('price-offer')
    expect(plan.request.context.instructions).toContain('The client called the skill `price-offer`')
    const unknown = await planned(
      facts({ accountSkills: skills, requests: [request(10, 'first', '/other сделай', 0)] }),
    )
    expect(unknown.request.context.calledSkill).toBeUndefined()
  })

  it('keeps the plan of a chat without skills byte for byte', async () => {
    const bare = await planned(facts())
    expect((await planned(facts({ accountSkills: [] }))).request).toEqual(bare.request)
    expect(bare.request.context).not.toHaveProperty('accountSkills')
    expect(bare.request.input).not.toHaveProperty('skillFiles')
  })
})

describe('the memory in a pass (docs/plan/84-projects.md, ПР18)', () => {
  const project = { name: 'Пекарня', goal: null, instructions: null }
  const files = [{ name: 'Прайс.xlsx', mediaType: 'application/x', sizeBytes: 2048 }]
  const memory = [
    {
      id: '01960000-0000-7000-8000-0000000000e1',
      kind: 'fact' as const,
      text: 'Цены — только из прайса',
      updatedAt: at(5),
    },
  ]

  it('puts the notes last, after the files of the project', async () => {
    const plan = await planned(facts({ project, projectFiles: files, memory }))
    const instructions = plan.request.context.instructions
    expect(
      instructions.endsWith(
        `${projectSection(project)}${projectContextSection(files)}${artifactsSection()}${memorySection(memory)}`,
      ),
    ).toBe(true)
    expect(instructions.indexOf('## Project files')).toBeLessThan(instructions.indexOf('## Memory'))
    expect(instructions).toContain('- [01960000-0000-7000-8000-0000000000e1, fact, ')
  })

  it('has no section while the memory is off, and an empty one says so', async () => {
    const off = await planned(facts({ project, memory: null }))
    expect(off.request).toEqual((await planned(facts({ project }))).request)
    expect(off.request.context.instructions).not.toContain('## Memory')
    const empty = await planned(facts({ memory: [] }))
    expect(empty.request.context.instructions).toContain('The memory is empty so far.')
  })

  it('reads «запомни» in the client’s words of this pass only', async () => {
    expect(
      (await planned(facts({ requests: [request(10, 'first', 'Запомни: цены из прайса', 0)] })))
        .remember,
    ).toBe(true)
    expect((await planned(facts())).remember).toBe(false)
    // Words before the last turn started were another pass's.
    const later = facts({
      task: { id: TASK, workspaceId: WORKSPACE, attempt: 1, turnNo: 1, modelClass: 'standard' },
      requests: [
        request(10, 'first', 'Запомни: цены из прайса', 0),
        request(11, 'follow_up', 'Теперь поправьте шапку', 20),
      ],
      turns: new Map([[1, finished(1, 'completed')]]),
    })
    expect((await planned(later)).remember).toBe(false)
    const asked = {
      ...later,
      requests: [...later.requests, request(12, 'follow_up', 'И запомните это', 30)],
    }
    expect((await planned(asked)).remember).toBe(true)
  })
})

describe('turnInboxOf', () => {
  it('takes the latest files, as many as one turn holds, in the order they were sent', () => {
    const big = { contentType: 'application/pdf', sizeBytes: 20 * 1024 * 1024 }
    const files = [
      { ...big, id: OLDER, fileName: 'старое.pdf' },
      ...Array.from({ length: 10 }, (_, index) => ({
        ...big,
        id: `0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1b${String(index).padStart(2, '0')}`,
        fileName: `файл-${index}.pdf`,
      })),
    ]
    const inbox = turnInboxOf(files)
    expect(inbox.paths).toHaveLength(10)
    expect(inbox.omitted).toBe(1)
    expect(inbox.paths[0]).toContain('файл-0.pdf')
  })
})

describe('promptOf', () => {
  it('keeps the latest words that fit and asks to continue without any', () => {
    const long = 'я'.repeat(turnPlanLimits.prompt - 5)
    expect(promptOf([request(1, 'first', 'старое', 0), request(2, 'answer', long, 1)], null)).toBe(
      long,
    )
    expect(promptOf([request(1, 'retry', null, 0)], null)).toBe(CONTINUE_PROMPT)
    expect(promptOf([request(1, 'first', 'до', 0)], at(5))).toBe(CONTINUE_PROMPT)
  })

  it('does not carry out an old command of the platform again when a new session retells the chat', () => {
    const init = request(12, 'agent_command', INIT_PROMPT, 30)
    const requests = [
      request(10, 'first', 'Телефон', 0),
      init,
      request(13, 'answer', 'Теперь поменяйте адрес', 40),
    ]
    expect(promptOf(requests, null)).toBe('Телефон\n\nТеперь поменяйте адрес')
    expect(promptOf([request(10, 'first', 'Телефон', 0), init], at(20))).toBe(INIT_PROMPT)
  })
})

// --- A chat of a project with a repository (docs/plan/84-projects.md, ПР7, ПР12, ПР32) -----------

const REPO = {
  projectId: '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a80',
  projectRepositoryId: '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a81',
  provider: 'gitlab' as const,
  path: 'acme/shop',
  defaultBranch: 'main',
  mode: 'write' as const,
  secretsFound: [],
  label: 'GitLab',
  baseSha: 'b'.repeat(40),
  sandboxBaseSha: 'd'.repeat(40),
  branch: 'raditi/chat-0199b2f46c1e',
  expectedRef: null,
  bundleSha256: 'e'.repeat(64),
  bundleBytes: 4096,
  hiddenPaths: ['.env'],
}

/** A finished turn whose saved plan had the repository, as a turn of 84.18 keeps it. */
function finishedWithRepository(turnNo: number): FinishedTurn {
  const turn = finished(turnNo, 'completed')
  return {
    ...turn,
    plan: {
      ...turn.plan!,
      repository: { projectRepositoryId: REPO.projectRepositoryId },
    },
  }
}

describe('planTurn of a chat with a repository (docs/plan/84-projects.md, §4.3, step 4)', () => {
  const project = { name: 'Магазин', goal: 'Каталог', instructions: 'Коротко.' }

  it('names the repository in the plan, the working copy in the rules and its section before the client’s (snapshot)', async () => {
    const plan = await planned(
      facts({ repository: REPO, project, clientInstructions: 'Пишите на «вы».' }),
    )
    expect(plan.requirements).toEqual({ repository: true, browser: false })
    expect(plan.request.repository).toEqual({
      projectId: REPO.projectId,
      projectRepositoryId: REPO.projectRepositoryId,
      provider: 'gitlab',
      baseSha: REPO.baseSha,
      sandboxBaseSha: REPO.sandboxBaseSha,
      branch: REPO.branch,
      mode: 'write',
      expectedRef: null,
      bundleSha256: REPO.bundleSha256,
      bundleBytes: REPO.bundleBytes,
      hiddenPaths: ['.env'],
    })
    // What the plan keeps passes its schema: the repository needs it and names it.
    expect(turnPlanSchema.safeParse(toTurnPlan(plan.request, sampleDriverId)).success).toBe(true)
    const { instructions } = plan.request.context
    expect(instructions).toContain(REPO_RULES)
    expect(instructions).not.toContain('The working directory is empty')
    // ПР7: rules of the platform → the repository → the client's own → the project.
    const order = [
      '# Raditi platform rules',
      '## The repository',
      "## The client's own instructions",
      '## The project',
    ]
    const places = order.map((heading) => instructions.indexOf(heading))
    expect(places.every((place) => place > 0 || place === 0)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    expect(instructions).toMatchSnapshot()
  })

  it('says the repository came to a chat that went on without it, and plans the change (ПР32)', async () => {
    const plan = await planned(
      facts({
        repository: REPO,
        turns: new Map([[1, finished(1, 'completed')]]),
        task: { ...facts().task, turnNo: 1 },
        requests: [request(1, 'text', 'раньше', 1), request(2, 'text', 'теперь с кодом', 15)],
      }),
    )
    expect(plan.request.previous).toBeDefined()
    expect(plan.request.repository?.repositoryChanged).toBe(true)
    expect(plan.request.context.instructions).toContain(
      'connected the repository to the project after this chat began',
    )
  })

  it('says the repository went from a chat that had it, and plans no repository (ПР32)', async () => {
    const plan = await planned(
      facts({
        repository: null,
        turns: new Map([[1, finishedWithRepository(1)]]),
        task: { ...facts().task, turnNo: 1 },
        requests: [request(1, 'text', 'раньше', 1), request(2, 'text', 'дальше', 15)],
      }),
    )
    expect(plan.requirements.repository).toBe(false)
    expect(plan.request).not.toHaveProperty('repository')
    expect(plan.request.context.instructions).toContain(
      'disconnected the repository from the project',
    )
  })

  it('tells the agent why the code of a repository that is not ready is not there (19.11.2026)', async () => {
    const plan = await planned(
      facts({
        repository: null,
        repositoryUnavailable: { unavailable: 'failed', path: 'AnyNoteInc/Raditi' },
      }),
    )
    expect(plan.requirements.repository).toBe(false)
    expect(plan.request).not.toHaveProperty('repository')
    const { instructions } = plan.request.context
    expect(instructions).toContain('The working directory is empty')
    expect(instructions).toContain(
      'The project has the repository AnyNoteInc/Raditi, but its code is not in this turn: the platform could not fetch it.',
    )
    expect(instructions).toContain('нажмите «Обновить» на странице «Репозиторий» проекта')
    // It stands where the repository's section would: after the rules of the platform (ПР7).
    expect(instructions.indexOf('# Raditi platform rules')).toBeLessThan(
      instructions.indexOf('## The repository'),
    )
  })

  it('goes on in the same repository without a word of a change', async () => {
    const plan = await planned(
      facts({
        repository: REPO,
        turns: new Map([[1, finishedWithRepository(1)]]),
        task: { ...facts().task, turnNo: 1 },
        requests: [request(1, 'text', 'раньше', 1), request(2, 'text', 'дальше', 15)],
      }),
    )
    expect(plan.request.repository).not.toHaveProperty('repositoryChanged')
    expect(plan.request.context.instructions).not.toMatch(/connected the repository/)
  })
})

describe('a pass of a run of a scheduled task (docs/plan/82-scheduled-tasks.md, Зп17, Зп29)', () => {
  it('tells a pass without its client of its task, and asks no name of the chat', async () => {
    const words = [request(10, 'first', 'Пришли курс доллара по ЦБ на сегодня', 0)]
    const plan = await planned(facts({ requests: words, unattended: { name: 'Курс валют' } }))
    const { instructions } = plan.request.context
    expect(instructions).toContain('## A run of a scheduled task')
    expect(instructions).toContain('«Курс валют» started this chat')
    // The chat of a run has the name of its task (Зп17).
    expect(instructions).not.toContain(CHAT_TITLE_SECTION)
    const plain = await planned(facts({ requests: words }))
    expect(plain.request.context.instructions).not.toContain('## A run of a scheduled task')
    // Its notes of memory are only proposed (docs/plan/84-projects.md, ПР19).
    expect(plan.unattended).toBe(true)
    expect(plain.unattended).toBe(false)
  })

  it('runs as a chat of its project: its instructions, memory and repository, nothing sent (ПР19)', async () => {
    const words = [request(10, 'first', 'Проверь последние сборки и пришли сводку', 0)]
    const project = { name: 'Сайт пекарни', goal: 'Зимнее меню', instructions: 'Пишите на «вы».' }
    const memory = [
      {
        id: '01960000-0000-7000-8000-0000000000e1',
        kind: 'fact' as const,
        text: 'Сборка идёт в GitLab',
        updatedAt: at(5),
      },
    ]
    const plan = await planned(
      facts({ requests: words, unattended: { name: 'Сборки' }, project, memory, repository: REPO }),
    )
    const { instructions } = plan.request.context
    expect(instructions).toContain(projectSection(project))
    expect(instructions).toContain(memorySection(memory))
    expect(instructions).toContain('## The repository')
    expect(plan.request.repository).toMatchObject({ projectId: REPO.projectId })
    const run = instructions.slice(instructions.indexOf('## A run of a scheduled task'))
    expect(run).toContain('waits for the client as a proposal')
    expect(run).toMatch(/Send no branch, open, accept or\s+merge no merge request, start no deploy/)
    expect(run).toContain('change no CI file')
    expect(run).toContain('raditi_repo_request_merge')
    // A chat of a project without a repository: the memory line, no word of a repository.
    const noRepo = await planned(
      facts({ requests: words, unattended: { name: 'Сборки' }, project }),
    )
    const plainRun = noRepo.request.context.instructions
    expect(plainRun).toContain('waits for the client as a proposal')
    expect(plainRun).not.toContain('Send no branch')
    // An ordinary chat of the project is not told any of it.
    const live = await planned(facts({ requests: words, project, repository: REPO }))
    expect(live.request.context.instructions).not.toContain('Send no branch')
  })
})

describe('the look of the cabinet in a pass (docs/plan/109-appearance.md, §C.3, §C.7)', () => {
  const AUTHOR = '01960000-0000-7000-8000-0000000000a1'
  const OTHER = '01960000-0000-7000-8000-0000000000a2'
  const said = (text: string, authorId: string | null = AUTHOR, id = 10, minute = 0) => ({
    ...request(id, 'first', text, minute),
    authorId,
  })
  const of = (patch: Partial<PassFacts> = {}) =>
    facts({
      task: { ...facts().task, createdBy: { id: AUTHOR } },
      requests: [said('Сделайте кабинет тёмным с зелёным акцентом')],
      ...patch,
    })
  const heading = "## The look of the client's cabinet («Оформление»)"

  it('has the section exactly when the tools are offered (К12)', async () => {
    const cases: { given: PassFacts; offered: boolean }[] = [
      { given: of(), offered: true },
      { given: of({ appearanceAgent: true }), offered: true },
      { given: of({ appearanceAgent: false }), offered: false },
      { given: of({ unattended: { name: 'Курс валют' } }), offered: false },
      { given: of({ task: { ...facts().task, createdBy: null } }), offered: false },
      { given: facts(), offered: false },
    ]
    for (const { given, offered } of cases) {
      const predicate = appearanceToolsOffered({
        authorId: given.task.createdBy?.id ?? null,
        agentMayChange: given.appearanceAgent ?? true,
        unattended: Boolean(given.unattended),
      })
      expect(appearanceOffered(given)).toBe(predicate)
      expect(predicate).toBe(offered)
      const { instructions } = (await planned(given)).request.context
      expect(instructions.includes(heading)).toBe(offered)
      if (offered) expect(instructions).toContain(appearanceSection())
    }
  })

  it('puts the section right after the memory', async () => {
    const memory = [
      {
        id: '01960000-0000-7000-8000-0000000000e1',
        kind: 'fact' as const,
        text: 'Цены — только из прайса',
        updatedAt: at(5),
      },
    ]
    const { instructions } = (await planned(of({ memory }))).request.context
    expect(instructions).toContain(`${memorySection(memory)}${appearanceSection()}`)
  })

  it('reads the author’s own words of this pass about the look', async () => {
    expect((await planned(of())).appearanceAsked).toBe(true)
    expect((await planned(of({ requests: [said('Посчитайте смету')] }))).appearanceAsked).toBe(
      false,
    )
    // «телефон», «фонд»: not the look.
    expect((await planned(of({ requests: [said('Найдите телефон фонда')] }))).appearanceAsked).toBe(
      false,
    )
    // Words of someone else than the author of the chat are not the author's.
    const other = of({ requests: [said('Поменяйте фон кабинета', OTHER)] })
    expect(passAuthoredByChatAuthor(other)).toBe(false)
    expect((await planned(other)).appearanceAsked).toBe(false)
    // A request whose author is not known is not the author's either.
    expect((await planned(of({ requests: [said('Поменяйте фон', null)] }))).appearanceAsked).toBe(
      false,
    )
    // A pass without its client never applies a look at once (И7).
    expect((await planned(of({ unattended: { name: 'Курс валют' } }))).appearanceAsked).toBe(false)
    // A chat without an author: nobody's words change a look at once.
    expect(
      (await planned(of({ task: { ...facts().task, createdBy: null } }))).appearanceAsked,
    ).toBe(false)
  })

  it('reads only the words written after the last turn started', async () => {
    const later = of({
      task: { ...facts().task, turnNo: 1, createdBy: { id: AUTHOR } },
      requests: [
        said('Сделайте фон потемнее', AUTHOR, 10, 0),
        said('Теперь посчитайте смету', AUTHOR, 11, 20),
      ],
      turns: new Map([[1, finished(1, 'completed')]]),
    })
    expect((await planned(later)).appearanceAsked).toBe(false)
    const asked = {
      ...later,
      requests: [...later.requests, said('И шрифт покрупнее', AUTHOR, 12, 30)],
    }
    expect((await planned(asked)).appearanceAsked).toBe(true)
    // Another person's words in the same pass make it a proposal.
    const mixed = {
      ...asked,
      requests: [...asked.requests, said('Согласен', OTHER, 13, 31)],
    }
    expect((await planned(mixed)).appearanceAsked).toBe(false)
  })
})
