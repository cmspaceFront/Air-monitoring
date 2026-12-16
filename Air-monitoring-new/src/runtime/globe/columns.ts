import { useEffect, useState, useRef } from 'react'
import type { attachClouds } from './renderer'
import { loadArcGISJSAPIModules } from 'jimu-arcgis'
import { fetchImageServer } from '../utils/imageServerSessionAuth'
import { GAS_COLOR_PALETTE, getFixedStretchRange } from '../utils/gasColorScale'

// One multipoint request per selection, restricted to the visible product and region.
export function useColumns(
  scene: any,
  enabled: boolean,
  area: any,
  gas: string,
  date: string,
  source: string | undefined,
  opacity: number,
  overlay: ReturnType<typeof attachClouds> | null,
  lifted: boolean,
) {
  const alpha = useRef(opacity)
  alpha.current = opacity
  const isRaised = useRef(false)
  const currentGraphics = useRef<any[]>([])
  useEffect(() => {
    if (isRaised.current) overlay?.gasOpacity(opacity / 100)
    for (const graphic of currentGraphics.current) {
      const layer = graphic.symbol.symbolLayers.getItemAt(0)
      const color = layer.material.color.clone()
      color.a = opacity / 100
      layer.material = { color }
    }
  }, [opacity, overlay])
  const [status, set] = useState('')
  useEffect(() => {
    if (!scene || !enabled || !area || !date) {
      set('')
      return
    }
    let active = true,
      graphics: any[] = [],
      handle: any,
      hidden: any
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 22000)
    set('…')
    const run = async () => {
      const [Graphic, Point, reactive] = await loadArcGISJSAPIModules([
        'esri/Graphic',
        'esri/geometry/Point',
        'esri/core/reactiveUtils',
      ])
      if (!active) return
      const valid = () =>
        scene.map.layers.find(
          (l: any) =>
            l.visible &&
            l.title?.includes('Atmosphere Gas Layer') &&
            l.mosaicRule?.where?.includes(gas + '_' + date),
        )
      const layer = await reactive.whenOnce(valid, { signal: ctrl.signal })
      if (!active || !layer) return
      const { box, targets } = area
      if (lifted) {
        if (!overlay) throw Error('WebGL')
        const img = document.createElement('canvas')
        const scale = 1440 / Math.max(box.width, box.height)
        img.width = Math.max(1, Math.round(box.width * scale))
        img.height = Math.max(1, Math.round(box.height * scale))
        const ctx = img.getContext('2d')!
        const [image, lv] = await Promise.all([
          layer.fetchImage(box, img.width, img.height, { signal: ctrl.signal }),
          scene.whenLayerView(layer),
        ])
        if (!active || valid() !== layer) return
        const mask = new Path2D()
        for (const row of targets) {
          for (const ring of row.geom.rings) {
            ring.forEach(([x, y]: number[], i: number) => {
              const u = ((x - box.xmin) / box.width) * img.width,
                v = ((box.ymax - y) / box.height) * img.height
              if (i === 0) mask.moveTo(u, v)
              else mask.lineTo(u, v)
            })
            mask.closePath()
          }
        }
        ctx.clip(mask, 'evenodd')
        ctx.drawImage(image, 0, 0, img.width, img.height)
        overlay.gasTexture(img, box)
        overlay.gasOpacity(alpha.current / 100)
        isRaised.current = true
        hidden = lv
        lv.visible = false
        set('✓')
        handle = reactive.watch(valid, (next: any) => {
          if (next !== layer && active) {
            overlay.gasOpacity(0)
            isRaised.current = false
            lv.visible = undefined
            set('error')
          }
        })
        return
      }
      const points: number[][] = []
      const inside = (x: number, y: number) =>
        targets.some((row: any) =>
          row.geom.contains(new Point({ x, y, spatialReference: box.spatialReference })),
        )
      const step = Math.max(box.width, box.height) / 16
      if (!step) throw Error('Extent')
      for (let ix = 0; ix < 16; ix++) {
        for (let iy = 0; iy < 16; iy++) {
          const x = box.xmin + (ix + 0.5) * step,
            y = box.ymin + (iy + 0.5) * step
          if (x < box.xmax && y < box.ymax && inside(x, y)) points.push([x, y])
        }
      }
      if (!points.length) throw Error('Empty area')
      const response = await fetchImageServer(layer.url.replace(/\/$/, '') + '/getSamples', {
        method: 'POST',
        signal: ctrl.signal,
        body: new URLSearchParams({
          f: 'json',
          geometryType: 'esriGeometryMultipoint',
          geometry: JSON.stringify({ points, spatialReference: box.spatialReference.toJSON() }),
          returnFirstValueOnly: 'true',
          mosaicRule: JSON.stringify(layer.mosaicRule.toJSON()),
          interpolation: 'RSP_NearestNeighbor',
        }),
      })
      if (!response.ok) throw Error('Samples')
      const json = await response.json()
      if (!active || valid() !== layer) return
      const samples = (json.samples || []).filter(
        (s: any) =>
          s.value != null &&
          String(s.value).trim() !== '' &&
          isFinite(Number(s.value)) &&
          Number(s.value) > -1e20 &&
          s.location &&
          inside(s.location.x, s.location.y),
      )
      if (!samples.length) throw Error('No samples')
      const values = samples.map((s: any) => +s.value)
      const range = getFixedStretchRange(gas) || { min: Math.min(...values), max: Math.max(...values) }
      graphics = samples.map((s: any) => {
        const f = Math.min(1, Math.max(0, (+s.value - range.min) / (range.max - range.min || 1)))
        const color = GAS_COLOR_PALETTE[Math.round(f * (GAS_COLOR_PALETTE.length - 1))]
        return new Graphic({
          geometry: new Point({ x: s.location.x, y: s.location.y, spatialReference: box.spatialReference }),
          attributes: { gas, date, value: +s.value },
          symbol: {
            type: 'point-3d',
            symbolLayers: [
              {
                type: 'object',
                resource: { primitive: 'cylinder' },
                width: step * 0.34,
                depth: step * 0.34,
                height: step * (0.045 + f * 1.6),
                anchor: 'bottom',
                material: { color: [...color, alpha.current / 100] },
              },
            ],
          },
        })
      })
      currentGraphics.current = graphics
      scene.graphics.addMany(graphics)
      set(String(graphics.length))
      handle = reactive.watch(valid, (next: any) => {
        if (next !== layer && active) {
          scene.graphics.removeMany(graphics)
          set('error')
        }
      })
    }
    void run()
      .catch(() => {
        if (active) set('error')
      })
      .finally(() => clearTimeout(timer))
    return () => {
      active = false
      ctrl.abort()
      clearTimeout(timer)
      handle?.remove()
      currentGraphics.current = []
      if (isRaised.current) {
        overlay?.gasOpacity(0)
        isRaised.current = false
      }
      if (hidden && !hidden.destroyed) hidden.visible = undefined
      if (!scene.destroyed) scene.graphics.removeMany(graphics)
    }
  }, [scene, enabled, area, gas, date, source, overlay, lifted])
  return status
}
