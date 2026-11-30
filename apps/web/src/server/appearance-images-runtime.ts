import 'server-only'

import { getSessionFromHeaders } from '@repo/auth'
import { appearanceImageOwned, insertAppearanceImage, prisma } from '@repo/db'
import type { ObjectStorage } from '@repo/domain'
import { throttledLogger } from '@repo/observability'
import { createS3ObjectStorage } from '@repo/storage'
import { createCaller, createContext } from '@repo/trpc'

import { env } from '@/env'

import type { AppearanceImageDependencies } from './appearance-images'
import { admitAppearanceImageUpload } from './avatar-upload-limit'

let storage: ObjectStorage | undefined

export const appearanceImageDependencies: AppearanceImageDependencies = {
  appOrigin: () => env.web().appUrl,
  getSession: getSessionFromHeaders,
  async hasRequiredConsents(headers) {
    // The same answer the cabinet layout uses (lib/access.ts).
    const consents = await createCaller(await createContext({ headers })).consent.list()
    return consents.every((consent) => !consent.required || consent.accepted)
  },
  admitUpload: (userId) => admitAppearanceImageUpload(prisma, userId),
  countImages: (userId) => prisma.appearanceImage.count({ where: { userId } }),
  insertImage: (input) => insertAppearanceImage(prisma, input),
  findImage: (userId, imageId) => appearanceImageOwned(prisma, { userId, imageId }),
  storage: () => (storage ??= createS3ObjectStorage(env.storage())),
  // The cause of a 503 is logged once per operation and minute: a broken bucket cannot flood.
  onFailure: throttledLogger((line) => console.error(`[appearance-images] ${line}`)),
}
