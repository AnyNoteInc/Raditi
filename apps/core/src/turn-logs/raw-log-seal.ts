import { Buffer } from 'node:buffer'
import { promisify } from 'node:util'
import { zstdCompress, zstdDecompressSync } from 'node:zlib'

import {
  badRequest,
  notFound,
  workspaceTransitKey,
  type ObjectStorage,
  type SecretStore,
} from '@repo/domain'
import { decryptPart, encryptPart, sha256 } from '@repo/snapshots'
import { z } from 'zod'

import type { RawLogSegment } from './raw-log-lines.ts'

// A segment of the raw output of a turn in raditi-logs (docs/plan/101-harness-reliability.md, К2,
// ОН19), sealed as the snapshots of turns are (spec §8): one 256-bit data key from Vault Transit
// `ws-<workspaceId>` a segment, each part zstd-compressed and then AES-256-GCM with its own IV and
// tag, the AAD binding the part to every field of its manifest; the plain key lives in memory only
// and is zeroed after use, S3 keeps the wrapped key. Objects under the prefix of the segment:
// `stdout.jsonl.zst.enc`, `stderr.log.zst.enc`, and `manifest.json` last — a segment exists only
// with its manifest.

export const RAW_LOG_SCHEMA_VERSION = 1

/** On the thread pool: a segment of 4 MiB never blocks the event loop of core. */
const compress = promisify(zstdCompress)
export const rawLogPartNames = ['stdout', 'stderr'] as const
export type RawLogPartName = (typeof rawLogPartNames)[number]

export const rawLogPartFiles: Record<RawLogPartName, string> = {
  stdout: 'stdout.jsonl.zst.enc',
  stderr: 'stderr.log.zst.enc',
}
export const RAW_LOG_MANIFEST = 'manifest.json'
/** Every object of a segment: what the sweep deletes. */
export const rawLogObjectKeys = (prefix: string): string[] => [
  ...rawLogPartNames.map((name) => `${prefix}${rawLogPartFiles[name]}`),
  `${prefix}${RAW_LOG_MANIFEST}`,
]

/** What a reader takes in at most: a part is never more than a segment of 40 MiB of output. */
const MAX_PART_BYTES = 48 * 1024 * 1024
const MAX_PLAIN_BYTES = 48 * 1024 * 1024
const MAX_MANIFEST_BYTES = 64 * 1024

const hex = (length: number) => z.string().regex(new RegExp(`^[0-9a-f]{${length}}$`))
const uuid = z.uuid()
const count = z.number().int().min(0).max(2_147_483_647)

const partSchema = z.strictObject({
  sha256: hex(64),
  /** Sealed bytes; AES-GCM adds no padding. */
  sizeBytes: count,
  /** Bytes before compression. */
  plainBytes: count,
  iv: hex(24),
  tag: hex(32),
})

export const rawLogManifestSchema = z.strictObject({
  schemaVersion: z.literal(RAW_LOG_SCHEMA_VERSION),
  workspaceId: uuid,
  taskId: uuid,
  turnNo: count.min(1),
  epoch: count,
  seq: count,
  logId: uuid,
  createdAt: z.iso.datetime(),
  keyId: z.string().min(1).max(128),
  wrappedKey: z.string().min(1).max(4096),
  compression: z.literal('zstd'),
  stdoutLines: count,
  /** The last segment of its attempt reached the attempt's limit. */
  truncated: z.boolean(),
  parts: z.strictObject({ stdout: partSchema, stderr: partSchema }),
})
export type RawLogManifest = z.infer<typeof rawLogManifestSchema>

export interface RawLogIdentity {
  workspaceId: string
  taskId: string
  turnNo: number
  epoch: number
  seq: number
  logId: string
  /** ISO time of the row: bound into the AAD. */
  createdAt: string
}

/** Binds a part to every field of its segment, as snapshotAad binds a snapshot's. */
export function rawLogAad(identity: RawLogIdentity, part: RawLogPartName): Uint8Array {
  return Buffer.from(
    JSON.stringify([
      'turn-raw-log',
      RAW_LOG_SCHEMA_VERSION,
      identity.workspaceId,
      identity.taskId,
      identity.turnNo,
      identity.epoch,
      identity.seq,
      identity.logId,
      identity.createdAt,
      part,
    ]),
  )
}

const plainOf = (segment: RawLogSegment): Record<RawLogPartName, Buffer> => ({
  stdout: Buffer.from(segment.stdout.length === 0 ? '' : `${segment.stdout.join('\n')}\n`, 'utf8'),
  stderr: Buffer.from(segment.stderr, 'utf8'),
})

export interface SealedRawLog {
  manifest: RawLogManifest
  bodies: Record<RawLogPartName, Uint8Array>
}

/** Compresses and seals a segment with a fresh data key of the workspace; writes nothing. */
export async function sealRawLog(
  secrets: Pick<SecretStore, 'transitDataKey'>,
  identity: RawLogIdentity,
  segment: RawLogSegment,
  truncated: boolean,
): Promise<SealedRawLog> {
  const keyId = workspaceTransitKey(identity.workspaceId)
  const issued = await secrets.transitDataKey(keyId)
  const plain = plainOf(segment)
  try {
    const bodies = {} as Record<RawLogPartName, Uint8Array>
    const parts = {} as RawLogManifest['parts']
    for (const name of rawLogPartNames) {
      const compressed = await compress(plain[name])
      const sealed = encryptPart(compressed, issued.plaintext, rawLogAad(identity, name))
      bodies[name] = sealed.body
      parts[name] = {
        sha256: sha256(sealed.body),
        sizeBytes: sealed.body.byteLength,
        plainBytes: plain[name].byteLength,
        iv: sealed.iv,
        tag: sealed.tag,
      }
    }
    const manifest = rawLogManifestSchema.parse({
      schemaVersion: RAW_LOG_SCHEMA_VERSION,
      ...identity,
      keyId,
      wrappedKey: issued.ciphertext,
      compression: 'zstd',
      stdoutLines: segment.stdout.length,
      truncated,
      parts,
    })
    return { manifest, bodies }
  } finally {
    issued.plaintext.fill(0)
    plain.stdout.fill(0)
    plain.stderr.fill(0)
  }
}

/** Stores the parts, then the manifest; answers the bytes stored. */
export async function storeRawLog(
  storage: Pick<ObjectStorage, 'put'>,
  prefix: string,
  sealed: SealedRawLog,
): Promise<number> {
  let bytes = 0
  for (const name of rawLogPartNames) {
    const body = sealed.bodies[name]
    await storage.put('logs', `${prefix}${rawLogPartFiles[name]}`, body, {
      contentType: 'application/octet-stream',
      sizeBytes: body.byteLength,
    })
    bytes += body.byteLength
  }
  const manifest = Buffer.from(JSON.stringify(sealed.manifest), 'utf8')
  await storage.put('logs', `${prefix}${RAW_LOG_MANIFEST}`, manifest, {
    contentType: 'application/json',
    sizeBytes: manifest.byteLength,
  })
  return bytes + manifest.byteLength
}

async function readAll(
  storage: Pick<ObjectStorage, 'get'>,
  key: string,
  limit: number,
): Promise<Buffer> {
  const source = await storage.get('logs', key)
  if (!source) throw notFound('Raw log object not found')
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of source) {
    total += chunk.byteLength
    if (total > limit) throw badRequest('Raw log object is too large')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

export interface OpenedRawLog {
  manifest: RawLogManifest
  stdout: string
  stderr: string
}

/**
 * Reads a segment back for the operator: the manifest must name exactly the segment the row does,
 * each part its size and SHA-256 before the key is unwrapped (one Vault request), and GCM
 * authenticates every part before any text is returned.
 */
export async function openRawLog(
  storage: Pick<ObjectStorage, 'get'>,
  secrets: Pick<SecretStore, 'transitDecryptDataKey'>,
  prefix: string,
  expected: Omit<RawLogIdentity, 'createdAt'> & { createdAt?: string },
): Promise<OpenedRawLog> {
  let parsed: unknown
  try {
    parsed = JSON.parse(
      (await readAll(storage, `${prefix}${RAW_LOG_MANIFEST}`, MAX_MANIFEST_BYTES)).toString('utf8'),
    )
  } catch (error) {
    if (error instanceof SyntaxError) throw badRequest('Raw log manifest is not JSON')
    throw error
  }
  const checked = rawLogManifestSchema.safeParse(parsed)
  if (!checked.success) throw badRequest('Raw log manifest failed its schema')
  const manifest = checked.data
  for (const field of ['workspaceId', 'taskId', 'turnNo', 'epoch', 'seq', 'logId'] as const)
    if (manifest[field] !== expected[field]) throw badRequest('Raw log manifest names another log')
  // The time of the row, when the reader has it: the AAD binds it, and the row says what it is.
  if (expected.createdAt !== undefined && manifest.createdAt !== expected.createdAt)
    throw badRequest('Raw log manifest names another log')
  if (manifest.keyId !== workspaceTransitKey(manifest.workspaceId))
    throw badRequest('Raw log manifest names another key')
  const bodies = {} as Record<RawLogPartName, Buffer>
  for (const name of rawLogPartNames) {
    const body = await readAll(storage, `${prefix}${rawLogPartFiles[name]}`, MAX_PART_BYTES)
    const part = manifest.parts[name]
    if (body.byteLength !== part.sizeBytes || sha256(body) !== part.sha256)
      throw badRequest('Raw log part does not match its manifest')
    bodies[name] = body
  }
  const key = await secrets.transitDecryptDataKey(manifest.keyId, manifest.wrappedKey)
  try {
    const text = {} as Record<RawLogPartName, string>
    for (const name of rawLogPartNames) {
      const compressed = decryptPart(
        bodies[name],
        key,
        rawLogAad(manifest, name),
        manifest.parts[name].iv,
        manifest.parts[name].tag,
      )
      let plain: Buffer
      try {
        plain = zstdDecompressSync(compressed, { maxOutputLength: MAX_PLAIN_BYTES })
      } catch {
        throw badRequest('Raw log part does not decompress')
      }
      if (plain.byteLength !== manifest.parts[name].plainBytes)
        throw badRequest('Raw log part does not match its manifest')
      text[name] = plain.toString('utf8')
    }
    return { manifest, stdout: text.stdout, stderr: text.stderr }
  } finally {
    key.fill(0)
  }
}
