import { runnerLimits, runnerRawOutputSchema } from '@repo/domain'
import { describe, expect, it } from 'vitest'

import { RawOutbox, rawBatchSkippedLine } from './sandbox-runner.ts'

const draft = JSON.stringify({ type: 'raditi_draft', kind: 'text', text: 'Гот' })

describe('RawOutbox (plan 101, К2; plan 102, И5)', () => {
  it('carries stdout lines without the draft rows, and stderr, until the next report', () => {
    const outbox = new RawOutbox()
    expect(outbox.take()).toBeUndefined()
    outbox.add({ stderr: 'warning\n' })
    outbox.add({ stdout: ['{"type":"step_start"}', draft, 'not json raditi_draft'] })
    outbox.add({ stderr: 'more\n' })
    const taken = outbox.take()
    expect(taken).toEqual({
      stdout: ['{"type":"step_start"}', 'not json raditi_draft'],
      stderr: 'warning\nmore\n',
    })
    expect(runnerRawOutputSchema.safeParse(taken).success).toBe(true)
    expect(outbox.take()).toBeUndefined()
    // Only drafts: nothing to carry.
    outbox.add({ stdout: [draft] })
    expect(outbox.take()).toBeUndefined()
  })

  it('leaves the user’s secrets unmasked: core masks them, as for a local executor', () => {
    const outbox = new RawOutbox()
    outbox.add({ stdout: ['{"text":"value-of-client-variable"}'] })
    expect(outbox.take()).toEqual({ stdout: ['{"text":"value-of-client-variable"}'] })
  })

  it('drops what one report cannot carry, counts it, and stays within the schema', () => {
    const outbox = new RawOutbox()
    const line = 'x'.repeat(200 * 1024)
    // Characters JSON escapes count as they are sent.
    const escaped = '\u0001'.repeat(40 * 1024)
    outbox.add({ stdout: [line, line, escaped, line, line, line, 'small'] })
    outbox.add({ stderr: 'e'.repeat(runnerLimits.rawBatchBytes) })
    outbox.add({ stderr: 'later\n' })
    const taken = outbox.take()!
    expect(runnerRawOutputSchema.safeParse(taken).success).toBe(true)
    expect(taken.stdout!.slice(0, 4)).toEqual([line, line, escaped, line])
    expect(taken.stdout!.at(-1)).toBe(rawBatchSkippedLine(3))
    // No stderr text: the signal alone, and core marks the drop.
    expect(taken.stderr).toBeUndefined()
    expect(taken.stderrCut).toBe(true)
    expect(taken.skipped).toEqual({
      stdoutLines: 3,
      stderrBytes: runnerLimits.rawBatchBytes + 'later\n'.length,
    })
    // The next report starts over.
    outbox.add({ stdout: [line] })
    expect(outbox.take()).toEqual({ stdout: [line] })
  })

  it('carries an unfinished stderr line at once: core holds it until its newline', () => {
    const outbox = new RawOutbox()
    outbox.add({ stderr: 'TOKEN=synth' })
    expect(outbox.take()).toEqual({ stderr: 'TOKEN=synth' })
    outbox.add({ stderr: 'etic\nlast without end' })
    expect(outbox.take()).toEqual({ stderr: 'etic\nlast without end' })
    expect(outbox.take()).toBeUndefined()
  })

  it('cuts a stderr line at its last newline and resumes past the end of the cut line', () => {
    const outbox = new RawOutbox()
    const secret = 'synthetic-secret-value'
    outbox.add({ stderr: 'whole line\nTOKEN=' + secret.slice(0, 9) })
    outbox.add({ stderr: secret.slice(9) + 'x'.repeat(runnerLimits.rawBatchBytes) })
    const taken = outbox.take()!
    expect(taken).toMatchObject({ stderr: 'whole line\n', stderrCut: true })
    expect(JSON.stringify(taken)).not.toContain(secret.slice(0, 9))
    expect(JSON.stringify(taken)).not.toContain(secret.slice(9))
    // The next report resumes past the end of the dropped line, not in its middle.
    outbox.add({ stderr: 'still the dropped line' })
    outbox.add({ stderr: ' end\nnext line\n' })
    expect(outbox.take()).toEqual({
      stderr: 'next line\n',
      skipped: { stderrBytes: 'still the dropped line end\n'.length },
    })
    outbox.add({ stderr: 'after\n' })
    expect(outbox.take()).toEqual({ stderr: 'after\n' })
  })

  it('signals the cut of a line whose start an earlier report carried (the boundary case, И5)', () => {
    const outbox = new RawOutbox()
    const secret = 'synthetic-secret-value'
    outbox.add({ stderr: 'whole line\nTOKEN=' + secret.slice(0, 9) })
    // The start of the line leaves with this report; core holds it as an unfinished line.
    const first = outbox.take()!
    expect(first).toEqual({ stderr: 'whole line\nTOKEN=' + secret.slice(0, 9) })
    // Its rest does not fit the next report: nothing of it is sent, and core is told to discard.
    outbox.add({ stderr: secret.slice(9) + 'x'.repeat(runnerLimits.rawBatchBytes) })
    const second = outbox.take()!
    expect(second).toEqual({
      stderrCut: true,
      skipped: { stderrBytes: secret.length - 9 + runnerLimits.rawBatchBytes },
    })
    expect(runnerRawOutputSchema.safeParse(second).success).toBe(true)
    outbox.add({ stderr: 'rest\nnext\n' })
    expect(outbox.take()).toEqual({ stderr: 'next\n', skipped: { stderrBytes: 5 } })
  })

  it('bounds the number of lines of one report', () => {
    const outbox = new RawOutbox()
    outbox.add({ stdout: Array.from({ length: runnerLimits.rawLines + 10 }, () => '{}') })
    const taken = outbox.take()!
    expect(taken.stdout).toHaveLength(runnerLimits.rawLines)
    expect(taken.stdout!.at(-1)).toBe(rawBatchSkippedLine(11))
    expect(runnerRawOutputSchema.safeParse(taken).success).toBe(true)
  })
})
