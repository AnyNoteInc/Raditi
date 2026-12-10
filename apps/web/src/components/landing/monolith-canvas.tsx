'use client'

import { useEffect, useRef } from 'react'

import styles from './monolith.module.css'

/**
 * Interactive magnetic force-field behind the Monolith hero (docs/plan/116-landing-monolith.md).
 * Draws architectural grid vectors in `--raditi-rule-ink` and `--raditi-marker` that react to the
 * pointer. Under reduced motion it draws a single calm static field without an animation loop.
 */
export function MonolithCanvas() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 0
    let height = 0
    let frame = 0
    let phase = 0
    const pointer = { x: -999, y: -999 }

    const resize = () => {
      const parent = canvas.parentElement
      if (!parent) return
      const rect = parent.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = () => {
      ctx.clearRect(0, 0, width, height)
      const step = 54
      for (let x = step / 2; x < width; x += step) {
        for (let y = step / 2; y < height; y += step) {
          const dx = pointer.x - x
          const dy = pointer.y - y
          const dist = Math.hypot(dx, dy)
          const influence = Math.max(0, 1 - dist / 240)
          const angle =
            influence > 0.01
              ? Math.atan2(dy, dx) + Math.sin(phase + (x + y) * 0.008) * 0.35
              : Math.sin(phase + (x + y) * 0.008) * 0.45
          const len = 7 + influence * 16

          ctx.save()
          ctx.translate(x, y)
          ctx.rotate(angle)
          ctx.beginPath()
          ctx.moveTo(-len / 2, 0)
          ctx.lineTo(len / 2, 0)
          ctx.strokeStyle =
            influence > 0.35
              ? `rgba(255, 197, 71, ${(0.25 + influence * 0.7).toFixed(2)})`
              : `rgba(90, 60, 40, ${(0.36 + influence * 0.4).toFixed(2)})`
          ctx.lineWidth = 1 + influence * 1.5
          ctx.stroke()
          ctx.restore()
        }
      }
      if (!reduceQuery.matches) {
        phase += 0.014
        frame = window.requestAnimationFrame(draw)
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (reduceQuery.matches) return
      const rect = canvas.getBoundingClientRect()
      pointer.x = event.clientX - rect.left
      pointer.y = event.clientY - rect.top
    }

    const onPointerLeave = () => {
      pointer.x = -999
      pointer.y = -999
    }

    const onReduceChange = () => {
      window.cancelAnimationFrame(frame)
      frame = 0
      draw()
    }

    resize()
    draw()
    window.addEventListener('resize', resize)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave)
    reduceQuery.addEventListener('change', onReduceChange)

    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerleave', onPointerLeave)
      reduceQuery.removeEventListener('change', onReduceChange)
    }
  }, [])

  return <canvas ref={ref} className={styles.heroCanvas} aria-hidden="true" />
}
