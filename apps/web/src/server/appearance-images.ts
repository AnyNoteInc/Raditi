import 'server-only'

import { randomUUID } from 'node:crypto'

import { DomainError, type ObjectStorage } from '@repo/domain'
import { appearanceLimits, appearanceRefusalTexts } from '@repo/domain/appearance'
import { z } from 'zod'

import {
  AppearanceImageError,
  BACKGROUND_CONTENT_TYPE,
  BACKGROUND_TOO_LARGE_MESSAGE,
  MAX_BACKGROUND_BYTES,
  MAX_STORED_BACKGROUND_BYTES,
  processBackgroundImage,
  type ProcessedBackground,
} from './appearance-image-processing'
import { readBodyWithin } from './body-limit'

// Pictures for the background of the cabinet (docs/plan/109-appearance.md, §E.8): the upload and
// the private read, on the model of server/avatar.ts. The rows live in `appearance_images`
// (@repo/db), the objects in `raditi-artifacts` under `appearance/<userId>/<imageId>.webp`.

// The file plus a small multipart envelope; a forged Content-Length cannot bypass this cap.
export const MAX_APPEARANCE_IMAGE_REQUEST_BYTES = MAX_BACKGROUND_BYTES + 64 * 1024
/** The text consentedProcedure of @repo/trpc answers with its code CONSENT_REQUIRED. */
const CONSENT_REQUIRED_MESSAGE = 'Примите обновлённые документы, чтобы продолжить'
const NOT_FOUND_MESSAGE = 'Картинка не найдена.'
const uuid = z.uuid()
const fileName = z.string().regex(/^[0-9a-f-]{36}\.webp$/)

/** The address of a picture: two lowercase uuids, as the ui checks it (§E.3). */
export const appearanceImageUrl = (userId: string, imageId: string) =>
  `/api/appearance/images/${userId}/${imageId}.webp`

/** The same key as `appearanceImageKey` of @repo/db; its CHECK refuses any other shape. */
const objectKey = (userId: string, imageId: string) => `appearance/${userId}/${imageId}.webp`

export interface StoredAppearanceImage {
  id: string
  width: number
  height: number
  swatches: string[]
  average: string
  createdAt: Date
}

export interface AppearanceImageDependencies {
  appOrigin: () => string
  getSession: (headers: Headers) => Promise<{ user: { id: string } } | null>
  /** Whether the user of these headers accepted the current required documents (152-FZ). */
  hasRequiredConsents: (headers: Headers) => Promise<boolean>
  /** Counts an upload attempt; false once the user has used up the limit of the window. */
  admitUpload: (userId: string) => Promise<boolean>
  /** Pictures the user has: a refusal before the body is read when there are 12 already. */
  countImages: (userId: string) => Promise<number>
  /** `insertAppearanceImage`: the limit of 12 under its advisory lock, a DomainError on refusal. */
  insertImage: (
    input: { userId: string; id: string } & Omit<ProcessedBackground, 'bytes'> & { bytes: number },
  ) => Promise<StoredAppearanceImage>
  /** A picture of this user, or null: not there or someone else's (never told apart). */
  findImage: (userId: string, imageId: string) => Promise<{ storageKey: string } | null>
  storage: () => ObjectStorage
  /** For the server log only: the cause never reaches the client. */
  onFailure?: (operation: string, error: unknown) => void
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/** The signed-in user; the upload must also come from a page of the app itself. */
async function signedIn(request: Request, deps: AppearanceImageDependencies): Promise<string> {
  const session = await deps.getSession(request.headers)
  if (!session)
    throw new AppearanceImageError(401, 'Войдите в аккаунт, чтобы загрузить картинку для фона.')
  if (!uuid.safeParse(session.user.id).success)
    throw new AppearanceImageError(401, 'Не удалось подтвердить аккаунт.')
  if (request.headers.get('origin') !== new URL(deps.appOrigin()).origin)
    throw new AppearanceImageError(403, 'Запрос отклонён. Обновите страницу и попробуйте снова.')
  return session.user.id
}

async function removeObject(deps: AppearanceImageDependencies, key: string): Promise<void> {
  try {
    await deps.storage().delete('artifacts', key)
  } catch (error) {
    deps.onFailure?.('appearance image object cleanup failed', error)
  }
}

async function uploadedFile(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data(?:;|$)/i.test(contentType))
    throw new AppearanceImageError(415, 'Загрузите картинку через форму выбора файла.')
  const body = await readBodyWithin(request, MAX_APPEARANCE_IMAGE_REQUEST_BYTES)
  if (!body) throw new AppearanceImageError(413, BACKGROUND_TOO_LARGE_MESSAGE)
  if (!request.body) throw new AppearanceImageError(400, 'Выберите файл картинки.')

  try {
    const form = await new Response(body, { headers: { 'content-type': contentType } }).formData()
    const fields = [...form.keys()]
    if (fields.length !== 1 || fields[0] !== 'file')
      throw new AppearanceImageError(400, 'Выберите один файл картинки.')
    return form.get('file')
  } catch (error) {
    if (error instanceof AppearanceImageError) throw error
    throw new AppearanceImageError(400, 'Не удалось прочитать загруженный файл.')
  }
}

function errorResponse(
  error: unknown,
  deps: AppearanceImageDependencies,
  operation: string,
  message: string,
): Response {
  if (error instanceof AppearanceImageError) return json({ message: error.message }, error.status)
  if (error instanceof DomainError && error.code in appearanceRefusalTexts)
    return json(
      { message: appearanceRefusalTexts[error.code as keyof typeof appearanceRefusalTexts] },
      error.httpStatus,
    )
  deps.onFailure?.(`${operation} failed`, error)
  return json({ message }, 503)
}

const imagesLimitError = () =>
  new AppearanceImageError(409, appearanceRefusalTexts.APPEARANCE_IMAGES_LIMIT)

async function storeImage(
  request: Request,
  userId: string,
  deps: AppearanceImageDependencies,
): Promise<Response> {
  // Twelve already: refused before 10 MiB are read and decoded. The insert checks it again.
  if ((await deps.countImages(userId)) >= appearanceLimits.images) throw imagesLimitError()
  const processed = await processBackgroundImage(await uploadedFile(request))

  const id = randomUUID()
  const key = objectKey(userId, id)
  try {
    await deps.storage().put('artifacts', key, processed.bytes, {
      contentType: BACKGROUND_CONTENT_TYPE,
      sizeBytes: processed.bytes.byteLength,
    })
  } catch (error) {
    await removeObject(deps, key)
    throw error
  }

  const { bytes, ...colours } = processed
  let row: StoredAppearanceImage
  try {
    row = await deps.insertImage({ userId, id, ...colours, bytes: bytes.byteLength })
  } catch (error) {
    if (error instanceof DomainError) {
      await removeObject(deps, key)
      throw error
    }
    // A connection can fail after PostgreSQL committed: keep the object of a saved row.
    if ((await deps.findImage(userId, id).catch(() => null)) === null) await removeObject(deps, key)
    throw error
  }
  return json(
    {
      id: row.id,
      url: appearanceImageUrl(userId, row.id),
      width: row.width,
      height: row.height,
      swatches: row.swatches,
      average: row.average,
      createdAt: row.createdAt.toISOString(),
    },
    201,
  )
}

// Users whose upload this process is handling: a parallel one is refused, not queued.
const uploading = new Set<string>()

/**
 * `POST /api/appearance/images`: session, Origin, consents, one upload at a time and 20 an hour,
 * all before the body is read.
 */
export async function uploadAppearanceImage(
  request: Request,
  deps: AppearanceImageDependencies,
): Promise<Response> {
  try {
    const userId = await signedIn(request, deps)
    if (!(await deps.hasRequiredConsents(request.headers)))
      throw new AppearanceImageError(428, CONSENT_REQUIRED_MESSAGE)
    if (uploading.has(userId))
      throw new AppearanceImageError(
        429,
        'Предыдущая картинка ещё загружается. Дождитесь завершения.',
      )
    uploading.add(userId)
    try {
      if (!(await deps.admitUpload(userId)))
        throw new AppearanceImageError(
          429,
          'Вы слишком часто загружаете картинки. Попробуйте позже.',
        )
      return await storeImage(request, userId, deps)
    } finally {
      uploading.delete(userId)
    }
  } catch (error) {
    return errorResponse(
      error,
      deps,
      'appearance image upload',
      'Не удалось сохранить картинку. Попробуйте ещё раз.',
    )
  }
}

/**
 * `GET /api/appearance/images/<userId>/<imageId>.webp`: only the owner, only a picture with its
 * row; anything else is 404, a missing session included — the address tells nothing.
 */
export async function getAppearanceImage(
  request: Request,
  params: { userId: string; file: string },
  deps: AppearanceImageDependencies,
): Promise<Response> {
  try {
    const session = await deps.getSession(request.headers)
    const imageId = params.file.slice(0, -'.webp'.length)
    if (
      !session ||
      !uuid.safeParse(params.userId).success ||
      !fileName.safeParse(params.file).success ||
      !uuid.safeParse(imageId).success ||
      session.user.id !== params.userId
    )
      throw new AppearanceImageError(404, NOT_FOUND_MESSAGE)
    const row = await deps.findImage(params.userId, imageId)
    if (!row || row.storageKey !== objectKey(params.userId, imageId))
      throw new AppearanceImageError(404, NOT_FOUND_MESSAGE)
    // The address names one picture, whose bytes never change.
    const cache = {
      'cache-control': 'private, max-age=31536000, immutable',
      etag: `"${imageId}"`,
    }
    if (request.headers.get('if-none-match')?.replace(/^W\//, '') === cache.etag)
      return new Response(null, { status: 304, headers: cache })
    const object = await deps.storage().get('artifacts', row.storageKey)
    if (!object) throw new AppearanceImageError(404, NOT_FOUND_MESSAGE)
    const chunks: Uint8Array[] = []
    let length = 0
    for await (const chunk of object) {
      length += chunk.byteLength
      if (length > MAX_STORED_BACKGROUND_BYTES)
        throw new Error('Stored background picture exceeds its size limit')
      chunks.push(chunk)
    }
    return new Response(Buffer.concat(chunks), {
      headers: {
        'content-type': BACKGROUND_CONTENT_TYPE,
        'content-length': String(length),
        'content-disposition': 'inline; filename="background.webp"',
        ...cache,
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
      },
    })
  } catch (error) {
    return errorResponse(error, deps, 'appearance image read', 'Не удалось загрузить картинку.')
  }
}
