import type { TRPC_ERROR_CODE_KEY } from '@trpc/server'

/** The kind of a procedure, as tRPC names it. */
export type ProcedureKind = 'query' | 'mutation' | 'subscription'

/** One call of a procedure over HTTP: a subscription's call is its start, not its stream. */
export interface ProcedureCall {
  /** The path in the router (`task.list`): a procedure that exists, never what a client sent. */
  path: string
  type: ProcedureKind
  /** `OK`, or the code of the TRPCError the call ended with. */
  code: 'OK' | TRPC_ERROR_CODE_KEY
  seconds: number
}

/**
 * What the app is told of the procedures it serves (web counts them in Prometheus). The transport
 * knows no metrics library: the app hands the observer in through the context.
 */
export interface ProcedureObserver {
  called(call: ProcedureCall): void
  /** A subscription's stream began to be read; the returned function runs once when it ends. */
  streamOpened(path: string): () => void
}

/**
 * The stream of a subscription that tells the observer it is open while it is read. Opened on
 * the first read: a stream never read is never counted, so never left counted either.
 */
export async function* observedStream<T>(
  source: AsyncIterable<T>,
  open: () => () => void,
): AsyncGenerator<T, void, unknown> {
  const close = open()
  try {
    yield* source
  } finally {
    close()
  }
}

/** A stream a subscription returned (an async generator); an observable is left as it is. */
export function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value
}
