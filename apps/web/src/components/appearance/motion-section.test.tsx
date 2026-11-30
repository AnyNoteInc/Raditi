// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { appearanceText } from './appearance-texts'
import {
  devicePauses,
  readDeviceMotion,
  resetDeviceMotionForTests,
  writeDeviceMotion,
} from './backdrop/device-motion'
import { MotionSection } from './motion-section'

beforeEach(() => {
  window.localStorage.clear()
  resetDeviceMotionForTests()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('«Анимировать фон на этом устройстве» (docs/plan/109-appearance.md, §B.5, Оф12)', () => {
  it('stops the background of the shell even where storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    render(<MotionSection spec={{ v: 1 }} onChange={() => {}} />)
    const toggle = screen.getByRole('switch', { name: appearanceText.deviceMotion })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    // The store the shell and the engine read hears the same choice.
    expect(devicePauses(readDeviceMotion())).toContain('economy')
  })

  it('turns motion on and lifts the stop of the governor', () => {
    writeDeviceMotion({ motion: 'auto', paused: true, economy: 'auto' })
    render(<MotionSection spec={{ v: 1 }} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: appearanceText.deviceEconomyOn }))
    expect(readDeviceMotion()).toEqual({ motion: 'auto', paused: true })

    act(() => writeDeviceMotion({ motion: 'off', economy: 'auto' }))
    expect(screen.getByRole('switch', { name: appearanceText.deviceMotion })).not.toBeChecked()
    fireEvent.click(screen.getByRole('switch', { name: appearanceText.deviceMotion }))
    expect(readDeviceMotion()).toEqual({ motion: 'on', paused: true })
  })
})
