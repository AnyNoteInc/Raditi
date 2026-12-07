import 'server-only'

import { appearanceImageOwned, insertAppearanceImage, prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'

import type { AppearanceImageDependencies } from './appearance-images'
import { admitAppearanceImageUpload } from './avatar-upload-limit'
import { accountStorage, cabinetMutation } from './cabinet-runtime'

export const appearanceImageDependencies: AppearanceImageDependencies = {
  ...cabinetMutation,
  admitUpload: (userId) => admitAppearanceImageUpload(prisma, userId),
  countImages: (userId) => prisma.appearanceImage.count({ where: { userId } }),
  insertImage: (input) => insertAppearanceImage(prisma, input),
  findImage: (userId, imageId) => appearanceImageOwned(prisma, { userId, imageId }),
  storage: accountStorage,
  // The cause of a 503 is logged once per operation and minute: a broken bucket cannot flood.
  onFailure: throttledLogger((line) => console.error(`[appearance-images] ${line}`)),
}
