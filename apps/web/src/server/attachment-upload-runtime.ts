import 'server-only'

import { markAttachmentReady, prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'

import type { AttachmentUploadDependencies } from './attachment-upload'
import { admitAttachmentUpload } from './avatar-upload-limit'
import { cabinetMutation, chatStorage } from './cabinet-runtime'

export const attachmentUploadDependencies: AttachmentUploadDependencies = {
  ...cabinetMutation,
  admitUpload: (userId) => admitAttachmentUpload(prisma, userId),
  async findUpload(id, userId) {
    const row = await prisma.attachment.findFirst({
      where: { id, uploadedById: userId },
      select: {
        id: true,
        s3Key: true,
        contentType: true,
        sizeBytes: true,
        status: true,
        expiresAt: true,
      },
    })
    return row === null
      ? null
      : {
          id: row.id,
          key: row.s3Key,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes,
          status: row.status,
          expiresAt: row.expiresAt,
        }
  },
  markReady: (input) => markAttachmentReady(prisma, input),
  // The inbox client of the dialogs: files belong to dialogs, and where they are not set up
  // nothing could have announced one.
  storage: chatStorage,
  // The cause of a 503 is logged once per operation and minute: a broken bucket cannot flood.
  onFailure: throttledLogger((line) => console.error(`[attachments] ${line}`)),
}
