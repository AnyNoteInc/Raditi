import 'server-only'

import { prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'
import { cabinetDocMarkdown } from '@repo/trpc'

import { cabinetAccess } from './cabinet-runtime'
import type { DocumentMarkdownDependencies } from './document-markdown'

export const documentMarkdownDependencies: DocumentMarkdownDependencies = {
  ...cabinetAccess,
  read: (input) => cabinetDocMarkdown(prisma, input),
  onFailure: throttledLogger((line) => console.error(`[documents] ${line}`)),
}
