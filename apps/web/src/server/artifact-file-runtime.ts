import 'server-only'

import { artifactFileUpload, markArtifactFileReady, prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'

import type { ArtifactFileDependencies } from './artifact-file'
import { cabinetMutation, chatStorage } from './cabinet-runtime'

/** The files of artifacts (docs/plan/88-artifacts.md, Ар12): the artifacts bucket. */
export const artifactFileDependencies: ArtifactFileDependencies = {
  ...cabinetMutation,
  findUpload: (id, userId) => artifactFileUpload(prisma, { id, userId }),
  markReady: (input) => markArtifactFileReady(prisma, input),
  storage: chatStorage,
  onFailure: throttledLogger((line) => console.error(`[artifact-files] ${line}`)),
}
