import { describe, expect, it } from 'vitest'

import { queueNames } from '../ports/job-queue.ts'
import {
  AGENT_TURN_CANCEL_JOB,
  AGENT_TURN_JOB,
  AGENT_TURN_QUEUE,
  agentTurnCancelDedupeKey,
  agentTurnCancelJobSchema,
  agentTurnDedupeKey,
  agentTurnJobSchema,
  agentTurnRetryJobId,
  CHAT_DIAGRAM_JOB,
  DIAGRAM_DRAW_JOB,
  diagramDrawJobSchema,
} from './agent-turn-job.ts'
import { artifactRenderLimits } from '../artifacts/limits.ts'

const id = '0196abcd-0000-7000-8000-00000000000a'

describe('the agent turn job', () => {
  it('runs on agent-turns as turn.run with the request it answers', () => {
    expect(queueNames).toContain(AGENT_TURN_QUEUE)
    expect(AGENT_TURN_JOB).toBe('turn.run')
    const job = { taskId: id, attempt: 1, requestEventId: '4812' }
    expect(agentTurnJobSchema.parse(job)).toEqual(job)
    expect(agentTurnJobSchema.safeParse({ ...job, requestEventId: 4812 }).success).toBe(false)
    expect(agentTurnJobSchema.safeParse({ ...job, text: 'Поменяйте телефон' }).success).toBe(false)
    expect(agentTurnDedupeKey(job)).toBe(`turn.run:${id}:1:4812`)
    expect(agentTurnRetryJobId(job, 'epoch-7')).toBe(`turn.run:${id}:1:4812:retry:epoch-7`)
  })
})

describe('the commands of a dialog on agent-turns', () => {
  const job = { taskId: id, requestEventId: '4812' }

  it('stops a pass as turn.cancel, one job per press', () => {
    expect(AGENT_TURN_CANCEL_JOB).toBe('turn.cancel')
    expect(agentTurnCancelJobSchema.parse(job)).toEqual(job)
    expect(agentTurnCancelJobSchema.safeParse({ taskId: id }).success).toBe(false)
    expect(agentTurnCancelJobSchema.safeParse({ ...job, by: 'customer' }).success).toBe(false)
    expect(agentTurnCancelDedupeKey(job)).toBe(`turn.cancel:${id}:4812`)
    expect(agentTurnCancelDedupeKey({ ...job, requestEventId: '4813' })).not.toBe(
      agentTurnCancelDedupeKey(job),
    )
  })
})

// docs/plan/113-document-diagrams.md, СД3: the text of a diagram, read by the server, drawn by core.
describe('a diagram to draw on agent-turns', () => {
  const job = { workspaceId: id, engine: 'mermaid', source: 'flowchart LR\n  A --> B' }

  it('is diagram.draw with the workspace, the engine and the text', () => {
    expect(DIAGRAM_DRAW_JOB).toBe('diagram.draw')
    expect(CHAT_DIAGRAM_JOB).toBe('chat.diagram')
    expect(diagramDrawJobSchema.parse(job)).toEqual(job)
    expect(diagramDrawJobSchema.parse({ ...job, engine: 'plantuml' }).engine).toBe('plantuml')
  })

  it('refuses another engine, no text, a text past the bound and any other field', () => {
    for (const wrong of [
      { ...job, engine: 'graphviz' },
      { ...job, source: '' },
      { ...job, source: 'x'.repeat(artifactRenderLimits.diagramChars + 1) },
      { ...job, workspaceId: 'w1' },
      { ...job, taskId: id },
      { workspaceId: id, engine: 'mermaid' },
    ])
      expect(diagramDrawJobSchema.safeParse(wrong).success).toBe(false)
    expect(
      diagramDrawJobSchema.safeParse({
        ...job,
        source: 'x'.repeat(artifactRenderLimits.diagramChars),
      }).success,
    ).toBe(true)
  })
})
