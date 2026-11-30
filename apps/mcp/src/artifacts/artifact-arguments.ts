import {
  artifactBatchSchema,
  artifactClaimArgumentsSchema,
  artifactCreateArgumentsSchema,
  artifactDeleteOpSchema,
  artifactEditOpSchema,
  artifactFilePutArgumentsSchema,
  artifactImportArgumentsSchema,
  artifactInsertOpSchema,
  artifactLayoutArgumentsSchema,
  artifactLimits,
  artifactListArgumentsSchema,
  artifactMoveOpSchema,
  artifactPropsOpSchema,
  artifactReadArgumentsSchema,
  artifactRenderArgumentsSchema,
  artifactReplaceOpSchema,
  artifactReplyArgumentsSchema,
  artifactSaveVersionArgumentsSchema,
  artifactTitleOpSchema,
  artifactTrashArgumentsSchema,
} from '@repo/domain/artifacts'
import { z } from 'zod'

/**
 * The tools `artifact_*` as the model sees them (docs/plan/101-harness-reliability.md, Б6, С3): the
 * domain's own schemas, field by field, with words for the model — the same keys, types and bounds,
 * so a call parses exactly as by the domain's. The request policy checks the domain's; the cabinet
 * shares them, so the words live here, not in the domain (pattern: memory-arguments.ts).
 */

const blockKey = 'A block id: 1–40 lower-case letters, digits and hyphens'
const ifRev = 'The rev of the block as you last read it; another one since — nothing changes'

export const artifactListToolArgumentsSchema = artifactListArgumentsSchema.extend({
  scope: artifactListArgumentsSchema.shape.scope.describe(
    'chat — made or edited here; project — of the chat’s project; mine — the client’s own; attached — attached to this chat',
  ),
  query: artifactListArgumentsSchema.shape.query.describe('Words of the title'),
})

export const artifactReadToolArgumentsSchema = artifactReadArgumentsSchema.extend({
  part: artifactReadArgumentsSchema.shape.part.describe(
    'outline — ids, kinds, rev and sizes, no text; blocks — the text (default)',
  ),
  from: artifactReadArgumentsSchema.shape.from.describe(
    'Where the answer said the next part starts',
  ),
  blocks: artifactReadArgumentsSchema.shape.blocks.describe('Only these block ids'),
  sinceSeq: artifactReadArgumentsSchema.shape.sinceSeq.describe(
    'Only the blocks changed after this seq of the artifact',
  ),
})

export const artifactCreateToolArgumentsSchema = artifactCreateArgumentsSchema.extend({
  title: artifactCreateArgumentsSchema.shape.title.describe('One line in the client’s language'),
  project: artifactCreateArgumentsSchema.shape.project.describe(
    'this_chat — into the chat’s project; null — the client’s own; leave out — as the chat is',
  ),
  view: artifactCreateArgumentsSchema.shape.view.describe('A document only: how it is shown'),
  skeleton: artifactCreateArgumentsSchema.shape.skeleton.describe(
    'A document only: each section by its id with its intent in one line; leave out otherwise',
  ),
})

const insertOp = artifactInsertOpSchema.extend({
  block: artifactInsertOpSchema.shape.block.describe(
    `${blockKey}; leave out — the server gives one`,
  ),
  after: artifactInsertOpSchema.shape.after.describe(
    'The block id this one goes after; null — the first place among its siblings',
  ),
  parent: artifactInsertOpSchema.shape.parent.describe(
    'The frame an html, style, script or note belongs to; leave out at the top level',
  ),
  content: artifactInsertOpSchema.shape.content.describe(
    'Markdown of a section, HTML, CSS or a note; leave out for a frame',
  ),
  props: artifactInsertOpSchema.shape.props.describe(
    'heading of a section, name of a frame, and the like; leave out when none',
  ),
  intent: artifactInsertOpSchema.shape.intent.describe('What the block will hold, one line'),
})
const replaceOp = artifactReplaceOpSchema.extend({
  ifRev: artifactReplaceOpSchema.shape.ifRev.describe(ifRev),
  content: artifactReplaceOpSchema.shape.content.describe('The whole new content of the block'),
})
const editOp = artifactEditOpSchema.extend({
  find: artifactEditOpSchema.shape.find.describe('An exact quote of the block, found once'),
})
const moveOp = artifactMoveOpSchema.extend({
  ifRev: artifactMoveOpSchema.shape.ifRev.describe(ifRev),
})
const deleteOp = artifactDeleteOpSchema.extend({
  ifRev: artifactDeleteOpSchema.shape.ifRev.describe(ifRev),
})

export const artifactEditToolArgumentsSchema = artifactBatchSchema.extend({
  opId: artifactBatchSchema.shape.opId.describe(
    'A new id for each batch: letters, digits, _ and -',
  ),
  ops: z
    .array(
      z.discriminatedUnion('op', [
        insertOp,
        replaceOp,
        editOp,
        moveOp,
        deleteOp,
        artifactPropsOpSchema,
        artifactTitleOpSchema,
      ]),
    )
    .min(1)
    .max(artifactLimits.batchJsonNodes)
    .describe(`Up to ${artifactLimits.batchOps} operations, applied in order`),
})

export const artifactClaimToolArgumentsSchema = artifactClaimArgumentsSchema.extend({
  intent: artifactClaimArgumentsSchema.shape.intent.describe(
    'What you are about to write, one line',
  ),
})

export const artifactSaveVersionToolArgumentsSchema = artifactSaveVersionArgumentsSchema

export const artifactFilePutToolArgumentsSchema = artifactFilePutArgumentsSchema.extend({
  file: artifactFilePutArgumentsSchema.shape.file.describe('The file name in the outbox'),
})

export const artifactImportToolArgumentsSchema = artifactImportArgumentsSchema.extend({
  file: artifactImportArgumentsSchema.shape.file.describe('The file name in the outbox'),
  artifactId: artifactImportArgumentsSchema.shape.artifactId.describe(
    'Replace the whole content of this artifact; leave out — a new one',
  ),
})

export const artifactLayoutToolArgumentsSchema = artifactLayoutArgumentsSchema.extend({
  frame: artifactLayoutArgumentsSchema.shape.frame.describe(
    'The block id of one screen or slide; leave out with frames — the only or the first one',
  ),
  frames: artifactLayoutArgumentsSchema.shape.frames.describe(
    'Several frames in one call: their block ids, or "all"; not with frame',
  ),
  detail: artifactLayoutArgumentsSchema.shape.detail.describe(
    'true — every finding, past the short report',
  ),
})

export const artifactRenderToolArgumentsSchema = artifactRenderArgumentsSchema.extend({
  frame: artifactRenderArgumentsSchema.shape.frame.describe(
    'The block id of a screen or a slide; leave out — the only or the first one',
  ),
  view: artifactRenderArgumentsSchema.shape.view.describe(
    'desktop — 1440 px, phone — 390 px; leave out — both',
  ),
})

export const artifactReplyToolArgumentsSchema = artifactReplyArgumentsSchema.extend({
  opId: artifactReplyArgumentsSchema.shape.opId.describe('A new UUID for each reply'),
  resolve: artifactReplyArgumentsSchema.shape.resolve.describe('true — close the note'),
})

export const artifactTrashToolArgumentsSchema = artifactTrashArgumentsSchema.extend({
  confirmedByClient: artifactTrashArgumentsSchema.shape.confirmedByClient.describe(
    'Only when the client asked for it in this message',
  ),
})
