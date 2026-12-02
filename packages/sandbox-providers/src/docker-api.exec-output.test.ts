import { Duplex } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'

import type Docker from 'dockerode'
import { describe, expect, it, vi } from 'vitest'

import { execOutput } from './docker-api.ts'

describe('execOutput', () => {
  it('stops polling a command that never exits once its deadline passes', async () => {
    const inspect = vi.fn(async () => ({ Running: true, ExitCode: null }))
    const container = {
      exec: async () => ({
        // The output ends at once; the command itself never does (a FIFO in place of a file).
        start: async () => Duplex.from([]),
        inspect,
      }),
    } as unknown as Docker.Container
    await expect(
      execOutput(container, {
        cmd: ['/usr/bin/cat', '/x'],
        user: '1:1',
        maxBytes: 64,
        timeoutMs: 60,
      }),
    ).rejects.toThrow()
    await sleep(100)
    const calls = inspect.mock.calls.length
    await sleep(200)
    // No loop left behind: inspect is not called any more.
    expect(inspect.mock.calls.length).toBe(calls)
  })
})
