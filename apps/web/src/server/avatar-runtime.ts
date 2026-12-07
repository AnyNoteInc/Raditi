import 'server-only'

import { prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'

import type { AvatarDependencies } from './avatar'
import { admitAvatarUpload } from './avatar-upload-limit'
import { accountStorage, cabinetMutation } from './cabinet-runtime'

export const avatarDependencies: AvatarDependencies = {
  ...cabinetMutation,
  admitUpload: (userId) => admitAvatarUpload(prisma, userId),
  getUserImage: (id) => prisma.user.findUnique({ where: { id }, select: { image: true } }),
  async setUserImage(id, previous, image) {
    // Auth has no cookie cache: the next session read sees this user image immediately.
    const changed = await prisma.user.updateMany({
      where: { id, image: previous },
      data: { image },
    })
    return changed.count === 1
  },
  storage: accountStorage,
  // The cause of a 503 is logged once per operation and minute: a broken bucket cannot flood.
  onFailure: throttledLogger((line) => console.error(`[avatar] ${line}`)),
}
