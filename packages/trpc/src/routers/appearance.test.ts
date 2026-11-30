import { randomUUID } from 'node:crypto'

import { type PrismaClient, type User } from '@repo/db'
import { legalDocuments, type ObjectStorage } from '@repo/domain'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCaller } from '../router.ts'
import { lowercaseHexes } from '../services/appearance.ts'
import type { Context } from '../trpc.ts'

// «Оформление» over a fake database (docs/plan/109-appearance.md, §E.6): the procedures are keyed by
// the session's user, the inputs pass the domain's strict schemas before anything is read, and the
// refusals are the domain's. PostgreSQL itself — appearance-db.test.ts.

const now = new Date('2026-11-30T12:00:00Z')
const user: User = {
  id: '0199a000-0000-7000-8000-0000000000a1',
  name: 'Анна',
  lastName: null,
  email: 'appearance@example.ru',
  emailVerified: true,
  agentMemory: true,
  image: null,
  timezone: null,
  createdAt: now,
  updatedAt: now,
}
const requiredConsents = legalDocuments.flatMap((document) =>
  document.required && document.consentType
    ? [{ documentType: document.consentType, documentVersion: document.version, granted: true }]
    : [],
)

interface Row {
  spec: unknown
  version: number
  agentMayChange: boolean
  themeId: string | null
  updatedBy: string
  updatedAt: Date
}

interface ImageRow {
  id: string
  storageKey: string
  swatches?: string[]
  average?: string
}

function fakeDb(options: { row?: Row | null; images?: ImageRow[] } = {}) {
  let row: Row | null = options.row ?? null
  const images = [...(options.images ?? [])]
  const userAppearance = {
    findUnique: vi.fn(async ({ where }: { where: { userId: string } }) =>
      where.userId === user.id ? row : null,
    ),
    upsert: vi.fn(
      async ({
        create,
        update,
      }: {
        create: Partial<Row> & { spec?: unknown }
        update: Partial<Row>
      }) => {
        row = row
          ? { ...row, ...update, updatedAt: now }
          : {
              spec: { v: 1 },
              version: 1,
              agentMayChange: true,
              themeId: null,
              updatedBy: 'user',
              updatedAt: now,
              ...create,
            }
        return row
      },
    ),
  }
  const appearanceImage = {
    count: vi.fn(async ({ where }: { where: { id: string; userId: string } }) =>
      where.userId === user.id ? images.filter((image) => image.id === where.id).length : 0,
    ),
    findMany: vi.fn(async () =>
      images.map((image) => ({
        id: image.id,
        storageKey: image.storageKey,
        width: 1920,
        height: 1080,
        bytes: 1000,
        swatches: image.swatches ?? ['#112233'],
        average: image.average ?? '#223344',
        luminanceLow: 0.1,
        luminanceHigh: 0.9,
        createdAt: now,
      })),
    ),
    findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) =>
      where.userId === user.id ? (images.find((image) => image.id === where.id) ?? null) : null,
    ),
    delete: vi.fn(async ({ where }: { where: { id: string } }) => {
      images.splice(
        images.findIndex((image) => image.id === where.id),
        1,
      )
    }),
  }
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    userAppearance,
    appearanceImage,
    appearanceTheme: { count: vi.fn(async () => 0) },
  }
  const prisma = {
    userConsent: { findMany: vi.fn().mockResolvedValue(requiredConsents) },
    userAppearance,
    appearanceImage,
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as unknown as PrismaClient
  return { prisma, userAppearance, appearanceImage, row: () => row }
}

function context(prisma: PrismaClient, chat: Context['chat'] = null): Context {
  return {
    prisma,
    headers: new Headers(),
    user,
    session: {
      id: randomUUID(),
      userId: user.id,
      token: 'appearance-test-session',
      expiresAt: new Date('2030-01-01'),
      createdAt: now,
      updatedAt: now,
    },
    billing: null,
    chat,
  }
}

const storedRow = (spec: unknown, version = 3): Row => ({
  spec,
  version,
  agentMayChange: false,
  themeId: null,
  updatedBy: 'agent',
  updatedAt: now,
})

afterEach(() => vi.restoreAllMocks())

describe('appearance.current', () => {
  it('reads «Радити» at version 0 when the account has no look', async () => {
    const { prisma } = fakeDb()
    expect(await createCaller(context(prisma)).appearance.current()).toEqual({
      version: 0,
      spec: { v: 1 },
      agentMayChange: true,
      updatedBy: null,
      updatedAt: null,
      themeId: null,
    })
  })

  it('reads the stored look and who changed it last', async () => {
    const spec = { v: 1, preset: 'forest', scheme: 'dark' }
    const { prisma } = fakeDb({ row: storedRow(spec) })
    expect(await createCaller(context(prisma)).appearance.current()).toEqual({
      version: 3,
      spec,
      agentMayChange: false,
      updatedBy: 'agent',
      updatedAt: now.toISOString(),
      themeId: null,
    })
  })

  it('reads a row no writer would have written as «Радити» and logs only the code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { prisma } = fakeDb({ row: storedRow({ v: 1, colors: { accent: 'red;}</style>' } }) })
    const current = await createCaller(context(prisma)).appearance.current()
    expect(current.spec).toEqual({ v: 1 })
    expect(log).toHaveBeenCalledWith('[appearance] appearance_spec_invalid')
    expect(JSON.stringify(log.mock.calls)).not.toContain('style')
  })
})

describe('appearance.setAgentAccess', () => {
  it('gives the version of the row the switch made, so the next save is not stale', async () => {
    const { prisma, row } = fakeDb()
    const caller = createCaller(context(prisma))
    expect(await caller.appearance.setAgentAccess({ allowed: false })).toEqual({
      allowed: false,
      version: 1,
    })
    expect(row()).toMatchObject({ agentMayChange: false, spec: { v: 1 } })
    expect((await caller.appearance.current()).version).toBe(1)
  })
})

describe('appearance.save', () => {
  it('stores a look with colours in any case as lowercase #rrggbb', async () => {
    const { prisma, row } = fakeDb()
    const answer = await createCaller(context(prisma)).appearance.save({
      spec: { v: 1, colors: { accent: '#AA55CC' } },
      expectedVersion: 0,
    })
    expect(answer).toEqual({ version: 1 })
    expect(row()?.spec).toEqual({ v: 1, colors: { accent: '#aa55cc' } })
  })

  it.each([
    ['a CSS break-out', { v: 1, colors: { accent: '#aa55cc;}body{x:url(//e.x)}' } }],
    ['a var()', { v: 1, colors: { accent: 'var(--x)' } }],
    ['an unknown key', { v: 1, css: 'body{}' }],
    ['another version', { v: 2 }],
    ['a NaN', { v: 1, shape: { radiusScale: Number.NaN } }],
    ['an address', { v: 1, background: { kind: 'image', imageId: 'https://evil.example/x.png' } }],
  ])('refuses %s before reading anything', async (_name, spec) => {
    const { prisma, userAppearance } = fakeDb()
    await expect(
      createCaller(context(prisma)).appearance.save({ spec, expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(userAppearance.findUnique).not.toHaveBeenCalled()
    expect(userAppearance.upsert).not.toHaveBeenCalled()
  })

  it('refuses a stale version with the conflict of the domain', async () => {
    const { prisma, userAppearance } = fakeDb({ row: storedRow({ v: 1 }, 4) })
    await expect(
      createCaller(context(prisma)).appearance.save({ spec: { v: 1 }, expectedVersion: 3 }),
    ).rejects.toMatchObject({ code: 'CONFLICT', cause: { code: 'APPEARANCE_VERSION_CHANGED' } })
    expect(userAppearance.upsert).not.toHaveBeenCalled()
  })

  it('refuses a picture that is not one of the user’s', async () => {
    const { prisma, userAppearance } = fakeDb()
    await expect(
      createCaller(context(prisma)).appearance.save({
        spec: { v: 1, background: { kind: 'image', imageId: randomUUID() } },
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ cause: { code: 'APPEARANCE_IMAGE_NOT_FOUND' } })
    expect(userAppearance.upsert).not.toHaveBeenCalled()
  })
})

describe('appearance.reset', () => {
  it('gives the named parts back to «Радити» and keeps the rest', async () => {
    const { prisma, row } = fakeDb({
      row: storedRow({ v: 1, scheme: 'dark', colors: { accent: '#aa55cc' } }, 2),
    })
    const answer = await createCaller(context(prisma)).appearance.reset({
      expectedVersion: 2,
      parts: ['colors'],
    })
    expect(answer).toEqual({ version: 3 })
    expect(row()?.spec).toEqual({ v: 1, scheme: 'dark' })
  })

  it('refuses a stale version without writing', async () => {
    const { prisma, userAppearance } = fakeDb({ row: storedRow({ v: 1, scheme: 'dark' }, 2) })
    await expect(
      createCaller(context(prisma)).appearance.reset({ expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(userAppearance.upsert).not.toHaveBeenCalled()
  })
})

describe('appearance.images', () => {
  const imageId = '0199a000-0000-7000-8000-0000000000b1'
  const storageKey = `appearance/${user.id}/${imageId}.webp`

  it('lists the pictures with an address built from the two uuids', async () => {
    const { prisma } = fakeDb({ images: [{ id: imageId, storageKey }] })
    const [image] = await createCaller(context(prisma)).appearance.images.list()
    expect(image).toMatchObject({
      id: imageId,
      url: `/api/appearance/images/${user.id}/${imageId}.webp`,
      swatches: ['#112233'],
      average: '#223344',
    })
  })

  // The swatches are reduced to a valid list by @repo/db (swatchesOf); `average` is a plain column.
  it('refuses to hand out a stored average colour that is not #rrggbb', async () => {
    const { prisma } = fakeDb({ images: [{ id: imageId, storageKey, average: 'red' }] })
    await expect(createCaller(context(prisma)).appearance.images.list()).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    })
  })

  it('removes the row and then its object in raditi-artifacts', async () => {
    const { prisma } = fakeDb({ images: [{ id: imageId, storageKey }] })
    const deleteObject = vi.fn(async () => undefined)
    const chat = { storage: () => ({ delete: deleteObject }) as unknown as ObjectStorage }
    await createCaller(
      context(prisma, chat as unknown as Context['chat']),
    ).appearance.images.remove({ id: imageId })
    expect(deleteObject).toHaveBeenCalledExactlyOnceWith('artifacts', storageKey)
  })

  it('answers «not found» for another person’s picture and deletes nothing', async () => {
    const { prisma, appearanceImage } = fakeDb()
    await expect(
      createCaller(context(prisma)).appearance.images.remove({ id: imageId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', cause: { code: 'APPEARANCE_IMAGE_NOT_FOUND' } })
    expect(appearanceImage.delete).not.toHaveBeenCalled()
  })

  it('keeps the row removed when the store is missing and logs without ids', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { prisma, appearanceImage } = fakeDb({ images: [{ id: imageId, storageKey }] })
    await createCaller(context(prisma)).appearance.images.remove({ id: imageId })
    expect(appearanceImage.delete).toHaveBeenCalledOnce()
    expect(JSON.stringify(log.mock.calls)).not.toContain(imageId)
    expect(JSON.stringify(log.mock.calls)).not.toContain(user.id)
  })
})

describe('appearance inputs', () => {
  it('refuses ids that are not uuids and more than 50 changes before reading', async () => {
    const { prisma } = fakeDb()
    const caller = createCaller(context(prisma))
    await expect(caller.appearance.themes.remove({ id: '1 OR 1=1' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    await expect(
      caller.appearance.changes({ ids: Array.from({ length: 51 }, () => randomUUID()) }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      caller.appearance.revert({
        changeId: randomUUID(),
        force: true,
        userId: randomUUID(),
      } as never),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('lowercases only whole #RRGGBB strings', () => {
    expect(
      lowercaseHexes({ a: '#ABCDEF', b: ['#A1B2C3', 'ABCDEF'], c: 'Golos', d: 3, e: null }),
    ).toEqual({ a: '#abcdef', b: ['#a1b2c3', 'ABCDEF'], c: 'Golos', d: 3, e: null })
  })
})
