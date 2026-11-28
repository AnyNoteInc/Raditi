import { runnerLimits, runnerRawOutputSchema } from '@repo/domain'
import { describe, expect, it } from 'vitest'

import {
  RAW_BATCH_SKIPPED_TEXT,
  RAW_STDERR_TAIL_BYTES,
  RawOutbox,
  rawBatchSkippedLine,
} from './sandbox-runner.ts'

const draft = JSON.stringify({ type: 'raditi_draft', kind: 'text', text: 'Гот' })

describe('RawOutbox (plan 101, К2)', () => {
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

  it('drops what one report cannot carry, with a marker, and stays within the schema', () => {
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
    expect(taken.stderr).toBe(RAW_BATCH_SKIPPED_TEXT)
    // The next report starts over.
    outbox.add({ stdout: [line] })
    expect(outbox.take()).toEqual({ stdout: [line] })
  })

  it('never keeps part of a stderr line the limit cut: core masks stderr by whole lines', () => {
    const outbox = new RawOutbox()
    const secret = 'synthetic-secret-value'
    outbox.add({ stderr: 'whole line\nTOKEN=' + secret.slice(0, 9) })
    // The rest of that line does not fit: its start goes too, not only its end.
    outbox.add({ stderr: secret.slice(9) + 'x'.repeat(runnerLimits.rawBatchBytes) })
    const taken = outbox.take()!
    expect(taken.stderr).toBe('whole line\n' + RAW_BATCH_SKIPPED_TEXT)
    // The next report resumes past the end of the dropped line, not in its middle.
    outbox.add({ stderr: 'still the dropped line' })
    outbox.add({ stderr: ' end\nnext line\n' })
    expect(outbox.take()).toEqual({ stderr: 'next line\n' })
    outbox.add({ stderr: 'after\n' })
    expect(outbox.take()).toEqual({ stderr: 'after\n' })
  })

  it('holds an unfinished stderr line for a later report: no half of a secret crosses one', () => {
    const outbox = new RawOutbox()
    const secret = 'synthetic-secret-value'
    outbox.add({ stderr: 'whole line\nTOKEN=' + secret.slice(0, 9) })
    // Only whole lines leave: core never holds the start of a line the runner may drop later.
    const first = outbox.take()!
    expect(first).toEqual({ stderr: 'whole line\n' })
    outbox.add({ stderr: secret.slice(9) + 'x'.repeat(runnerLimits.rawBatchBytes) })
    const second = outbox.take()!
    expect(second).toEqual({ stderr: RAW_BATCH_SKIPPED_TEXT })
    const sent = first.stderr! + second.stderr!
    expect(sent).not.toContain(secret.slice(0, 9))
    expect(sent).not.toContain(secret.slice(9))
    // The rest of the dropped line goes too, up to its newline.
    outbox.add({ stderr: 'rest\nnext\n' })
    expect(outbox.take()).toEqual({ stderr: 'next\n' })
  })

  it('completes a held stderr line in a later report and flushes the tail at the exit', () => {
    const outbox = new RawOutbox()
    outbox.add({ stderr: 'TOKEN=synth' })
    expect(outbox.take()).toBeUndefined()
    outbox.add({ stderr: 'etic\nlast without end' })
    expect(outbox.take()).toEqual({ stderr: 'TOKEN=synthetic\n' })
    expect(outbox.take(true)).toEqual({ stderr: 'last without end' })
    expect(outbox.take(true)).toBeUndefined()
  })

  it('drops a held stderr line past its limit, with the rest of it', () => {
    const outbox = new RawOutbox()
    outbox.add({ stderr: 'ok\n' + 'z'.repeat(RAW_STDERR_TAIL_BYTES + 1) })
    expect(outbox.take()).toEqual({ stderr: 'ok\n' + RAW_BATCH_SKIPPED_TEXT })
    outbox.add({ stderr: 'zzz\nafter\n' })
    expect(outbox.take()).toEqual({ stderr: 'after\n' })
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
