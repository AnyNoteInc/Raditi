import { prisma } from '@repo/db'
import { handleTelegramTopicGone, handleTelegramUpdate } from '@repo/trpc'

import { env } from '@/env'
import { chatServices } from '@/server/chat-services'
import { handleTelegramIntake } from '@/server/telegram-intake'
import { telegramMedia } from '@/server/telegram-media'
import { withRouteMetrics, withWebhookMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The updates of the bot of the chat, posted by core (docs/plan/80-telegram.md). */
function post(request: Request): Promise<Response> {
  const telegram = env.telegram()
  return handleTelegramIntake(request, {
    secret: telegram?.webhookSecret ?? null,
    handle: async (update) => {
      const chat = chatServices()
      if (chat === null) throw new Error('Dialogs are not set up')
      return handleTelegramUpdate(
        { db: prisma, chat, appUrl: env.web().appUrl, media: telegram && telegramMedia(telegram) },
        update,
      )
    },
    topicGone: (place) => handleTelegramTopicGone({ db: prisma }, place),
  })
}

export const POST = withRouteMetrics('/api/webhooks/telegram', withWebhookMetrics('telegram', post))
