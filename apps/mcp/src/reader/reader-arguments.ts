import { readPageLimits, readPageUrlSchema } from '@repo/domain'
import { z } from 'zod'

/**
 * The arguments of `read_page` (docs/plan/101-harness-reliability.md, К1): one address of a public
 * page and, for a long one, the part to read. The policy of the endpoint checks the same schema
 * before mcp-nest sees the call.
 */
export const readPageArgumentsSchema = z.strictObject({
  url: readPageUrlSchema.describe(
    'The address of a public page, http or https: from search results, from the client or from a page you read.',
  ),
  page: z
    .number()
    .int()
    .min(1)
    .max(readPageLimits.maxPages)
    .optional()
    .describe('The part of a long page, from 1; the first answer says how many it has (pages).'),
})
export type ReadPageArguments = z.infer<typeof readPageArgumentsSchema>
