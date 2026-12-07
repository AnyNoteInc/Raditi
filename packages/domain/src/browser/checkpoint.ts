import { z } from 'zod'

import {
  feedObjectOf,
  type FeedObject,
  type FeedObjectKind,
  type FeedObjectStatus,
} from '../tasks/client-feed.ts'
import { browserSessionLimits } from './session.ts'

/**
 * What a task made on a site through its browser, and what the site said about it
 * (docs/plan/57-browser-tasks.md, Б22–Б24). Since plan 83 (БП9) a chat's browser has no site and
 * records no object: these are the shapes of the rows of the tasks before it, which are still read
 * (`browser_checkpoints`, the feed). The recording and the reads of the site went in plan 115, 1.4.
 */
export const browserCheckpointKinds = ['post'] as const
export type BrowserCheckpointKind = (typeof browserCheckpointKinds)[number]

export const browserCheckpointStates = ['seen', 'unverified', 'verified', 'missing'] as const
export type BrowserCheckpointState = (typeof browserCheckpointStates)[number]

/** Where an object stands on the site; `unknown` — a status the stack names otherwise. */
export const browserObjectStatuses = [
  'publish',
  'draft',
  'pending',
  'private',
  'future',
  'trash',
  'unknown',
] as const
export type BrowserObjectStatus = (typeof browserObjectStatuses)[number]

export const browserCheckpointLimits = Object.freeze({
  objectIdChars: 64,
  /** A title as the site keeps it; the feed shows fewer (`feedLimits.objectTitle`). */
  titleChars: 1000,
  /** Images or files one object holds, as counted. */
  attachments: 10_000,
})

/** An absolute http(s) address, one line, no credentials. */
const siteAddress = z
  .string()
  .max(browserSessionLimits.urlChars)
  .refine((text) => {
    if (/[\s\p{Cc}]/u.test(text)) return false
    try {
      const url = new URL(text)
      const web = url.protocol === 'https:' || url.protocol === 'http:'
      return web && url.username === '' && url.password === ''
    } catch {
      return false
    }
  }, 'expected an http(s) address')

/** The id of an object in its stack: a number of WordPress, a code of another. */
export const browserObjectIdSchema = z
  .string()
  .min(1)
  .max(browserCheckpointLimits.objectIdChars)
  .regex(/^[A-Za-z0-9_-]+$/)

/** What the editor shows: which object, and the address that opens its editor again. */
export const browserCheckpointRefSchema = z.strictObject({
  kind: z.enum(browserCheckpointKinds),
  objectId: browserObjectIdSchema,
  editUrl: siteAddress,
})
export type BrowserCheckpointRef = z.infer<typeof browserCheckpointRefSchema>

const count = z.number().int().min(0).max(browserCheckpointLimits.attachments)

/** The object as a trusted read of the site found it (`browser_checkpoints.verified`). */
export const browserVerifiedObjectSchema = z.strictObject({
  kind: z.enum(browserCheckpointKinds),
  objectId: browserObjectIdSchema,
  title: z.string().max(browserCheckpointLimits.titleChars),
  status: z.enum(browserObjectStatuses),
  /** Its public address; absent — the site gives none (a draft may have none). */
  url: siteAddress.optional(),
  editUrl: siteAddress,
  /** Images in its content, files attached to it, whether it has a featured image. */
  images: count,
  files: count,
  featuredImage: z.boolean(),
})
export type BrowserVerifiedObject = z.infer<typeof browserVerifiedObjectSchema>

/** The feed's word for a status the site gave (`feedObjectStatuses`). */
const FEED_STATUS: Readonly<Record<BrowserObjectStatus, FeedObjectStatus>> = Object.freeze({
  publish: 'published',
  future: 'scheduled',
  draft: 'draft',
  pending: 'pending',
  private: 'private',
  trash: 'trashed',
  unknown: 'unconfirmed',
})
const FEED_KIND: Readonly<Record<BrowserCheckpointKind, FeedObjectKind>> = Object.freeze({
  post: 'post',
})

/**
 * The feed's object of a checkpoint after the last check (`feed.result.objects`,
 * `feed.cancelled.objects`, Б23, Б24): what the site confirmed — kind, title, status, links, no id
 * and nothing of its content —, or that it did not (`unconfirmed`) or the object is gone
 * (`missing`). A checkpoint the task only looked at (`seen`, nothing saved) is none at all.
 */
export function browserFeedObjectOf(checkpoint: {
  ref: BrowserCheckpointRef
  state: BrowserCheckpointState
  verified: BrowserVerifiedObject | null
}): FeedObject | null {
  const { ref, state, verified } = checkpoint
  if (state === 'seen') return null
  if (state === 'verified' && verified !== null)
    return feedObjectOf({
      kind: FEED_KIND[verified.kind],
      status: FEED_STATUS[verified.status],
      title: verified.title,
      url: verified.url ?? null,
      editUrl: verified.editUrl,
    })
  // `verified` without what was found is not trusted: the object stays unconfirmed.
  return state === 'missing'
    ? feedObjectOf({ kind: FEED_KIND[ref.kind], status: 'missing', title: null })
    : feedObjectOf({
        kind: FEED_KIND[ref.kind],
        status: 'unconfirmed',
        title: null,
        editUrl: ref.editUrl,
      })
}
