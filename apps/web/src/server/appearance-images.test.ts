import { appearanceImagesLimit, appearanceRefusalTexts } from '@repo/domain/appearance'
import type { ObjectStorage } from '@repo/domain'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  appearanceImageUrl,
  getAppearanceImage,
  MAX_APPEARANCE_IMAGE_REQUEST_BYTES,
  uploadAppearanceImage,
  type AppearanceImageDependencies,
  type StoredAppearanceImage,
} from './appearance-images'

const ORIGIN = 'http://localhost:3000'
const USER_ID = '019f1a21-1800-7f00-8abc-111111111111'
const OTHER_USER_ID = '019f1a21-1800-7f00-8abc-222222222222'
const IMAGE_ID = 'b3b10e47-9674-4b1c-bb23-9349218db1d6'
const KEY = `appearance/${USER_ID}/${IMAGE_ID}.webp`
let imageBytes: Uint8Array

beforeAll(async () => {
  imageBytes = new Uint8Array(
    await sharp({ create: { width: 16, height: 8, channels: 3, background: '#2a6f97' } })
      .png()
      .toBuffer(),
  )
})

function setup() {
  const objects = new Map<string, Uint8Array>()
  const rows = new Map<string, { userId: string; storageKey: string }>()
  const put = vi.fn(async (_bucket: string, key: string, bytes: Uint8Array) => {
    objects.set(key, bytes)
  })
  const remove = vi.fn(async (_bucket: string, key: string) => {
    objects.delete(key)
  })
  const get = vi.fn(async (_bucket: string, key: string) => {
    const bytes = objects.get(key)
    return bytes
      ? (async function* () {
          yield bytes
        })()
      : null
  })
  const storage = { put, delete: remove, get } as unknown as ObjectStorage
  const deps: AppearanceImageDependencies = {
    appOrigin: () => ORIGIN,
    getSession: vi.fn(async () => ({ user: { id: USER_ID } })),
    hasRequiredConsents: vi.fn(async () => true),
    admitUpload: vi.fn(async () => true),
    countImages: vi.fn(
      async (userId: string) => [...rows.values()].filter((row) => row.userId === userId).length,
    ),
    insertImage: vi.fn(async (input): Promise<StoredAppearanceImage> => {
      rows.set(input.id, {
        userId: input.userId,
        storageKey: `appearance/${input.userId}/${input.id}.webp`,
      })
      return {
        id: input.id,
        width: input.width,
        height: input.height,
        swatches: input.swatches,
        average: input.average,
        createdAt: new Date('2026-11-30T12:00:00Z'),
      }
    }),
    findImage: vi.fn(async (userId: string, imageId: string) => {
      const row = rows.get(imageId)
      return row && row.userId === userId ? { storageKey: row.storageKey } : null
    }),
    storage: () => storage,
    onFailure: vi.fn(),
  }
  return { deps, objects, rows, put, remove, get }
}

function upload(headers: Record<string, string> = {}, extra?: (form: FormData) => void) {
  const form = new FormData()
  form.set(
    'file',
    new File([imageBytes as Uint8Array<ArrayBuffer>], 'photo.png', { type: 'image/png' }),
  )
  extra?.(form)
  return new Request(`${ORIGIN}/api/appearance/images`, {
    method: 'POST',
    headers: { origin: ORIGIN, ...headers },
    body: form,
  })
}

const read = (userId = USER_ID, file = `${IMAGE_ID}.webp`, headers: Record<string, string> = {}) =>
  [
    new Request(`${ORIGIN}${appearanceImageUrl(userId, file.slice(0, -5))}`, { headers }),
    { userId, file },
  ] as const

describe('uploadAppearanceImage', () => {
  it('stores the WebP under the user, records the row and answers with its colours', async () => {
    const state = setup()
    const response = await uploadAppearanceImage(upload(), state.deps)
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json()
    expect(body).toMatchObject({ width: 16, height: 8, createdAt: '2026-11-30T12:00:00.000Z' })
    expect(body.url).toBe(appearanceImageUrl(USER_ID, body.id))
    expect(body.url).toMatch(/^\/api\/appearance\/images\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/)
    expect(body.swatches.length).toBeGreaterThan(0)
    expect(body.average).toMatch(/^#[0-9a-f]{6}$/)

    const key = `appearance/${USER_ID}/${body.id}.webp`
    expect(state.put).toHaveBeenCalledWith('artifacts', key, expect.any(Uint8Array), {
      contentType: 'image/webp',
      sizeBytes: state.objects.get(key)?.byteLength,
    })
    expect(state.deps.insertImage).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        id: body.id,
        width: 16,
        height: 8,
        bytes: state.objects.get(key)?.byteLength,
      }),
    )
    expect((await sharp(state.objects.get(key)).metadata()).format).toBe('webp')
  })

  it('requires a session before anything else', async () => {
    const state = setup()
    state.deps.getSession = vi.fn(async () => null)
    const request = upload()
    const response = await uploadAppearanceImage(request, state.deps)
    expect(response.status).toBe(401)
    expect((await response.json()).message).toMatch(/^Войдите в аккаунт/)
    expect(request.bodyUsed).toBe(false)
    expect(state.deps.admitUpload).not.toHaveBeenCalled()
    expect(state.put).not.toHaveBeenCalled()
  })

  it('rejects cross-origin and missing-origin uploads unread', async () => {
    const state = setup()
    for (const origin of [
      'https://foreign.example',
      'null',
      'http://localhost:3000.evil.example',
    ]) {
      const request = upload({ origin })
      expect((await uploadAppearanceImage(request, state.deps)).status).toBe(403)
      expect(request.bodyUsed).toBe(false)
    }
    const bare = new Request(`${ORIGIN}/api/appearance/images`, { method: 'POST', body: 'x' })
    expect((await uploadAppearanceImage(bare, state.deps)).status).toBe(403)
    expect(state.deps.hasRequiredConsents).not.toHaveBeenCalled()
    expect(state.deps.admitUpload).not.toHaveBeenCalled()
    expect(state.put).not.toHaveBeenCalled()
  })

  it('requires the current mandatory consents (152-FZ)', async () => {
    const state = setup()
    state.deps.hasRequiredConsents = vi.fn(async () => false)
    const request = upload()
    const response = await uploadAppearanceImage(request, state.deps)
    expect(response.status).toBe(428)
    expect(await response.json()).toEqual({
      message: 'Примите обновлённые документы, чтобы продолжить',
    })
    expect(request.bodyUsed).toBe(false)
    expect(state.deps.admitUpload).not.toHaveBeenCalled()
    expect(state.put).not.toHaveBeenCalled()
  })

  it('refuses over the rate limit before reading the body', async () => {
    const state = setup()
    state.deps.admitUpload = vi.fn(async () => false)
    const request = upload()
    const response = await uploadAppearanceImage(request, state.deps)
    expect(response.status).toBe(429)
    expect((await response.json()).message).toBe(
      'Вы слишком часто загружаете картинки. Попробуйте позже.',
    )
    expect(request.bodyUsed).toBe(false)
    expect(state.put).not.toHaveBeenCalled()
  })

  it('refuses a thirteenth picture before reading the body', async () => {
    const state = setup()
    state.deps.countImages = vi.fn(async () => 12)
    const request = upload()
    const response = await uploadAppearanceImage(request, state.deps)
    expect(response.status).toBe(409)
    expect((await response.json()).message).toBe(appearanceRefusalTexts.APPEARANCE_IMAGES_LIMIT)
    expect(request.bodyUsed).toBe(false)
    expect(state.put).not.toHaveBeenCalled()
  })

  it('removes the object when the row is refused under the lock', async () => {
    const state = setup()
    state.deps.insertImage = vi.fn(async () => {
      throw appearanceImagesLimit()
    })
    const response = await uploadAppearanceImage(upload(), state.deps)
    expect(response.status).toBe(409)
    expect((await response.json()).message).toBe(appearanceRefusalTexts.APPEARANCE_IMAGES_LIMIT)
    expect(state.put).toHaveBeenCalledOnce()
    expect(state.remove).toHaveBeenCalledWith('artifacts', state.put.mock.calls[0]?.[1])
    expect(state.objects.size).toBe(0)
  })

  it('keeps the object when the insert committed but the answer was lost', async () => {
    const state = setup()
    const insert = state.deps.insertImage
    state.deps.insertImage = vi.fn(async (input) => {
      await insert(input)
      throw new Error('connection reset')
    })
    const response = await uploadAppearanceImage(upload(), state.deps)
    expect(response.status).toBe(503)
    expect(state.remove).not.toHaveBeenCalled()
    expect(state.objects.size).toBe(1)
    expect(state.deps.onFailure).toHaveBeenCalled()
  })

  it('removes the object when the insert failed for real', async () => {
    const state = setup()
    state.deps.insertImage = vi.fn(async () => {
      throw new Error('database down')
    })
    const response = await uploadAppearanceImage(upload(), state.deps)
    expect(response.status).toBe(503)
    expect((await response.json()).message).toBe(
      'Не удалось сохранить картинку. Попробуйте ещё раз.',
    )
    expect(state.objects.size).toBe(0)
  })

  it('refuses bodies over the limit, extra fields, other formats and non-multipart', async () => {
    const state = setup()
    const huge = new Request(`${ORIGIN}/api/appearance/images`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        'content-type': 'multipart/form-data; boundary=x',
        'content-length': String(MAX_APPEARANCE_IMAGE_REQUEST_BYTES + 1),
      },
      body: 'x',
    })
    expect((await uploadAppearanceImage(huge, state.deps)).status).toBe(413)

    expect(
      (
        await uploadAppearanceImage(
          upload({}, (form) => form.set('other', 'x')),
          state.deps,
        )
      ).status,
    ).toBe(400)

    const svg = new FormData()
    svg.set('file', new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }))
    const svgRequest = new Request(`${ORIGIN}/api/appearance/images`, {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: svg,
    })
    expect((await uploadAppearanceImage(svgRequest, state.deps)).status).toBe(415)

    const json = new Request(`${ORIGIN}/api/appearance/images`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: '{}',
    })
    expect((await uploadAppearanceImage(json, state.deps)).status).toBe(415)
    expect(state.put).not.toHaveBeenCalled()
  })
})

describe('getAppearanceImage', () => {
  function stored() {
    const state = setup()
    state.rows.set(IMAGE_ID, { userId: USER_ID, storageKey: KEY })
    state.objects.set(KEY, imageBytes)
    return state
  }

  it('serves the owner the picture privately, for a year, to this site only', async () => {
    const state = stored()
    const response = await getAppearanceImage(...read(), state.deps)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('etag')).toBe(`"${IMAGE_ID}"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(imageBytes)

    const again = await getAppearanceImage(
      ...read(USER_ID, `${IMAGE_ID}.webp`, { 'if-none-match': `W/"${IMAGE_ID}"` }),
      state.deps,
    )
    expect(again.status).toBe(304)
  })

  it('answers 404 to another user, no session, a removed row and a malformed address', async () => {
    const state = stored()
    state.rows.set('c3b10e47-9674-4b1c-bb23-9349218db1d6', {
      userId: OTHER_USER_ID,
      storageKey: `appearance/${OTHER_USER_ID}/c3b10e47-9674-4b1c-bb23-9349218db1d6.webp`,
    })
    const cases: (readonly [Request, { userId: string; file: string }])[] = [
      read(OTHER_USER_ID, 'c3b10e47-9674-4b1c-bb23-9349218db1d6.webp'),
      read(USER_ID, 'c3b10e47-9674-4b1c-bb23-9349218db1d6.webp'),
      read(USER_ID, `${IMAGE_ID.toUpperCase()}.webp`),
      read(USER_ID, `${IMAGE_ID}.png`),
      read(USER_ID, '../../avatars/x.webp'),
      read('not-a-uuid', `${IMAGE_ID}.webp`),
    ]
    for (const [request, params] of cases)
      expect((await getAppearanceImage(request, params, state.deps)).status).toBe(404)

    state.deps.getSession = vi.fn(async () => null)
    expect((await getAppearanceImage(...read(), state.deps)).status).toBe(404)
    expect(state.get).not.toHaveBeenCalled()

    const gone = stored()
    gone.rows.clear()
    expect((await getAppearanceImage(...read(), gone.deps)).status).toBe(404)
    expect(gone.get).not.toHaveBeenCalled()
  })

  it('answers 404 when the object is missing and 503 when it is oversized', async () => {
    const state = stored()
    state.objects.delete(KEY)
    expect((await getAppearanceImage(...read(), state.deps)).status).toBe(404)

    state.objects.set(KEY, new Uint8Array(1_572_865))
    expect((await getAppearanceImage(...read(), state.deps)).status).toBe(503)
  })
})
