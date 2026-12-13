import type { QueueName } from '@repo/domain'
import { mailDataSchemas, type Mailer } from '@repo/mail'
import { z } from 'zod'

import {
  loadMailAttachments,
  queuedMailAttachmentsSchema,
  type MailFileDeps,
} from './mail-attachments.ts'

/** BullMQ queue (and outbox topic) that carries notifications; job name = notification type. */
export const NOTIFICATIONS_QUEUE = 'notifications' satisfies QueueName

export interface NotificationDeps extends Partial<MailFileDeps> {
  mailer: Mailer
}

export interface NotificationDefinition<P> {
  channel: 'email'
  payload: z.ZodType<P>
  deliver(payload: P, deps: NotificationDeps): Promise<void>
}

function defineNotification<P>(definition: NotificationDefinition<P>): NotificationDefinition<P> {
  return definition
}

const recipient = { to: z.email() }

export const notificationCatalog = {
  'auth.verify_email': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['verify-email'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'verify-email', to, data }),
  }),
  'auth.reset_password': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['reset-password'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'reset-password', to, data }),
  }),
  'auth.welcome': defineNotification({
    channel: 'email',
    payload: mailDataSchemas.welcome.extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'welcome', to, data }),
  }),
  // A tariff or a pack of credits is paid; `item` tells which, and each has its own fields.
  'billing.payment_succeeded': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['payment-succeeded'].and(z.object(recipient)),
    deliver: ({ to, ...data }, { mailer }) =>
      mailer.sendMail({ kind: 'payment-succeeded', to, data }),
  }),
  // The notice the offer promises before every automatic charge.
  'billing.renewal_notice': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['renewal-notice'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'renewal-notice', to, data }),
  }),
  'billing.payment_failed': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['payment-failed'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'payment-failed', to, data }),
  }),
  // The agent of a chat waits for its client, who is not looking (docs/plan/75, ВВ9).
  'chat.waiting': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['chat-waiting'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) => mailer.sendMail({ kind: 'chat-waiting', to, data }),
  }),
  // A notice of an artifact (docs/plan/88-artifacts.md, Ар54): no title, no words of anyone.
  'artifact.notice': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['artifact-notice'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) =>
      mailer.sendMail({ kind: 'artifact-notice', to, data }),
  }),
  // An invitation to an artifact (docs/plan/88-artifacts.md, Ар35): to the address the owner typed.
  'artifact.invite': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['artifact-invite'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) =>
      mailer.sendMail({ kind: 'artifact-invite', to, data }),
  }),
  // A letter the agent composed at the client's request (docs/plan/107-agent-mail.md, Пч3): core
  // enqueues it only to the verified address of the chat's author, after its checks for secrets.
  'agent.letter': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['agent-letter'].extend({
      ...recipient,
      attachments: queuedMailAttachmentsSchema.optional(),
    }),
    deliver: async ({ to, attachments, ...data }, deps) => {
      const files = attachments ? await loadMailAttachments(deps, to, attachments) : undefined
      await deps.mailer.sendMail({
        kind: 'agent-letter',
        to,
        data,
        ...(files ? { attachments: files } : {}),
      })
    },
  }),
  'billing.subscription_ended': defineNotification({
    channel: 'email',
    payload: mailDataSchemas['subscription-ended'].extend(recipient),
    deliver: ({ to, ...data }, { mailer }) =>
      mailer.sendMail({ kind: 'subscription-ended', to, data }),
  }),
}

export type NotificationType = keyof typeof notificationCatalog
export const notificationTypes = Object.keys(notificationCatalog) as NotificationType[]

export type NotificationPayload<T extends NotificationType> =
  (typeof notificationCatalog)[T] extends NotificationDefinition<infer P> ? P : never
