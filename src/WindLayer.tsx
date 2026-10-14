import { useEffect, useMemo } from 'react'
import { DomUtil } from 'leaflet'
import { useMap } from 'react-leaflet'
import { createWindInterpolator, type WindPoint } from './wind'
import { MAP_OVERLAY_COLORS } from './colors'

const PANE_NAME = 'windParticlePane'
const VISUAL_SPEED_FACTOR = 0.28
const TRAIL_FADE = 0.965

type Particle = { x: number; y: number; age: number }

function randomParticle(width: number, height: number): Particle {
  return { x: Math.random() * width, y: Math.random() * height, age: 30 + Math.random() * 140 }
}

export default function WindLayer({ points }: { points: WindPoint[] }) {
  const map = useMap()
  const interpolate = useMemo(() => createWindInterpolator(points), [points])

  useEffect(() => {
    let pane = map.getPane(PANE_NAME)
    if (!pane) {
      pane = map.createPane(PANE_NAME)
      pane.style.zIndex = '500'
      pane.style.pointerEvents = 'none'
    }
    const canvas = document.createElement('canvas')
    canvas.className = 'wind-particle-canvas'
    canvas.style.position = 'absolute'
    canvas.style.left = '0'
    canvas.style.top = '0'
    canvas.style.pointerEvents = 'none'
    pane.appendChild(canvas)
    map.attributionControl.addAttribution('Data angin: Open-Meteo')

    const ctx = canvas.getContext('2d')
    if (!ctx) return () => {
      map.attributionControl.removeAttribution('Data angin: Open-Meteo')
      pane?.removeChild(canvas)
    }
    let frame = 0
    let moving = false
    let particles: Particle[] = []
    let previousTime = 0

    const clear = () => {
      const size = map.getSize()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      canvas.width = Math.max(1, Math.round(size.x * (window.devicePixelRatio || 1)))
      canvas.height = Math.max(1, Math.round(size.y * (window.devicePixelRatio || 1)))
      canvas.style.width = `${size.x}px`
      canvas.style.height = `${size.y}px`
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]))
      ctx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1)
    }

    const stop = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      previousTime = 0
    }

    const animate = (time: number) => {
      frame = 0
      if (moving || document.hidden) return
      const size = map.getSize()
      const delta = previousTime ? Math.min(time - previousTime, 50) : 16
      previousTime = time

      ctx.globalCompositeOperation = 'destination-in'
      ctx.fillStyle = `rgba(0, 0, 0, ${TRAIL_FADE})`
      ctx.fillRect(0, 0, size.x, size.y)
      ctx.globalCompositeOperation = 'source-over'
      ctx.strokeStyle = MAP_OVERLAY_COLORS.windParticle
      ctx.lineWidth = 2
      ctx.beginPath()
      for (const particle of particles) {
        if (particle.age <= 0 || particle.x < 0 || particle.x >= size.x || particle.y < 0 || particle.y >= size.y) {
          Object.assign(particle, randomParticle(size.x, size.y))
          continue
        }
        const { lat, lng } = map.containerPointToLatLng([particle.x, particle.y])
        const { u, v } = interpolate(lat, lng)
        const motionFactor = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? VISUAL_SPEED_FACTOR * 0.55 : VISUAL_SPEED_FACTOR
        const nextX = particle.x + u * motionFactor * (delta / 16)
        const nextY = particle.y - v * motionFactor * (delta / 16)
        ctx.moveTo(particle.x, particle.y)
        ctx.lineTo(nextX, nextY)
        particle.x = nextX
        particle.y = nextY
        particle.age -= delta / 16
      }
      ctx.stroke()
      frame = requestAnimationFrame(animate)
    }

    const start = () => {
      if (moving || document.hidden || frame) return
      stop()
      clear()
      const size = map.getSize()
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const count = Math.min(reducedMotion ? 120 : 3000, Math.max(reducedMotion ? 30 : 40, Math.floor((size.x * size.y) / 1100)))
      particles = Array.from({ length: count }, () => randomParticle(size.x, size.y))
      frame = requestAnimationFrame(animate)
    }

    const onMoveStart = () => {
      moving = true
      stop()
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
    const onMoveEnd = () => {
      moving = false
      start()
    }
    const onVisibilityChange = () => {
      if (document.hidden) stop()
      else start()
    }
    const onResize = () => {
      stop()
      start()
    }

    map.on('movestart zoomstart', onMoveStart)
    map.on('moveend zoomend', onMoveEnd)
    map.on('resize', onResize)
    document.addEventListener('visibilitychange', onVisibilityChange)
    start()

    return () => {
      stop()
      map.off('movestart zoomstart', onMoveStart)
      map.off('moveend zoomend', onMoveEnd)
      map.off('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      map.attributionControl.removeAttribution('Data angin: Open-Meteo')
      pane?.removeChild(canvas)
    }
  }, [map, interpolate])

  return null
}
