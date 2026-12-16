import { useEffect, useRef, useState } from 'react'
import { loadArcGISJSAPIModules } from 'jimu-arcgis'
import { getOriginalRasterSize, sampleBilinear } from '../hooks/useWindCanvas'
import { fetchWindDataFromImageServer, WindHeight } from '../utils/imageServerWindLoader'
import { WIND_IMAGE_SERVER_URL as url } from '../serviceUrls'

type View = __esri.SceneView | __esri.MapView
type Field = { width: number; height: number; u: Float32Array; v: Float32Array }
type Bounds = { minLon: number; maxLon: number; minLat: number; maxLat: number }

// Build a screen-space velocity field once per stationary camera. The sampled U/V
// components stay in m/s. Only the visual displacement is scaled to CSS pixels.
export function projectField(view: View, field: Field, b: Bounds, Point: any) {
  const { width: w, height: h } = view
  const pitch = Math.max(44, Math.sqrt((w * h) / 850))
  const nx = Math.ceil(w / pitch) + 1,
    ny = Math.ceil(h / pitch) + 1
  const dx = w / (nx - 1),
    dy = h / (ny - 1)
  const vx = new Float32Array(nx * ny).fill(NaN),
    vy = new Float32Array(nx * ny).fill(NaN)
  const cells: number[] = []
  const target = new Point({ x: 0, y: 0, spatialReference: { wkid: 4326 } })
  const stride = Math.max(0.2, Math.min(4000, view.scale * 0.0015))
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = Math.min(w - 1, i * dx),
        y = Math.min(h - 1, j * dy)
      const p = view.toMap({ x, y } as any)
      if (!p) continue
      const lon = p.longitude,
        lat = p.latitude
      const gx = ((lon - b.minLon) / (b.maxLon - b.minLon)) * (field.width - 1)
      const gy = ((b.maxLat - lat) / (b.maxLat - b.minLat)) * (field.height - 1)
      const u = sampleBilinear(field.u, gx, gy, field.width, field.height)
      const v = sampleBilinear(field.v, gx, gy, field.width, field.height)
      const speed = Math.hypot(u, v)
      if (!Number.isFinite(speed) || speed < 0.01 || speed > 200) continue
      const dl = stride / (111320 * speed)
      target.x = lon + (dl * u) / Math.max(0.1, Math.cos((lat * Math.PI) / 180))
      target.y = lat + dl * v
      if (view.type === '3d') target.z = p.z || 0
      const from = view.toScreen(p),
        to = view.toScreen(target)
      if (!from || !to) continue
      const sx = to.x - from.x,
        sy = to.y - from.y
      const length = Math.hypot(sx, sy)
      if (!Number.isFinite(length) || length < 0.001) continue
      const rate = (34 + Math.min(98, 8 * speed)) / length
      const k = j * nx + i
      vx[k] = sx * rate
      vy[k] = sy * rate
      if (i && j && isFinite(vx[k - 1] + vx[k - nx] + vx[k - nx - 1])) cells.push(k - nx - 1)
    }
  return { vx, vy, cells, nx, ny, dx, dy }
}

export function useSceneWind(
  view: View | null | undefined,
  enabled: boolean,
  date: string,
  hour: number,
  height: WindHeight,
  speed: number,
  dark: boolean,
) {
  const [busy, setBusy] = useState(false)
  const options = useRef({ speed, dark })
  options.current = { speed, dark }
  useEffect(() => {
    if (!view || !enabled || !date || !view.container || view.destroyed) {
      setBusy(false)
      return
    }
    const scene = view
    const ctrl = new AbortController()
    let raf = 0
    const canvas = document.createElement('canvas')
    canvas.className = 'air-flow'
    const ctx = canvas.getContext('2d')!
    const root = (scene.container as HTMLElement).parentElement!
    root.appendChild(canvas)
    setBusy(true)
    async function start() {
      const [{ bounds: b, width, height: rows }, [Point]] = await Promise.all([
        getOriginalRasterSize(url),
        loadArcGISJSAPIModules(['esri/geometry/Point']),
      ])
      if (ctrl.signal.aborted) return
      let result = await fetchWindDataFromImageServer(
        url,
        b,
        { width, height: rows },
        date,
        hour,
        true,
        ctrl.signal,
        height,
      )
      // A switch of views can cancel the shared loader while this subscriber is waiting.
      if (!result && !ctrl.signal.aborted)
        result = await fetchWindDataFromImageServer(
          url,
          b,
          { width, height: rows },
          date,
          hour,
          true,
          ctrl.signal,
          height,
        )
      if (ctrl.signal.aborted || scene.destroyed || !scene.container) return
      if (!result) throw Error('Wind')
      const data: Field = result
      const particles = Array.from({ length: 4200 }, () => ({ x: 0, y: 0, age: 0 }))
      let field: ReturnType<typeof projectField> | undefined
      let last = 0, retryAt = 0
      let previous: {
        w: number; h: number; dpr: number; x: number; y: number; z: number
        scale: number; heading: number; tilt: number; fov: number
      } | undefined
      function frame(now: number) {
        if (ctrl.signal.aborted || scene.destroyed || !scene.container) return
        raf = requestAnimationFrame(frame)
        if (now - last < 31) return
        const dt = Math.min(55, now - last) * 0.001
        last = now
        const w = scene.width,
          h = scene.height
        if (document.hidden) return
        const cam = scene.type === '3d' ? scene.camera : null
        const pos = cam ? cam.position : scene.center
        const scale = scene.scale
        if (!w || !h || !pos || !(scale > 0) || (cam && pos.z > 7000000)) {
          if (field) ctx.clearRect(0, 0, canvas.width, canvas.height)
          field = undefined
          return
        }
        // Layer updates (including hover graphics) do not change screen coordinates.
        const dpr = Math.min(1.5, devicePixelRatio || 1)
        const x = pos.x, y = pos.y, z = cam ? pos.z : 0
        const heading = scene.type === '2d' ? scene.rotation : cam?.heading ?? 0
        const tilt = cam?.tilt ?? 0, fov = cam?.fov ?? 0
        const epsilon = scale * 0.00006
        const tolerance = pos.spatialReference?.isGeographic ? epsilon / 111320 : epsilon
        const moved = !previous || previous.w !== w || previous.h !== h || previous.dpr !== dpr ||
          Math.abs(previous.x - x) > tolerance || Math.abs(previous.y - y) > tolerance ||
          Math.abs(previous.z - z) > epsilon || Math.abs(previous.scale - scale) > scale * 0.0001 ||
          Math.abs(previous.heading - heading) > 0.002 || Math.abs(previous.tilt - tilt) > 0.002 ||
          Math.abs(previous.fov - fov) > 0.002
        if (!field || moved || (!field.cells.length && now > retryAt)) {
          if (!scene.stationary || scene.interacting || scene.animation) {
            if (field) ctx.clearRect(0, 0, canvas.width, canvas.height)
            field = undefined
            return
          }
          const width = Math.round(w * dpr), height = Math.round(h * dpr)
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width
            canvas.height = height
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          } else {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            ctx.clearRect(0, 0, w, h)
          }
          field = projectField(scene, data, b, Point)
          retryAt = now + 2000
          particles.forEach((p) => (p.age = 0))
          previous = { w, h, dpr, x, y, z, scale, heading, tilt, fov }
        }
        const { cells, vx, vy, nx, ny, dx, dy } = field
        if (!cells.length) return
        const density = scene.scale < 1200000 ? 520 : 720
        const count = Math.max(
          120,
          Math.min(particles.length, Math.round((cells.length * dx * dy) / density)),
        )
        ctx.globalCompositeOperation = 'destination-out'
        ctx.fillStyle = 'rgba(0,0,0,.22)'
        ctx.fillRect(0, 0, w, h)
        ctx.globalCompositeOperation = 'source-over'
        ctx.beginPath()
        for (let i = 0; i < count; i++) {
          const p = particles[i]
          if (p.age <= 0) {
            const k = cells[Math.floor(Math.random() * cells.length)]
            p.x = ((k % nx) + Math.random()) * dx
            p.y = (Math.floor(k / nx) + Math.random()) * dy
            p.age = 25 + Math.random() * 65
          }
          const x = p.x / dx,
            y = p.y / dy
          const a = sampleBilinear(vx, x, y, nx, ny),
            d = sampleBilinear(vy, x, y, nx, ny)
          if (!Number.isFinite(a + d)) {
            p.age = 0
            continue
          }
          ctx.moveTo(p.x, p.y)
          p.x += a * dt * options.current.speed
          p.y += d * dt * options.current.speed
          ctx.lineTo(p.x, p.y)
          p.age--
        }
        ctx.lineCap = 'round'
        ctx.globalCompositeOperation = 'destination-over'
        ctx.lineWidth = 3.1
        ctx.strokeStyle = options.current.dark ? 'rgba(235,252,255,.52)' : 'rgba(3,22,45,.61)'
        ctx.stroke()
        ctx.globalCompositeOperation = 'source-over'
        ctx.lineWidth = 1.65
        ctx.strokeStyle = options.current.dark ? '#00132b' : '#edffff'
        ctx.stroke()
      }
      raf = requestAnimationFrame(frame)
    }
    start()
      .catch(() => {
        if (!ctrl.signal.aborted) root.setAttribute('data-wind-error', '1')
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(false)
      })
    return () => {
      ctrl.abort()
      cancelAnimationFrame(raf)
      canvas.remove()
      root.removeAttribute('data-wind-error')
    }
  }, [view, enabled, date, hour, height])
  return busy
}
