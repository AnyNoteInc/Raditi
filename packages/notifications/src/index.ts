// Notifications: web and auth enqueue through the outbox, the orchestrator delivers.
export { NOTIFICATIONS_QUEUE, notificationCatalog, type NotificationPayload } from './catalog.ts'
export { deliverNotification } from './deliver.ts'
export {
  prepareMailAttachments,
  type MailFileDeps,
  type QueuedMailAttachments,
} from './mail-attachments.ts'
export { enqueueNotification, notify } from './enqueue.ts'
