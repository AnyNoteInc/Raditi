// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BACKDROP_DEVICE_KEY,
  DEFAULT_DEVICE_MOTION,
  devicePauses,
  deviceTouchMotion,
  parseDeviceMotion,
  readDeviceMotion,
  resetDeviceMotionForTests,
  subscribeDeviceMotion,
  writeDeviceMotion,
} from './device-motion'

beforeEach(() => {
  window.localStorage.clear()
  resetDeviceMotionForTests()
})
afterEach(() => vi.restoreAllMocks())

describe('the device record of a moving background (plan 109, §B.5)', () => {
  it('reads a damaged or foreign value as the default, field by field', () => {
    expect(parseDeviceMotion(null)).toEqual(DEFAULT_DEVICE_MOTION)
    expect(parseDeviceMotion('on')).toEqual(DEFAULT_DEVICE_MOTION)
    expect(parseDeviceMotion({ motion: 'always', paused: 'yes', economy: 'manual' })).toEqual(
      DEFAULT_DEVICE_MOTION,
    )
    expect(parseDeviceMotion({ motion: 'off', paused: true, economy: 'auto', extra: 1 })).toEqual({
      motion: 'off',
      paused: true,
      economy: 'auto',
    })
  })

  it('reads the default from a broken JSON and from a storage that throws', () => {
    window.localStorage.setItem(BACKDROP_DEVICE_KEY, '{nope')
    expect(readDeviceMotion()).toEqual(DEFAULT_DEVICE_MOTION)
    resetDeviceMotionForTests()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readDeviceMotion()).toEqual(DEFAULT_DEVICE_MOTION)
  })

  it('keeps a change in memory where storage throws, and tells the subscribers', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const listener = vi.fn()
    const off = subscribeDeviceMotion(listener)
    writeDeviceMotion({ paused: true })
    expect(readDeviceMotion().paused).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    off()
  })

  it('stores the record under its key and reads a change of another tab', () => {
    writeDeviceMotion({ motion: 'on' })
    expect(JSON.parse(window.localStorage.getItem(BACKDROP_DEVICE_KEY)!)).toEqual({
      motion: 'on',
      paused: false,
    })
    const listener = vi.fn()
    const off = subscribeDeviceMotion(listener)
    window.localStorage.setItem(
      BACKDROP_DEVICE_KEY,
      JSON.stringify({ motion: 'off', paused: true }),
    )
    window.dispatchEvent(new StorageEvent('storage', { key: BACKDROP_DEVICE_KEY }))
    expect(listener).toHaveBeenCalled()
    expect(readDeviceMotion()).toEqual({ motion: 'off', paused: true })
    off()
  })

  it('turns the record into pause reasons and the touch permission', () => {
    expect(devicePauses(DEFAULT_DEVICE_MOTION)).toEqual([])
    expect(devicePauses({ motion: 'auto', paused: true })).toEqual(['user'])
    expect(devicePauses({ motion: 'off', paused: false })).toEqual(['economy'])
    expect(devicePauses({ motion: 'on', paused: false, economy: 'auto' })).toEqual(['economy'])
    expect(deviceTouchMotion({ motion: 'on', paused: false })).toBe(true)
    expect(deviceTouchMotion({ motion: 'auto', paused: false })).toBe(false)
  })

  it('is the one store of the record: a write in this tab reaches every subscriber', () => {
    const first = vi.fn()
    const second = vi.fn()
    const offFirst = subscribeDeviceMotion(first)
    const offSecond = subscribeDeviceMotion(second)
    writeDeviceMotion({ motion: 'off' })
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(readDeviceMotion().motion).toBe('off')
    offFirst()
    offSecond()
  })

  it('keeps a write where storage throws, even with storage reads failing too', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const off = subscribeDeviceMotion(() => {})
    writeDeviceMotion({ motion: 'off' })
    expect(readDeviceMotion().motion).toBe('off')
    expect(devicePauses(readDeviceMotion())).toContain('economy')
    off()
  })
})
