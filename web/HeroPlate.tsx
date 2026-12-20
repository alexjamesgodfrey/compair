import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import config from '../config/competition.ts'

type OrientationAPI = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<PermissionState>
}
const limit = (value: number) => Math.max(-1, Math.min(1, value))
const rad = Math.PI / 180

// Resolve gravity into screen coordinates so crossing upright and switching
// between portrait and landscape don't flip the plate.
function pose(event: DeviceOrientationEvent) {
  if (event.beta == null || event.gamma == null) return
  const b = event.beta * rad,
    g = event.gamma * rad
  const angle = (screen.orientation?.angle ?? window.orientation ?? 0) * rad
  const x = Math.cos(b) * Math.sin(g),
    y = Math.sin(b)
  const side = x * Math.cos(angle) + y * Math.sin(angle)
  const forward = y * Math.cos(angle) - x * Math.sin(angle)
  return { side, pitch: Math.atan2(forward, Math.cos(b) * Math.cos(g)), angle }
}
function tilt(el: HTMLDivElement, x: number, y: number) {
  el.style.setProperty('--yaw', (x * 9).toFixed(2) + 'deg')
  el.style.setProperty('--pitch', (-y * 7).toFixed(2) + 'deg')
  el.style.setProperty('--gloss', (50 - 42 * x - 12 * y).toFixed(1) + '%')
  el.style.setProperty('--shine', Math.min(0.64, 0.02 + Math.hypot(x, y) * 0.78).toFixed(2))
}

export function HeroPlate() {
  const art = useRef<HTMLDivElement>(null)
  const [canAsk, ask] = useState(false)
  const [permission, allow] = useState<PermissionState>('prompt')
  const api = window.DeviceOrientationEvent as OrientationAPI | undefined
  useEffect(() => {
    const el = art.current!
    const motion = matchMedia('(any-pointer: coarse) and (prefers-reduced-motion: no-preference)')
    let neutral: ReturnType<typeof pose>,
      frame = 0
    function sample(event: DeviceOrientationEvent) {
      const p = pose(event)
      if (!p || el.hasAttribute('data-touch')) return
      if (!neutral || p.angle !== neutral.angle) neutral = p
      const x = limit((p.side - neutral.side) * 3.5)
      const y = limit(Math.sin(p.pitch - neutral.pitch) * 3.2)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        el.dataset.sensor = ''
        tilt(el, x, y)
      })
    }
    function stop() {
      window.removeEventListener('deviceorientation', sample)
      cancelAnimationFrame(frame)
      neutral = undefined
      delete el.dataset.sensor
    }
    function sync() {
      stop()
      const enabled = !!api && motion.matches && window.isSecureContext && !document.hidden
      const needsTap = !!api?.requestPermission && permission === 'prompt'
      ask(enabled && needsTap)
      if (enabled && !needsTap && permission !== 'denied')
        window.addEventListener('deviceorientation', sample)
    }
    sync()
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      stop()
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [api, permission])
  async function enable() {
    if (!api?.requestPermission) return
    try {
      allow(await api.requestPermission())
    } catch {
      allow('denied')
    }
  }
  function follow(event: PointerEvent<HTMLDivElement>) {
    const el = event.currentTarget
    if (event.pointerType !== 'mouse') el.dataset.touch = ''
    const box = el.getBoundingClientRect()
    tilt(
      el,
      limit(((event.clientX - box.left) / box.width) * 2 - 1),
      limit(((event.clientY - box.top) / box.height) * 2 - 1)
    )
  }
  function release() {
    const el = art.current
    if (el?.hasAttribute('data-touch')) {
      delete el.dataset.touch
      tilt(el, 0, 0)
    }
  }
  return (
    <div
      ref={art}
      className="heroArt"
      onPointerDown={follow}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
    >
      <div className="plateFace">
        <img
          src="/plate.webp"
          alt={[config.art.top, config.title, config.year, config.art.bottom].join(' · ')}
          width="1600"
          height="800"
          fetchPriority="high"
          draggable={false}
        />
      </div>
      {canAsk && (
        <button
          className="enableTilt"
          type="button"
          onClick={enable}
          aria-label="Enable phone tilt for the plate"
        >
          <span>Tap to tilt</span>
        </button>
      )}
    </div>
  )
}
