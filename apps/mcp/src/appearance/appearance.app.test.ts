import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AppearanceImageRow, UserAppearanceState } from '@repo/db'
import { appearanceTurnLimit, type AppearanceRequest } from '@repo/domain'
import { PRISMA, SECRET_STORE } from '@repo/service-runtime'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MCP_ACCESS, type McpAccessStore, type McpTurnAccess } from '../access/mcp-access.ts'
import { AppModule } from '../app.module.ts'
import { MCP_ENDPOINT } from '../server/mcp-runtime.ts'
import { mountMcp } from '../server/mount-mcp.ts'
import { fakeInfra, testMcpConfig } from '../testing/fakes.ts'
import { McpAppearanceService, type McpAppearanceStore } from './appearance-service.ts'
import { MCP_APPEARANCE } from './appearance.tokens.ts'

// The look of the cabinet through the gateway (docs/plan/109-appearance.md, §C.1–§C.3): offered to a
// turn whose author allows it and whose client watches; the user only from the admitted turn; the
// changes reserved for the end of the turn, five at most.

const token = `mcp_${'d'.repeat(64)}`
const userId = '01960000-0000-7000-8000-0000000000e1'
const imageId = '01960000-0000-7000-8000-0000000000e4'
const changeId = '01960000-0000-7000-8000-0000000000e3'
const base: McpTurnAccess = {
  keyId: '01960000-0000-7000-8000-000000000021',
  taskId: '01960000-0000-7000-8000-000000000022',
  workspaceId: '01960000-0000-7000-8000-000000000023',
  sessionId: 'synthetic',
  turn: 3,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
  appearance: { userId, agentMayChange: true },
}
const tools = ['appearance_get', 'appearance_check', 'appearance_set', 'appearance_reset']

const state = (extra: Partial<UserAppearanceState> = {}): UserAppearanceState => ({
  spec: { v: 1 },
  version: 4,
  agentMayChange: true,
  themeId: null,
  updatedBy: 'user',
  updatedAt: new Date('2026-11-30T10:00:00Z'),
  storedInvalid: false,
  ...extra,
})
const image: AppearanceImageRow = {
  id: imageId,
  storageKey: `appearance/${userId}/${imageId}.webp`,
  width: 1920,
  height: 1080,
  bytes: 200_000,
  swatches: ['#1f3a5f', '#d98c3a', '#e8e1d4'],
  average: '#6b6a64',
  luminanceLow: 0.1,
  luminanceHigh: 0.8,
  createdAt: new Date('2026-11-29T12:00:00Z'),
}

let app: INestApplication | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  await app?.close()
  app = undefined
})

function fakeStore(earlier: AppearanceRequest[] = []) {
  return {
    appearance: vi.fn(async (_userId: string) => state()),
    images: vi.fn(async (_userId: string) => [image]),
    turnRequests: vi.fn(async (_input: { taskId: string; turnNo: number }) => earlier),
    reserve: vi.fn(async (_input: Parameters<McpAppearanceStore['reserve']>[0]) => ({
      changeId,
      count: earlier.length + 1,
    })),
  } satisfies McpAppearanceStore
}

async function start(scope: McpTurnAccess = base, store = fakeStore()) {
  const access: McpAccessStore = { authenticate: async (value) => (value === token ? scope : null) }
  const builder = Test.createTestingModule({ imports: [AppModule.forRoot(testMcpConfig())] })
    .overrideProvider(PRISMA)
    .useValue(fakeInfra().prisma)
    .overrideProvider(SECRET_STORE)
    .useValue(fakeInfra().secrets)
    .overrideProvider(MCP_ACCESS)
    .useValue(access)
    .overrideProvider(MCP_APPEARANCE)
    .useValue(new McpAppearanceService({ store }))
  app = (await builder.compile()).createNestApplication({ logger: false })
  await mountMcp(app)
  await app.listen(0, '127.0.0.1')
  return { server: app.getHttpServer(), store }
}

const post = (server: unknown, body: object) =>
  request(server as Parameters<typeof request>[0])
    .post(MCP_ENDPOINT)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('mcp-protocol-version', '2025-06-18')
    .send(body)

const call = (name: string, args?: unknown) => ({
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name, ...(args === undefined ? {} : { arguments: args }) },
})

const listed = async (server: unknown) =>
  (await post(server, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools as {
    name: string
    annotations?: Record<string, unknown>
    inputSchema?: Record<string, unknown>
  }[]
const names = async (server: unknown) => (await listed(server)).map((tool) => tool.name)

const answer = (res: { body: { result: { content: { text: string }[] } } }) =>
  JSON.parse(res.body.result.content[0]!.text) as Record<string, unknown>

describe('the look of the cabinet through the gateway (plan 109, §C.1)', () => {
  it('is offered to a turn whose author allows it and whose client watches', async () => {
    const { server } = await start()
    const list = await listed(server)
    expect(list.map((tool) => tool.name)).toEqual(expect.arrayContaining(tools))
    const byName = Object.fromEntries(list.map((tool) => [tool.name, tool]))
    expect(byName.appearance_get!.annotations).toMatchObject({ readOnlyHint: true })
    expect(byName.appearance_check!.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    })
    expect(byName.appearance_set!.annotations).toMatchObject({ readOnlyHint: false })
    expect(byName.appearance_reset!.annotations).toMatchObject({ destructiveHint: true })
    // The model sees the schema of the changes: no `roles`, no user to change.
    const setSchema = JSON.stringify(byName.appearance_set!.inputSchema)
    expect(setSchema).toContain('colorsFrom')
    expect(setSchema).not.toContain('"roles"')
    expect(setSchema).not.toContain('userId')
  })

  it.each([
    ['without an author', { ...base, appearance: null }],
    ['when the author turned it off', { ...base, appearance: { userId, agentMayChange: false } }],
  ])('is not offered %s, and its calls are refused', async (_case, scope) => {
    const { server, store } = await start(scope)
    const list = await names(server)
    for (const name of tools) expect(list).not.toContain(name)
    const res = await post(server, call('appearance_set', { changes: { scheme: 'dark' } }))
    expect(res.status).toBe(400)
    expect(store.reserve).not.toHaveBeenCalled()
  })

  it('is not offered to a pass without its client: a stale change is SCHEDULE_FORBIDDEN', async () => {
    const { server, store } = await start({ ...base, unattended: true })
    const list = await names(server)
    for (const name of tools) expect(list).not.toContain(name)
    const res = await post(server, call('appearance_set', { changes: { scheme: 'dark' } }))
    expect(res.status).toBe(200)
    expect(res.body.result.isError).toBe(true)
    expect(answer(res)).toMatchObject({ code: 'SCHEDULE_FORBIDDEN' })
    expect(store.reserve).not.toHaveBeenCalled()
  })

  it('gives the look of the author with the colours in effect, and what include asks', async () => {
    const { server, store } = await start()
    const plain = answer(await post(server, call('appearance_get', {})))
    expect(store.appearance).toHaveBeenCalledWith(userId)
    expect(plain).toMatchObject({
      version: 4,
      scheme: 'device',
      preset: 'raditi',
      background: { kind: 'solid' },
      limits: { changesPerTurn: 5, changesLeft: 5 },
    })
    expect(plain.inEffect).toMatchObject({
      light: { background: expect.stringMatching(/^#[0-9a-f]{6}$/) },
      dark: { accent: expect.stringMatching(/^#[0-9a-f]{6}$/) },
    })
    expect(plain).not.toHaveProperty('presets')
    const full = answer(
      await post(server, call('appearance_get', { include: ['presets', 'catalog', 'images'] })),
    )
    expect(full.presets).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'raditi', name: 'Радити' })]),
    )
    expect((full.catalog as unknown[]).length).toBeGreaterThan(0)
    expect(full.images).toEqual([
      { id: imageId, swatches: image.swatches, addedAt: '2026-11-29T12:00:00.000Z' },
    ])
    // Without arguments too.
    expect((await post(server, call('appearance_get'))).body.result.isError).toBeFalsy()
  })

  it('gives the whole background, so a change of one field keeps the others', async () => {
    const store = fakeStore()
    const background: NonNullable<UserAppearanceState['spec']['background']> = {
      kind: 'gradient',
      type: 'radial',
      center: 'top',
      stops: [{ role: 'ground' }, '#2b6cb0'],
      overlay: { dim: 0.2, vignette: 0.1 },
    }
    store.appearance.mockResolvedValue(state({ spec: { v: 1, background } }))
    const { server } = await start(base, store)
    expect(answer(await post(server, call('appearance_get', {}))).background).toEqual(background)
  })

  it('tries a change without writing or counting it', async () => {
    const { server, store } = await start()
    const res = await post(
      server,
      call('appearance_check', {
        changes: { scheme: 'dark', background: { kind: 'motion', preset: 'aurora' } },
      }),
    )
    expect(res.body.result.isError).toBeFalsy()
    const value = answer(res)
    expect(value).toMatchObject({ ok: true })
    expect(Array.isArray(value.adjustments)).toBe(true)
    expect(value.notes).toEqual([
      'moving_background_wide_screens_only',
      'touch_devices_start_paused',
    ])
    expect(store.reserve).not.toHaveBeenCalled()
  })

  it('reserves a change of the author for the end of the turn, never as done', async () => {
    const { server, store } = await start()
    const res = await post(
      server,
      call('appearance_set', { changes: { colors: { accent: '#2F6FEB' }, scheme: 'dark' } }),
    )
    expect(res.status).toBe(200)
    expect(res.body.result.isError).toBeFalsy()
    const value = answer(res)
    expect(value).toMatchObject({
      ok: true,
      reservedId: changeId,
      appliesWhen: 'when this turn ends',
      changesLeft: 4,
    })
    expect(String(value.status)).toContain('Never say it is already done')
    expect(store.reserve).toHaveBeenCalledWith({
      taskId: base.taskId,
      turnNo: 3,
      userId,
      request: { kind: 'set', changes: { colors: { accent: '#2f6feb' }, scheme: 'dark' } },
    })
    const reset = await post(server, call('appearance_reset', { parts: ['background'] }))
    expect(answer(reset)).toMatchObject({ ok: true, reservedId: changeId })
    await post(server, call('appearance_reset'))
    expect(store.reserve.mock.calls.slice(1).map(([input]) => input.request)).toEqual([
      { kind: 'reset', parts: ['background'] },
      { kind: 'reset' },
    ])
  })

  it('takes only the author’s own pictures', async () => {
    const { server, store } = await start()
    const own = await post(
      server,
      call('appearance_set', { changes: { background: { kind: 'image', imageId } } }),
    )
    expect(answer(own)).toMatchObject({ ok: true, notes: ['image_hidden_below_md'] })
    const foreign = '01960000-0000-7000-8000-0000000000ff'
    for (const changes of [
      { background: { kind: 'image', imageId: foreign } },
      { colorsFromImage: foreign },
    ]) {
      const res = await post(server, call('appearance_set', { changes }))
      expect(res.body.result.isError).toBe(true)
      expect(answer(res)).toMatchObject({ code: 'APPEARANCE_IMAGE_NOT_FOUND' })
    }
    expect(store.reserve).toHaveBeenCalledTimes(1)
  })

  it('refuses wrong arguments as APPEARANCE_INVALID with the path, before the tool', async () => {
    const { server, store } = await start()
    const res = await post(
      server,
      call('appearance_set', { changes: { colors: { accent: 'url(//evil)' } } }),
    )
    expect(res.status).toBe(200)
    expect(res.body.result.isError).toBe(true)
    const refusal = answer(res)
    expect(refusal.code).toBe('APPEARANCE_INVALID')
    expect(String(refusal.message)).toContain('changes.colors.accent')
    expect(String(refusal.message)).not.toContain('evil')
    for (const args of [
      { changes: {} },
      { changes: { scheme: 'dark' }, userId },
      { changes: { roles: { light: { accent: '#000000' } } } },
    ]) {
      const refused = await post(server, call('appearance_set', args))
      expect(answer(refused), JSON.stringify(args)).toMatchObject({ code: 'APPEARANCE_INVALID' })
    }
    expect(store.reserve).not.toHaveBeenCalled()
  })

  it('refuses a sixth change of a turn as APPEARANCE_TURN_LIMIT', async () => {
    const five: AppearanceRequest[] = Array.from({ length: 5 }, () => ({
      kind: 'set' as const,
      changes: { scheme: 'dark' as const },
    }))
    const full = await start(base, fakeStore(five))
    expect(answer(await post(full.server, call('appearance_get', {})))).toMatchObject({
      limits: { changesLeft: 0 },
    })
    const res = await post(full.server, call('appearance_set', { changes: { scheme: 'light' } }))
    expect(res.body.result.isError).toBe(true)
    expect(answer(res)).toMatchObject({ code: 'APPEARANCE_TURN_LIMIT' })
    expect(full.store.reserve).not.toHaveBeenCalled()
    await app?.close()
    // The reservation's own refusal under its lock, from a call that raced: the same answer.
    const store = fakeStore()
    store.reserve.mockRejectedValueOnce(appearanceTurnLimit())
    const raced = await start(base, store)
    const refused = await post(raced.server, call('appearance_reset'))
    expect(answer(refused)).toMatchObject({ code: 'APPEARANCE_TURN_LIMIT' })
  })
})
