import { describe, expect, it } from 'vitest'

import { toolLabelOf } from './tool-metric-names.ts'

describe('toolLabelOf', () => {
  it('keeps the known tools of the platform and of the agent, and names any other other', () => {
    for (const tool of ['search_web', 'web_open', 'artifact_edit', 'page_publish', 'bash', 'read'])
      expect(toolLabelOf(tool)).toBe(tool)
    for (const tool of ['raditi_search_web', 'my_skill_tool', 'x'.repeat(200), ''])
      expect(toolLabelOf(tool)).toBe('other')
  })
})
