import 'server-only'

import { prisma } from '@repo/db'
import { throttledLogger } from '@repo/observability'
import { installSkillFromArchive } from '@repo/trpc'

import { admitSkillUpload } from './avatar-upload-limit'
import { cabinetMutation } from './cabinet-runtime'
import type { SkillUploadDependencies } from './skill-upload'
import { skillServices } from './skill-services'

/** «Добавить из файла» of the page «Навыки» (docs/plan/97-skills.md, Нв9). */
export const skillUploadDependencies: SkillUploadDependencies = {
  ...cabinetMutation,
  admitUpload: (userId) => admitSkillUpload(prisma, userId),
  install(input) {
    const services = skillServices()
    if (services === null) throw new Error('Skills are unavailable: the chat settings do not parse')
    return installSkillFromArchive(prisma, services, input)
  },
  onFailure: throttledLogger((line) => console.error(`[skills] ${line}`)),
}
