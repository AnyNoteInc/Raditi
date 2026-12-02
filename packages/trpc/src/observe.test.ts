import { DomainError } from '@repo/domain'
import { TRPCError } from '@trpc/server'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type { ProcedureCall, ProcedureObserver } from './observe.ts'
import { createCallerFactory, publicProcedure, router, type Context } from './trpc.ts'

const testRouter = router({
  item: router({
    read: publicProcedure.query(() => 'ok'),
    missing: publicProcedure.query(() => {
      throw new TRPCError({ code: 'NOT_FOUND' })
    }),
    refused: publicProcedure.mutation(() => {
      throw new DomainError('SOME_REFUSAL', 'Refused', 409)
    }),
    checked: publicProcedure.input(z.strictObject({ n: z.number() })).query(({ input }) => input.n),
    stream: publicProcedure.subscription(async function* () {
      yield 1
      yield 2
    }),
  }),
})

function observer() {
  const calls: ProcedureCall[] = []
  const streams: string[] = []
  let open = 0
  const watch: ProcedureObserver = {
    called: (call) => calls.push(call),
    streamOpened: (path) => {
      streams.push(path)
      open += 1
      return () => {
        open -= 1
      }
    },
  }
  return { watch, calls, streams, open: () => open }
}

const caller = (watch: ProcedureObserver | null) =>
  createCallerFactory(testRouter)({ observer: watch } as unknown as Context)

describe('the observer of procedures', () => {
  it('is told the path, the kind, OK and the time of a call', async () => {
    const seen = observer()
    expect(await caller(seen.watch).item.read()).toBe('ok')
    expect(seen.calls).toHaveLength(1)
    expect(seen.calls[0]).toMatchObject({ path: 'item.read', type: 'query', code: 'OK' })
    expect(seen.calls[0]?.seconds).toBeGreaterThanOrEqual(0)
  })

  it('is told the tRPC code of a failure, a DomainError as the code it became', async () => {
    const seen = observer()
    const api = caller(seen.watch)
    await expect(api.item.missing()).rejects.toThrow()
    await expect(api.item.refused()).rejects.toThrow()
    await expect(api.item.checked({ n: 'x' } as unknown as { n: number })).rejects.toThrow()
    expect(seen.calls.map(({ path, type, code }) => [path, type, code])).toEqual([
      ['item.missing', 'query', 'NOT_FOUND'],
      ['item.refused', 'mutation', 'CONFLICT'],
      ['item.checked', 'query', 'BAD_REQUEST'],
    ])
  })

  it('knows a stream of a subscription open while it is read, and closed after', async () => {
    const seen = observer()
    const stream = await caller(seen.watch).item.stream()
    expect(seen.calls[0]).toMatchObject({ path: 'item.stream', type: 'subscription', code: 'OK' })
    expect(seen.open()).toBe(0)

    const values: number[] = []
    for await (const value of stream) {
      values.push(value)
      expect(seen.open()).toBe(1)
    }
    expect(values).toEqual([1, 2])
    expect(seen.streams).toEqual(['item.stream'])
    expect(seen.open()).toBe(0)
  })

  it('closes a stream the reader leaves early', async () => {
    const seen = observer()
    const stream = await caller(seen.watch).item.stream()
    for await (const value of stream) {
      expect(value).toBe(1)
      break
    }
    expect(seen.open()).toBe(0)
    expect(seen.streams).toHaveLength(1)
  })

  it('changes nothing without an observer', async () => {
    expect(await caller(null).item.read()).toBe('ok')
  })
})
