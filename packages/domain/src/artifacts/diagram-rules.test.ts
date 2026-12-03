import { describe, expect, it } from 'vitest'

import { diagramRulesForAgent } from './diagram-rules.ts'
import { diagramEngineOf } from './diagram.ts'
import { diagramRulesForAgent as fromIndex } from './index.ts'

// The one text of the rules of a diagram for the agent (docs/plan/113-document-diagrams.md, СД12).

describe('the rules of a diagram for the agent', () => {
  it('names the fences both engines draw, and the platform draws them', () => {
    for (const fence of ['```mermaid', '```plantuml']) {
      expect(diagramRulesForAgent).toContain(fence)
      expect(diagramEngineOf(fence.slice(3))).not.toBeNull()
    }
    expect(diagramRulesForAgent).toContain('The platform draws it as a picture.')
  })

  it('keeps what the renderer refuses or cannot load, and the size of a diagram', () => {
    for (const rule of [
      'no %%{init}%%',
      'no `click`',
      'labels with brackets, quotes or commas inside "…"',
      'never `end` as an id',
      'no HTML but <br>',
      'no `!include`, `!theme` or links',
      'Labels in Russian.',
      'at most about 30 nodes',
    ])
      expect(diagramRulesForAgent).toContain(rule)
  })

  it('says a fence in a list or a quote is no diagram: it stays code (СД1)', () => {
    expect(diagramRulesForAgent).toContain('never inside a list or a quote')
  })

  it('is one line without the chat’s own limits, to stand in any place of the instructions', () => {
    expect(diagramRulesForAgent).not.toContain('\n')
    expect(diagramRulesForAgent).not.toMatch(/client_message|at most one diagram/)
    expect(diagramRulesForAgent.length).toBeLessThan(600)
    expect(fromIndex).toBe(diagramRulesForAgent)
  })
})
