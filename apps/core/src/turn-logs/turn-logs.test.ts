import { randomBytes, randomUUID } from 'node:crypto'

import {
  ENV_VALUE_MASK,
  runnerRawOutputSchema,
  type ObjectStorage,
  type SecretStore,
  type RunnerRawOutput,
} from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { ExecStream } from '../runner-api/exec-stream.ts'
import {
  RAW_LOG_LINE_BYTES,
  RAW_LOG_STDERR_BATCH_CUT_TEXT,
  RAW_LOG_STDERR_ENDED_TEXT,
  RAW_LOG_STDERR_SKIPPED_TEXT,
  RAW_LOG_SEGMENT_BYTES,
  RawLogBuffer,
  isDraftLine,
  rawLogDroppedLine,
  rawStdoutLine,
} from './raw-log-lines.ts'
import { openRawLog, rawLogObjectKeys, sealRawLog, storeRawLog } from './raw-log-seal.ts'
import { RawTurnLogs, type RawLogRows } from './raw-turn-logs.ts'
import { RetentionSweep, type RetentionRows } from './retention-sweep.ts'
import { rawLogTargetOf, readRawLogs, terminalSafe, type RawLogReaders } from './raw-log-cli.ts'

const SECRET = 'client-secret-value-123'
const CREDENTIAL = 'llm-turn-key-abcdef0123456789'

/** Transit: wraps by remembering; the wrapped form says nothing of the key. */
function fakeTransit() {
  const wrapped = new Map<string, { key: string; plaintext: Uint8Array }>()
  const secrets = {
    transitDataKey: vi.fn(async (key: string) => {
      const plaintext = new Uint8Array(randomBytes(32))
      const ciphertext = `vault:v1:${randomUUID()}`
      wrapped.set(ciphertext, { key, plaintext: new Uint8Array(plaintext) })
      return { plaintext, ciphertext }
    }),
    transitDecryptDataKey: vi.fn(async (key: string, ciphertext: string) => {
      const found = wrapped.get(ciphertext)
      if (!found || found.key !== key) throw new Error('400 from Transit')
      return new Uint8Array(found.plaintext)
    }),
  } satisfies Pick<SecretStore, 'transitDataKey' | 'transitDecryptDataKey'>
  return secrets
}

function fakeStorage() {
  const objects = new Map<string, Uint8Array>()
  const storage = {
    put: vi.fn(
      async (bucket: string, key: string, body: Uint8Array | AsyncIterable<Uint8Array>) => {
        if (!(body instanceof Uint8Array)) throw new Error('expected bytes')
        objects.set(`${bucket}/${key}`, new Uint8Array(body))
      },
    ),
    get: vi.fn(async (bucket: string, key: string) => {
      const bytes = objects.get(`${bucket}/${key}`)
      if (!bytes) return null
      return (async function* () {
        yield bytes
      })()
    }),
    delete: vi.fn(async (bucket: string, key: string) => {
      objects.delete(`${bucket}/${key}`)
    }),
  } satisfies Pick<ObjectStorage, 'put' | 'get' | 'delete'>
  return { storage, objects }
}

function fakeRows() {
  const rows: Array<{
    id: string
    prefix: string
    createdAt: Date
    seq: number
    written?: number
  }> = []
  const store: RawLogRows = {
    open: vi.fn(async (input) => {
      const id = randomUUID()
      const row = {
        id,
        prefix: `tasks/${input.taskId}/turns/${input.turnNo}/${id}/`,
        createdAt: new Date(),
        seq: input.seq,
      }
      rows.push(row)
      return { id, prefix: row.prefix, createdAt: row.createdAt }
    }),
    markWritten: vi.fn(async ({ id, sizeBytes }) => {
      const row = rows.find((item) => item.id === id)
      if (!row || row.written !== undefined) return false
      row.written = sizeBytes
      return true
    }),
  }
  return { store, rows }
}

const ref = { workspaceId: randomUUID(), taskId: randomUUID(), turnNo: 2, epoch: 1 }
const quiet = { warn: vi.fn() }

describe('raw log lines', () => {
  it('drops only the wrapper drafts', () => {
    expect(isDraftLine('{"type":"raditi_draft","kind":"text","text":"Hi"}')).toBe(true)
    expect(isDraftLine('{"type":"text","text":"raditi_draft"}')).toBe(false)
    expect(isDraftLine('raditi_draft is not JSON')).toBe(false)
    expect(rawStdoutLine('{"type":"raditi_draft","kind":"reasoning","text":"…"}', [])).toBeNull()
  })

  it('masks values string by string in JSON lines and as text in other lines', () => {
    const json = rawStdoutLine(JSON.stringify({ type: 'tool', output: `x ${SECRET} y` }), [SECRET])
    expect(json).not.toContain(SECRET)
    expect(JSON.parse(json!)).toEqual({ type: 'tool', output: `x ${ENV_VALUE_MASK} y` })
    expect(rawStdoutLine(`plain ${SECRET}`, [SECRET])).toBe(`plain ${ENV_VALUE_MASK}`)
  })

  it('replaces an over-long line by a marker', () => {
    const line = rawStdoutLine('x'.repeat(RAW_LOG_LINE_BYTES + 1), [])
    expect(JSON.parse(line!)).toEqual({
      type: 'raditi_raw_log',
      skipped: 'line_too_long',
      bytes: RAW_LOG_LINE_BYTES + 1,
    })
  })

  it('masks a value of stderr split between two chunks', () => {
    const buffer = new RawLogBuffer([SECRET])
    buffer.appendStderr(`error: ${SECRET.slice(0, 7)}`)
    buffer.appendStderr(`${SECRET.slice(7)} failed\nnext`)
    const segment = buffer.take(true)!
    expect(segment.stderr).toBe(`error: ${ENV_VALUE_MASK} failed\nnext`)
    expect(buffer.take(true)).toBeNull()
  })

  it('drops a stderr line past the line limit to its newline instead of cutting a value in two', () => {
    const buffer = new RawLogBuffer([SECRET])
    buffer.appendStderr('ok\n')
    buffer.appendStderr(`${'x'.repeat(RAW_LOG_LINE_BYTES - 3)}KEY=${SECRET.slice(0, 7)}`)
    buffer.appendStderr(`${SECRET.slice(7)} still the same line`)
    buffer.appendStderr(' and more\nafter\n')
    const segment = buffer.take(true)!
    expect(segment.stderr).toBe(`ok\n${RAW_LOG_STDERR_SKIPPED_TEXT}after\n`)
    expect(segment.stderr).not.toContain(SECRET.slice(0, 7))
    expect(segment.stderr).not.toContain(SECRET.slice(7))
  })
})

describe('a runner’s line cut (plan 102, И5)', () => {
  it('discards the held start of a line a runner cut instead of flushing it', () => {
    const buffer = new RawLogBuffer([SECRET])
    buffer.appendStderr(`ok\nKEY=${SECRET.slice(0, 7)}`)
    buffer.cutStderr('batch_limit')
    buffer.appendStderr('next\n')
    const segment = buffer.take(true)!
    expect(segment.stderr).toBe(`ok\n${RAW_LOG_STDERR_BATCH_CUT_TEXT}next\n`)
  })

  it('ends a too long line being skipped at the cut: the runner resumes at a new line', () => {
    const buffer = new RawLogBuffer([])
    buffer.appendStderr('y'.repeat(RAW_LOG_LINE_BYTES + 1))
    buffer.cutStderr('batch_limit')
    buffer.appendStderr('fresh\n')
    expect(buffer.take(true)!.stderr).toBe(
      `${RAW_LOG_STDERR_SKIPPED_TEXT}${RAW_LOG_STDERR_BATCH_CUT_TEXT}fresh\n`,
    )
  })

  it('marks an ended output only when a line was held', () => {
    const clean = new RawLogBuffer([])
    clean.appendStderr('done\n')
    clean.cutStderr('ended')
    expect(clean.take(true)!.stderr).toBe('done\n')
    const held = new RawLogBuffer([SECRET])
    held.appendStderr(`done\nKEY=${SECRET.slice(0, 7)}`)
    held.cutStderr('ended')
    expect(held.take(true)!.stderr).toBe(`done\n${RAW_LOG_STDERR_ENDED_TEXT}`)
  })

  /**
   * The boundary case of plan 101 («Остатки этапа 3»): a stderr line started in one report of a
   * runner and dropped at the limit in the next. The reports are those RawOutbox sends
   * (apps/runner, raw-outbox.test.ts), through ExecStream into the sealed log.
   */
  async function sealedThroughRunnerReports(
    reports: { output?: RunnerRawOutput[]; fail?: RunnerRawOutput },
    masks = { envValues: [SECRET], credentials: [CREDENTIAL] },
  ) {
    const secrets = fakeTransit()
    const { storage } = fakeStorage()
    const { store, rows } = fakeRows()
    const onBatchSkipped = vi.fn()
    const log = new RawTurnLogs({
      rows: store,
      storage,
      secrets,
      logger: quiet,
      onBatchSkipped,
    }).open(ref, masks)
    const stream = new ExecStream(
      { execId: 'exec1', cursor: { stdout: 0, stderr: 0 }, eventCount: 0 },
      [],
    )
    const ended = stream.consume(
      async () => {},
      (output) => log.append(output),
    )
    ended.catch(() => {})
    let at = 0
    for (const raw of reports.output ?? []) {
      const parsed = runnerRawOutputSchema.parse(raw)
      await stream.deliver({
        from: { stdout: at, stderr: 0 },
        to: { stdout: at + 1, stderr: 0 },
        events: [],
        raw: parsed,
      })
      at += 1
    }
    if (reports.fail) stream.fail(new Error('exec lost'), runnerRawOutputSchema.parse(reports.fail))
    else await stream.exited({ code: 0, reason: 'exited' })
    await ended.catch(() => {})
    await log.close()
    const parts = await Promise.all(
      rows.map((row) =>
        openRawLog(storage, secrets, row.prefix, { ...ref, seq: row.seq, logId: row.id }),
      ),
    )
    return {
      stderr: parts.map((part) => part.stderr).join(''),
      stdout: parts.map((part) => part.stdout).join(''),
      onBatchSkipped,
    }
  }

  it('stores no part of a secret whose line a runner cut in its next report', async () => {
    const { stderr, onBatchSkipped } = await sealedThroughRunnerReports({
      output: [
        { stderr: `whole line\nTOKEN=${SECRET.slice(0, 9)}` },
        { stderrCut: true, skipped: { stderrBytes: 1_048_590 } },
        { stderr: 'next\n', skipped: { stderrBytes: 5 } },
      ],
    })
    expect(stderr).toBe(`whole line\n${RAW_LOG_STDERR_BATCH_CUT_TEXT}next\n`)
    expect(stderr).not.toContain(SECRET.slice(0, 9))
    expect(stderr).not.toContain(SECRET.slice(9))
    expect(onBatchSkipped.mock.calls).toEqual([
      [{ stdoutLines: 0, stderrBytes: 1_048_590 }],
      [{ stdoutLines: 0, stderrBytes: 5 }],
    ])
  })

  it('without the cut signal (the old protocol) the held start would reach the log', async () => {
    // What the signal prevents: an old runner's marker text flushes the held start unmasked.
    const { stderr } = await sealedThroughRunnerReports({
      output: [
        { stderr: `TOKEN=${SECRET.slice(0, 9)}` },
        { stderr: '\n[raditi: raw stderr skipped: batch limit]\n' },
      ],
    })
    expect(stderr).toContain(SECRET.slice(0, 9))
  })

  it('keeps a failed exec’s tail masked and drops its unfinished last line', async () => {
    const { stderr, stdout } = await sealedThroughRunnerReports({
      output: [{ stderr: `KEY=${SECRET.slice(0, 5)}` }],
      fail: {
        stdout: [JSON.stringify({ type: 'text', text: `key ${CREDENTIAL}` })],
        stderr: `${SECRET.slice(5)} failed\nTOKEN=${SECRET.slice(0, 9)}`,
      },
    })
    expect(stdout).not.toContain(CREDENTIAL)
    expect(stdout).toContain(ENV_VALUE_MASK)
    expect(stderr).toBe(`KEY=${ENV_VALUE_MASK} failed\n${RAW_LOG_STDERR_ENDED_TEXT}`)
    expect(stderr).not.toContain(SECRET.slice(0, 9))
  })
})

describe('sealed raw log', () => {
  const identity = { ...ref, seq: 0, logId: randomUUID(), createdAt: new Date().toISOString() }

  it('round-trips through the data key of the workspace and refuses a changed part', async () => {
    const secrets = fakeTransit()
    const { storage, objects } = fakeStorage()
    const segment = { stdout: ['{"type":"step"}', 'visible-words'], stderr: 'warn\n', bytes: 0 }
    const sealed = await sealRawLog(secrets, identity, segment, false)
    expect(secrets.transitDataKey).toHaveBeenCalledWith(`ws-${ref.workspaceId}`)
    const prefix = `tasks/${ref.taskId}/turns/2/${identity.logId}/`
    await storeRawLog(storage, prefix, sealed)
    expect([...objects.keys()]).toEqual(rawLogObjectKeys(prefix).map((key) => `logs/${key}`))
    // Neither the text nor the plain key is in S3.
    for (const bytes of objects.values())
      expect(Buffer.from(bytes).toString()).not.toContain('visible-words')

    const { createdAt: _, ...expected } = identity
    const opened = await openRawLog(storage, secrets, prefix, expected)
    expect(opened.stdout).toBe('{"type":"step"}\nvisible-words\n')
    expect(opened.stderr).toBe('warn\n')

    await expect(openRawLog(storage, secrets, prefix, { ...expected, seq: 1 })).rejects.toThrow(
      'names another log',
    )
    await expect(
      openRawLog(storage, secrets, prefix, { ...expected, createdAt: new Date(0).toISOString() }),
    ).rejects.toThrow('names another log')
    await expect(
      openRawLog(storage, secrets, prefix, { ...expected, createdAt: identity.createdAt }),
    ).resolves.toMatchObject({ stderr: 'warn\n' })
    const stdoutKey = `logs/${prefix}stdout.jsonl.zst.enc`
    const body = objects.get(stdoutKey)!
    body[body.length - 1]! ^= 1
    await expect(openRawLog(storage, secrets, prefix, expected)).rejects.toThrow(
      'does not match its manifest',
    )
  })

  it('refuses a part sealed for another segment even with a matching manifest hash', async () => {
    const secrets = fakeTransit()
    const { storage } = fakeStorage()
    const segment = { stdout: ['a'], stderr: '', bytes: 0 }
    const sealed = await sealRawLog(secrets, identity, segment, false)
    // The manifest claims another seq: the AAD no longer matches the tag.
    const forged = { ...sealed, manifest: { ...sealed.manifest, seq: 5 } }
    await storeRawLog(storage, 'p/', forged)
    const { createdAt: _, ...expected } = identity
    await expect(openRawLog(storage, secrets, 'p/', { ...expected, seq: 5 })).rejects.toThrow(
      'authentication failed',
    )
  })
})

describe('RawTurnLogs', () => {
  it('writes masked output without drafts in segments, row first, manifest last', async () => {
    const secrets = fakeTransit()
    const { storage, objects } = fakeStorage()
    const { store, rows } = fakeRows()
    const onSegment = vi.fn()
    const logs = new RawTurnLogs({ rows: store, storage, secrets, logger: quiet, onSegment })
    const log = logs.open(ref, { envValues: [SECRET], credentials: [CREDENTIAL] })
    log.append({
      stdout: [
        '{"type":"raditi_draft","kind":"text","text":"half"}',
        JSON.stringify({ type: 'text', text: `value ${SECRET} key ${CREDENTIAL}` }),
      ],
      stderr: `stderr ${SECRET}\n`,
    })
    // A segment of its own once the buffer passes the size of a segment.
    log.append({ stdout: ['y'.repeat(200_000)] })
    for (let index = 0; index < Math.ceil(RAW_LOG_SEGMENT_BYTES / 200_000); index++)
      log.append({ stdout: ['z'.repeat(200_000)] })
    log.append({ stdout: ['last'] })
    await log.close()

    expect(rows.map((row) => row.seq)).toEqual([0, 1])
    expect(rows.every((row) => row.written! > 0)).toBe(true)
    expect(onSegment).toHaveBeenCalledTimes(2)
    expect(onSegment).toHaveBeenCalledWith('written')
    const first = await openRawLog(storage, secrets, rows[0]!.prefix, {
      ...ref,
      seq: 0,
      logId: rows[0]!.id,
    })
    expect(first.stdout).not.toContain('raditi_draft')
    expect(first.stdout).not.toContain(SECRET)
    expect(first.stdout).not.toContain(CREDENTIAL)
    expect(first.stdout).toContain(ENV_VALUE_MASK)
    expect(first.stderr).toBe(`stderr ${ENV_VALUE_MASK}\n`)
    const second = await openRawLog(storage, secrets, rows[1]!.prefix, {
      ...ref,
      seq: 1,
      logId: rows[1]!.id,
    })
    expect(second.stdout.endsWith('last\n')).toBe(true)
    expect(objects.size).toBe(6)
  })

  it('never throws to the turn: a failed segment is counted and the row stays for the sweep', async () => {
    const secrets = fakeTransit()
    secrets.transitDataKey.mockRejectedValueOnce(new Error('503 from Transit'))
    const { storage, objects } = fakeStorage()
    const { store, rows } = fakeRows()
    const onSegment = vi.fn()
    const logger = { warn: vi.fn() }
    const log = new RawTurnLogs({ rows: store, storage, secrets, logger, onSegment }).open(ref, {
      envValues: [],
      credentials: [],
    })
    log.append({ stdout: ['one'] })
    await expect(log.close()).resolves.toBeUndefined()
    expect(onSegment).toHaveBeenCalledWith('failed')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.written).toBeUndefined()
    expect(objects.size).toBe(0)
    expect(logger.warn.mock.calls.flat().join('\n')).not.toContain('one')
    // After close nothing more is taken.
    log.append({ stdout: ['two'] })
    await log.close()
    expect(rows).toHaveLength(1)
  })

  describe('a full queue', () => {
    const LINE = 'q'.repeat(200_000)
    const PER_SEGMENT = Math.ceil(RAW_LOG_SEGMENT_BYTES / (LINE.length + 1))
    const fill = (log: ReturnType<RawTurnLogs['open']>) => {
      for (let index = 0; index < PER_SEGMENT; index++) log.append({ stdout: [LINE] })
    }
    function gated() {
      const secrets = fakeTransit()
      let open!: () => void
      const gate = new Promise<void>((resolve) => (open = resolve))
      const issue = secrets.transitDataKey.getMockImplementation()!
      secrets.transitDataKey.mockImplementation(async (key: string) => {
        await gate
        return issue(key)
      })
      const { storage } = fakeStorage()
      const { store, rows } = fakeRows()
      const onSegment = vi.fn()
      const log = new RawTurnLogs({ rows: store, storage, secrets, logger: quiet, onSegment }).open(
        ref,
        { envValues: [], credentials: [] },
      )
      const read = (index: number) =>
        openRawLog(storage, secrets, rows[index]!.prefix, {
          ...ref,
          seq: rows[index]!.seq,
          logId: rows[index]!.id,
        })
      return { log, rows, onSegment, open, read }
    }
    const marker = (segments: number) =>
      rawLogDroppedLine({
        segments,
        stdoutLines: segments * PER_SEGMENT,
        bytes: segments * PER_SEGMENT * (LINE.length + 1),
      })

    it('starts the next stored segment with a line naming what was dropped', async () => {
      const { log, rows, onSegment, open, read } = gated()
      for (let segment = 0; segment < 5; segment++) fill(log)
      expect(onSegment.mock.calls.filter(([outcome]) => outcome === 'dropped')).toHaveLength(2)
      open()
      await vi.waitFor(() => expect(rows.filter((row) => row.written)).toHaveLength(3))
      log.append({ stdout: ['tail'] })
      await log.close()
      expect(rows).toHaveLength(4)
      expect((await read(3)).stdout).toBe(`${marker(2)}\ntail\n`)
    })

    it('stores the line alone at close when the last segments were dropped', async () => {
      const { log, rows, open, read } = gated()
      for (let segment = 0; segment < 4; segment++) fill(log)
      const closing = log.close()
      open()
      await closing
      expect(rows).toHaveLength(4)
      expect((await read(3)).stdout).toBe(`${marker(1)}\n`)
    })
  })

  it('writes nothing for an attempt without output', async () => {
    const { store, rows } = fakeRows()
    const log = new RawTurnLogs({
      rows: store,
      storage: fakeStorage().storage,
      secrets: fakeTransit(),
      logger: quiet,
    }).open(ref, { envValues: [], credentials: [] })
    log.append({ stdout: ['{"type":"raditi_draft","kind":"text","text":"x"}'] })
    await log.close()
    expect(rows).toHaveLength(0)
  })
})

describe('RetentionSweep', () => {
  const segmentsOf = (ids: string[]) =>
    ids.map((id, seq) => ({
      id,
      workspaceId: ref.workspaceId,
      taskId: ref.taskId,
      turnNo: 1,
      epoch: 1,
      seq,
      prefix: `tasks/${ref.taskId}/turns/1/${id}/`,
      createdAt: new Date(0),
    }))

  function rowsOf(expired: string[], layout: number[], searches: number[], orphans: string[] = []) {
    const deleted: string[] = []
    const rows: RetentionRows = {
      orphanRawLogs: vi.fn(async () => segmentsOf(orphans)),
      expiredRawLogs: vi.fn(async () =>
        expired.map((id, seq) => ({
          id,
          workspaceId: ref.workspaceId,
          taskId: ref.taskId,
          turnNo: 1,
          epoch: 1,
          seq,
          prefix: `tasks/${ref.taskId}/turns/1/${id}/`,
          createdAt: new Date(0),
        })),
      ),
      deleteRawLog: vi.fn(async (id: string) => {
        deleted.push(id)
        return true
      }),
      deleteLayoutChecks: vi.fn(async () => layout.shift() ?? 0),
      deleteWebSearchCalls: vi.fn(async () => searches.shift() ?? 0),
      deleteWebPageReads: vi.fn(async () => 0),
    }
    return { rows, deleted }
  }

  it('deletes the objects of an expired segment before its row, and rows in batches', async () => {
    const { storage } = fakeStorage()
    const { rows, deleted } = rowsOf(['a', 'b'], [5_000, 12], [3])
    const onSwept = vi.fn()
    await new RetentionSweep({ rows, storage, logger: quiet, onSwept }).tick()
    expect(storage.delete.mock.calls.map(([bucket, key]) => `${bucket}/${key}`)).toEqual([
      ...rawLogObjectKeys(`tasks/${ref.taskId}/turns/1/a/`).map((key) => `logs/${key}`),
      ...rawLogObjectKeys(`tasks/${ref.taskId}/turns/1/b/`).map((key) => `logs/${key}`),
    ])
    expect(deleted).toEqual(['a', 'b'])
    expect(rows.deleteLayoutChecks).toHaveBeenCalledTimes(2)
    expect(onSwept.mock.calls).toEqual([
      ['raw_log', 2],
      ['layout_check', 5_012],
      ['web_search', 3],
    ])
  })

  it('deletes the segments of a deleted workspace whatever their age', async () => {
    const { storage } = fakeStorage()
    const { rows, deleted } = rowsOf([], [], [], ['gone'])
    const onSwept = vi.fn()
    await new RetentionSweep({ rows, storage, logger: quiet, onSwept }).tick()
    expect(storage.delete.mock.calls.map(([, key]) => key)).toEqual(
      rawLogObjectKeys(`tasks/${ref.taskId}/turns/1/gone/`),
    )
    expect(deleted).toEqual(['gone'])
    expect(onSwept.mock.calls).toEqual([['raw_log_orphan', 1]])
  })

  it('keeps the row of a segment whose object could not be deleted, and goes on', async () => {
    const { storage } = fakeStorage()
    storage.delete.mockRejectedValueOnce(new Error('S3 503'))
    const { rows, deleted } = rowsOf(['a', 'b'], [], [])
    const logger = { warn: vi.fn() }
    await new RetentionSweep({ rows, storage, logger }).tick()
    expect(deleted).toEqual(['b'])
    expect(logger.warn).toHaveBeenCalledWith('retention_sweep_failed kind=raw_log_segment')
  })

  it('a failing kind does not stop the others', async () => {
    const { storage } = fakeStorage()
    const { rows } = rowsOf([], [], [1])
    vi.mocked(rows.deleteLayoutChecks).mockRejectedValueOnce(new Error('db'))
    const onSwept = vi.fn()
    const logger = { warn: vi.fn() }
    await new RetentionSweep({ rows, storage, logger, onSwept }).tick()
    expect(logger.warn).toHaveBeenCalledWith('retention_sweep_failed kind=layout_check')
    expect(onSwept).toHaveBeenCalledWith('web_search', 1)
  })
})

describe('operator command', () => {
  it('parses a task or a turn of a task', () => {
    const task = randomUUID()
    expect(rawLogTargetOf(task)).toEqual({ taskId: task })
    expect(rawLogTargetOf(`${task}/3`)).toEqual({ taskId: task, turnNo: 3 })
    expect(terminalSafe('a\u001b]52;c;eA==\u0007b\tc\rd\n')).toBe(
      'a\\u001b]52;c;eA==\\u0007b\tc\\u000dd\n',
    )
    expect(() => rawLogTargetOf(`${task}/0`)).toThrow()
    expect(() => rawLogTargetOf('nope')).toThrow()
  })

  it('writes the audit entry before anything is unwrapped, then prints the log', async () => {
    const secrets = fakeTransit()
    const { storage } = fakeStorage()
    const { store, rows } = fakeRows()
    const log = new RawTurnLogs({ rows: store, storage, secrets, logger: quiet }).open(ref, {
      envValues: [],
      credentials: [],
    })
    log.append({ stdout: ['{"type":"step"}'], stderr: 'oops\n' })
    await log.close()
    const order: string[] = []
    const create = vi.fn(async () => {
      order.push('audit')
      return {}
    })
    const queryRaw = vi.fn(async () =>
      rows.map((row) => ({
        id: row.id,
        workspace_id: ref.workspaceId,
        task_id: ref.taskId,
        turn_no: ref.turnNo,
        epoch: ref.epoch,
        seq: row.seq,
        prefix: row.prefix,
        created_at: row.createdAt,
      })),
    )
    const readers = {
      db: { $queryRaw: queryRaw, auditLog: { create } },
      storage,
      secrets: {
        transitDecryptDataKey: (key: string, ciphertext: string) => {
          order.push('unwrap')
          return secrets.transitDecryptDataKey(key, ciphertext)
        },
      },
    } as unknown as RawLogReaders
    const written: string[] = []
    const count = await readRawLogs(
      readers,
      { taskId: ref.taskId, turnNo: 2 },
      { operator: 'ops', reason: 'жалоба клиента' },
      (text) => written.push(text),
    )
    expect(count).toBe(1)
    expect(order).toEqual(['audit', 'unwrap'])
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorType: 'operator',
        actorId: 'ops',
        action: 'turn.raw_log.read',
        workspaceId: ref.workspaceId,
        targetId: ref.taskId,
        meta: { reason: 'жалоба клиента', turnNo: 2, segments: [rows[0]!.id] },
      }),
    })
    expect(written.join('')).toContain('{"type":"step"}')
    expect(written.join('')).toContain('oops')
  })

  it('prints the agent output with its escape sequences neutralised', async () => {
    const secrets = fakeTransit()
    const { storage } = fakeStorage()
    const { store, rows } = fakeRows()
    const log = new RawTurnLogs({ rows: store, storage, secrets, logger: quiet }).open(ref, {
      envValues: [],
      credentials: [],
    })
    log.append({ stderr: 'red \u001b[31mtext\n' })
    await log.close()
    const readers = {
      db: {
        $queryRaw: vi.fn(async () =>
          rows.map((row) => ({
            id: row.id,
            workspace_id: ref.workspaceId,
            task_id: ref.taskId,
            turn_no: ref.turnNo,
            epoch: ref.epoch,
            seq: row.seq,
            prefix: row.prefix,
            created_at: row.createdAt,
          })),
        ),
        auditLog: { create: vi.fn(async () => ({})) },
      },
      storage,
      secrets,
    } as unknown as RawLogReaders
    const written: string[] = []
    await readRawLogs(readers, { taskId: ref.taskId }, { operator: 'ops', reason: 'r' }, (text) =>
      written.push(text),
    )
    expect(written.join('')).toContain('red \\u001b[31mtext')
    expect(written.join('')).not.toContain('\u001b')
  })
})
