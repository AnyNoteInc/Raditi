import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'

import {
  artifactsOfTurn,
  chatArtifactAccess,
  docVersionMarkdown,
  taskAttachment,
  type PrismaClient,
} from '@repo/db'
import {
  agentMailLimits,
  attachmentFileName,
  attachmentKey,
  badRequest,
  chatFileKey,
  feedFilePayloadSchema,
  fileSignatureMatches,
  looksLikeSecret,
  mailAttachmentNameSchema,
  mailAttachmentType,
  secretInContent,
  tokenReasonOf,
  turnInboxPath,
  type MailAttachmentRequest,
  type ObjectStorage,
} from '@repo/domain'
import { artifactExportFileName } from '@repo/domain/artifacts'
import type { MailAttachment } from '@repo/mail'
import { z } from 'zod'

export interface MailFileDeps {
  db: Pick<
    PrismaClient,
    | 'attachment'
    | 'task'
    | 'taskEvent'
    | 'taskTurn'
    | 'artifact'
    | 'artifactChat'
    | 'artifactOp'
    | 'artifactVersion'
    | '$queryRaw'
  >
  storage: Pick<ObjectStorage, 'get'>
}

// Outbox and queue carry only references to checked files. Neither a storage key nor a URL
// can be supplied by the caller. The digest pins exactly what passed the turn's checks.
const referenceSchema = z.strictObject({
  source: z.union([
    z.strictObject({ attachmentId: z.uuid() }),
    z.strictObject({ fileId: z.uuid() }),
    z.strictObject({ documentId: z.uuid(), version: z.int().positive() }),
  ]),
  name: mailAttachmentNameSchema,
  sizeBytes: z.int().positive().max(agentMailLimits.attachmentBytes),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})
type Reference = z.infer<typeof referenceSchema>
type FileInfo = Omit<Reference, 'sha256'>

export const queuedMailAttachmentsSchema = z.strictObject({
  taskId: z.uuid(),
  workspaceId: z.uuid(),
  turn: z.int().positive(),
  files: z
    .array(referenceSchema)
    .min(1)
    .max(agentMailLimits.attachments)
    .refine(
      (files) =>
        files.reduce((sum, file) => sum + file.sizeBytes, 0) <= agentMailLimits.attachmentBytes,
    ),
})
export type QueuedMailAttachments = z.infer<typeof queuedMailAttachmentsSchema>
type Scope = Pick<QueuedMailAttachments, 'taskId' | 'workspaceId' | 'turn'>
interface Turn extends Scope {
  inboxPaths: readonly string[]
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

// A client cancellation can win settlement even after the executor completed the turn.
async function canSend(db: MailFileDeps['db'], scope: Scope, to?: string) {
  const row = await db.taskTurn.findFirst({
    where: {
      taskId: scope.taskId,
      turnNo: scope.turn,
      status: 'completed',
      undoneAt: null,
      rejectedAt: null,
      task: {
        workspaceId: scope.workspaceId,
        deletedAt: null,
        status: { not: 'cancelled' },
        ...(to ? { createdBy: { email: to, emailVerified: true } } : {}),
      },
    },
    select: { id: true },
  })
  return !!row
}

async function inboxFile(db: MailFileDeps['db'], { taskId, workspaceId }: Scope, id: string) {
  const row = await taskAttachment(db, { taskId, id })
  if (!row || row.workspaceId !== workspaceId || row.s3Key !== attachmentKey(workspaceId, row.id))
    return null
  if (mailAttachmentType(row.fileName)?.mime !== row.contentType) return null
  return row
}

/** Resolve names only against files actually delivered to this chat. Never fall back to an
 * older copy if a file of this turn was refused or taken by a page or an artifact. */
async function resolveFile(
  db: MailFileDeps['db'],
  scope: Turn,
  request: MailAttachmentRequest,
  changes: Awaited<ReturnType<typeof artifactsOfTurn>>,
): Promise<FileInfo | null> {
  const { taskId, workspaceId } = scope
  if ('attachmentId' in request) {
    const row = await inboxFile(db, scope, request.attachmentId)
    if (!row) return null
    const path = turnInboxPath(row.id, row.fileName)
    if (!path || !scope.inboxPaths.includes(path)) return null
    return { source: { attachmentId: row.id }, name: row.fileName, sizeBytes: row.sizeBytes }
  }
  if ('documentId' in request) {
    const documentId = request.documentId.toLowerCase()
    const change = changes.find((item) => item.artifactId === documentId)
    if (change?.refused) return null
    const access = await chatArtifactAccess(db, { taskId, artifactId: documentId })
    if (!access?.linked) return null
    const doc = await db.artifact.findFirst({
      where: { id: documentId, workspaceId, kind: 'document', deletedAt: null, takenDownAt: null },
      select: {
        title: true,
        currentVersion: true,
        content: {
          select: {
            versionNo: true,
            markdown: true,
            version: { select: { taskId: true, turnNo: true } },
          },
        },
      },
    })
    if (!doc?.content || doc.content.versionNo !== doc.currentVersion) return null
    // Do not attach an old version if this turn's edit failed to save.
    if (
      change &&
      (doc.content.version.taskId !== taskId || doc.content.version.turnNo !== scope.turn)
    )
      return null
    const name = attachmentFileName(artifactExportFileName(doc.title, 'md'))
    if (!name) return null
    return {
      source: { documentId, version: doc.currentVersion },
      name,
      sizeBytes: Buffer.byteLength(doc.content.markdown),
    }
  }
  const current = 'file' in request
  const name = current ? request.file : request.previousFile
  const rows = await db.taskEvent.findMany({
    where: {
      taskId,
      clientVisible: true,
      type: 'feed.file',
      turn: {
        taskId,
        turnNo: current ? scope.turn : { lt: scope.turn },
        undoneAt: null,
        rejectedAt: null,
        status: 'completed',
      },
      payload: { path: ['name'], equals: name },
    },
    select: { payload: true },
    take: 2,
  })
  // If the same name occurred in several earlier turns, the intended file is ambiguous.
  if (rows.length !== 1) return null
  const parsed = feedFilePayloadSchema.safeParse(rows[0]?.payload)
  if (!parsed.success || parsed.data.name !== name) return null
  return { source: { fileId: parsed.data.fileId }, name, sizeBytes: parsed.data.sizeBytes }
}

async function readFile(
  { db, storage }: MailFileDeps,
  { workspaceId, taskId }: Scope,
  { source, sizeBytes }: FileInfo,
): Promise<Buffer | null> {
  if ('documentId' in source) {
    const markdown = await docVersionMarkdown(db, { workspaceId, ...source })
    return markdown !== null && Buffer.byteLength(markdown) === sizeBytes
      ? Buffer.from(markdown)
      : null
  }
  const stream =
    'attachmentId' in source
      ? await storage.get('inbox', attachmentKey(workspaceId, source.attachmentId))
      : await storage.get('artifacts', chatFileKey(taskId, source.fileId))
  if (!stream) return null
  const bytes = Buffer.alloc(sizeBytes)
  let offset = 0
  for await (const chunk of stream) {
    if (offset + chunk.byteLength > sizeBytes) return null
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return offset === sizeBytes ? bytes : null
}

/** Called before enqueue, while the secrets of the turn can still be checked. */
export async function prepareMailAttachments(
  deps: MailFileDeps,
  scope: Turn,
  requests: readonly MailAttachmentRequest[],
  refusesText: (text: string) => 'turn_key' | 'client_value' | null,
): Promise<QueuedMailAttachments | 'attachment' | 'attachment_size' | 'secret' | 'failed'> {
  if (!(await canSend(deps.db, scope))) return 'failed'
  const changes = requests.some((request) => 'documentId' in request)
    ? await artifactsOfTurn(deps.db, scope.taskId, scope.turn)
    : []
  const files: Reference[] = []
  let remaining = agentMailLimits.attachmentBytes
  for (const request of requests) {
    const file = await resolveFile(deps.db, scope, request, changes)
    if (!file || file.sizeBytes < 1 || !mailAttachmentNameSchema.safeParse(file.name).success)
      return 'attachment'
    if (file.sizeBytes > remaining) return 'attachment_size'
    remaining -= file.sizeBytes
    if (refusesText(file.name) || looksLikeSecret(file.name) || tokenReasonOf(file.name))
      return 'secret'
    const type = mailAttachmentType(file.name)!
    const bytes = await readFile(deps, scope, file)
    if (!bytes || !fileSignatureMatches(type.signature, bytes)) return 'attachment'
    if (type.signature === 'text' && (bytes.includes(0) || !isUtf8(bytes))) return 'attachment'
    const text = bytes.toString('utf8')
    if (
      refusesText(text) ||
      (type.signature === 'text' ? secretInContent(text) : tokenReasonOf(text))
    )
      return 'secret'
    files.push({ ...file, sha256: digest(bytes) })
  }
  return { taskId: scope.taskId, workspaceId: scope.workspaceId, turn: scope.turn, files }
}

/** A retry reopens the same objects. A missing or changed attachment never turns into a
 * successful delivery of just the body. */
export async function loadMailAttachments(
  deps: Partial<MailFileDeps>,
  to: string,
  refs: QueuedMailAttachments,
): Promise<MailAttachment[]> {
  const { db, storage } = deps
  if (!db || !storage) throw new Error('Mail attachment storage is unavailable')
  if (!(await canSend(db, refs, to)))
    throw badRequest('Mail recipient or turn is no longer eligible')
  const attachments: MailAttachment[] = []
  for (const file of refs.files) {
    // Inbox objects are scoped to a workspace, not to a chat like chatFileKey.
    if ('attachmentId' in file.source) {
      const row = await inboxFile(db, refs, file.source.attachmentId)
      if (!row || row.fileName !== file.name || row.sizeBytes !== file.sizeBytes)
        throw badRequest('Mail upload is no longer accessible')
    }
    if ('documentId' in file.source) {
      const access = await chatArtifactAccess(db, {
        taskId: refs.taskId,
        artifactId: file.source.documentId,
      })
      if (!access?.linked) throw badRequest('Mail document is no longer accessible')
    }
    const content = await readFile({ db, storage }, refs, file)
    if (!content || digest(content) !== file.sha256)
      throw new Error('Mail attachment missing or changed')
    attachments.push({
      filename: file.name,
      contentType: mailAttachmentType(file.name)!.mime,
      content,
    })
  }
  return attachments
}
