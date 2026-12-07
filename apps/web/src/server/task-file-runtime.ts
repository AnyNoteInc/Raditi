import 'server-only'

import { prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'
import { canvasThumbFile, readArtifactExport, readChatImage, readTaskFile } from '@repo/trpc'

import type { ArtifactExportDependencies } from './artifact-export'
import { cabinetAccess, chatStorage } from './cabinet-runtime'
import type { CanvasThumbDependencies } from './canvas-thumb'
import type { TaskFileDependencies } from './task-file'
import type { TaskFileImageDependencies } from './task-file-image'

export const taskFileDependencies: TaskFileDependencies = {
  ...cabinetAccess,
  read: (input) => readTaskFile(prisma, chatStorage(), input),
  onFailure: throttledLogger((line) => console.error(`[chat] ${line}`)),
}

/** A picture of the chat a text document shows (docs/plan/67-agent-documents.md, Д5). */
export const taskFileImageDependencies: TaskFileImageDependencies = {
  ...cabinetAccess,
  read: (input) => readChatImage(prisma, chatStorage(), input),
  onFailure: taskFileDependencies.onFailure,
}

/** A thumbnail of a screen of a canvas (docs/plan/88-artifacts.md, §7.7, slice 88.15). */
export const canvasThumbDependencies: CanvasThumbDependencies = {
  ...cabinetAccess,
  read: (input) => canvasThumbFile(prisma, chatStorage(), input),
  onFailure: taskFileDependencies.onFailure,
}

/** «Скачать» of an artifact: a PDF, PPTX or PNG (docs/plan/88-artifacts.md, §7.13). */
export const artifactExportDependencies: ArtifactExportDependencies = {
  ...cabinetAccess,
  read: (input) => readArtifactExport(prisma, chatStorage(), input),
  onFailure: taskFileDependencies.onFailure,
}
