import { artifactToolArgumentSchemas } from '@repo/domain/artifacts'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  artifactClaimToolArgumentsSchema,
  artifactCreateToolArgumentsSchema,
  artifactEditToolArgumentsSchema,
  artifactFilePutToolArgumentsSchema,
  artifactImportToolArgumentsSchema,
  artifactLayoutToolArgumentsSchema,
  artifactListToolArgumentsSchema,
  artifactReadToolArgumentsSchema,
  artifactRenderToolArgumentsSchema,
  artifactReplyToolArgumentsSchema,
  artifactSaveVersionToolArgumentsSchema,
  artifactTrashToolArgumentsSchema,
} from './artifact-arguments.ts'

const toolSchemas = {
  artifact_list: artifactListToolArgumentsSchema,
  artifact_read: artifactReadToolArgumentsSchema,
  artifact_create: artifactCreateToolArgumentsSchema,
  artifact_edit: artifactEditToolArgumentsSchema,
  artifact_claim: artifactClaimToolArgumentsSchema,
  artifact_save_version: artifactSaveVersionToolArgumentsSchema,
  artifact_file_put: artifactFilePutToolArgumentsSchema,
  artifact_import: artifactImportToolArgumentsSchema,
  artifact_layout: artifactLayoutToolArgumentsSchema,
  artifact_render: artifactRenderToolArgumentsSchema,
  artifact_reply: artifactReplyToolArgumentsSchema,
  artifact_trash: artifactTrashToolArgumentsSchema,
} as const

const withoutWords = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutWords)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'description')
      .map(([key, child]) => [key, withoutWords(child)]),
  )
}
const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }) as Record<string, unknown>

describe('the arguments of artifact_* as the model sees them (plan 101, Б6, С3)', () => {
  it('are the domain’s schemas with words: the same keys, types and bounds', () => {
    for (const [name, schema] of Object.entries(toolSchemas)) {
      const domain = artifactToolArgumentSchemas[name as keyof typeof toolSchemas]
      expect(withoutWords(json(schema)), name).toEqual(withoutWords(json(domain)))
    }
  })

  it('parse a call as the domain does, null of an optional field included', () => {
    const artifactId = '7b8f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b'
    const batch = {
      artifactId,
      opId: 'b1',
      ops: [
        {
          op: 'insert',
          block: 's1',
          after: null,
          kind: 'frame',
          content: null,
          props: { name: 'А' },
        },
        { op: 'replace', block: 's1', ifRev: 2, content: 'x', props: null },
      ],
    }
    expect(artifactEditToolArgumentsSchema.parse(batch)).toEqual(
      artifactToolArgumentSchemas.artifact_edit.parse(batch),
    )
    expect(artifactEditToolArgumentsSchema.safeParse({ ...batch, extra: 1 }).success).toBe(false)
  })

  it('tell the model what the fields of a batch take', () => {
    const schema = JSON.stringify(json(artifactEditToolArgumentsSchema))
    expect(schema).toContain('null — the first place among its siblings')
    expect(schema).toContain('leave out for a frame')
    expect(schema).toContain('Up to 50 operations')
  })
})
