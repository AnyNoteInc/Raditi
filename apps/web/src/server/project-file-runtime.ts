import 'server-only'

import { markProjectFileReady, ownedProjectFile, prisma, projectFileUpload } from '@repo/db'
import { throttledLogger } from '@repo/observability'

import { admitProjectFileUpload } from './avatar-upload-limit'
import { cabinetMutation, chatStorage } from './cabinet-runtime'
import type { ProjectFileDependencies } from './project-file'

/** The files of the context of projects (docs/plan/84-projects.md, ПР8): raditi-inbox of the chats. */
export const projectFileDependencies: ProjectFileDependencies = {
  ...cabinetMutation,
  admitUpload: (userId) => admitProjectFileUpload(prisma, userId),
  findUpload: (id, userId) => projectFileUpload(prisma, { id, userId }),
  markReady: (input) => markProjectFileReady(prisma, input),
  findDownload: (id, userId) => ownedProjectFile(prisma, { id, userId }),
  storage: chatStorage,
  onFailure: throttledLogger((line) => console.error(`[project-files] ${line}`)),
}
