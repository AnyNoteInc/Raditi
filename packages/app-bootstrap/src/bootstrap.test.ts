import { describe, expect, it, vi } from 'vitest'

import { Logger } from '@nestjs/common'

import { appLogger, listenHost, LOCAL_HOST, runAppMain } from './bootstrap.ts'
import { ConfigError } from './config-error.ts'

describe('listenHost', () => {
  it('listens on loopback outside production and on every interface in production', () => {
    expect(listenHost('development')).toBe(LOCAL_HOST)
    expect(listenHost('test')).toBe('127.0.0.1')
    expect(listenHost('production')).toBeUndefined()
  })
})

describe('appLogger', () => {
  const written = (logger: ReturnType<typeof appLogger>) => {
    const lines: string[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk))
      return true
    })
    try {
      logger.log('listening', 'Main')
    } finally {
      spy.mockRestore()
    }
    return lines.join('')
  }

  it('starts the lines of an app with the name of its container', () => {
    // eslint-disable-next-line no-control-regex
    const line = written(appLogger('development', 'llm')).replace(/\u001b\[[0-9;]*m/g, '')
    expect(line).toMatch(/^\[llm\] \d+ {2}- /)
    expect(line).toContain('[Main] listening')
  })

  it('writes one JSON line per record in production', () => {
    const record = JSON.parse(written(appLogger('production', 'runner')))
    expect(record).toMatchObject({ level: 'log', context: 'Main', message: 'listening' })
  })
})

describe('runAppMain', () => {
  const format = (error: unknown) => `formatted ${String(error)}`

  it('starts the app and leaves the process to it', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    // The hard stop is armed on the signals, not on this test process.
    const once = vi.spyOn(process, 'once').mockImplementation(() => process)
    const start = vi.fn(async () => {})
    await runAppMain('test', start, format)
    expect(start).toHaveBeenCalledOnce()
    expect(once).toHaveBeenCalledWith('SIGTERM', expect.any(Function))
    expect(exit).not.toHaveBeenCalled()
    exit.mockRestore()
    once.mockRestore()
  })

  it('logs a failed start, with a stack only for an unexpected error, and exits 1', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    await runAppMain(
      'test',
      () => Promise.reject(new ConfigError(['A is required'], 'test')),
      format,
    )
    expect(error.mock.calls.at(-1)).toHaveLength(1)
    const crash = new Error('boom')
    await runAppMain('test', () => Promise.reject(crash), format)
    expect(error.mock.calls.at(-1)).toEqual(['formatted Error: boom', crash.stack])
    expect(exit).toHaveBeenCalledTimes(2)
    expect(exit).toHaveBeenCalledWith(1)
    exit.mockRestore()
    error.mockRestore()
  })
})
