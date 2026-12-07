import 'server-only'

import { prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'
import { readTaskScreenshot } from '@repo/trpc'

import { cabinetAccess, chatStorage } from './cabinet-runtime'
import type { TaskScreenshotDependencies } from './task-screenshot'

export const taskScreenshotDependencies: TaskScreenshotDependencies = {
  ...cabinetAccess,
  read: (input) => readTaskScreenshot(prisma, chatStorage(), input),
  onFailure: throttledLogger((line) => console.error(`[chat] ${line}`)),
}
