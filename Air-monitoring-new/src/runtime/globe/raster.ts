import { palette } from './palette'
export const liveUrl = 'https://clouds.matteason.co.uk/images/4096x2048/clouds.jpg'
const base = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/MODIS_Aqua_Cloud_Fraction_Day/default/'
async function bitmap(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw Error(String(res.status))
  return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' })
}
// Sparse 2-level RGB lookup. Convert only one 512px tile per task.
const lookup: Array<Uint16Array | undefined> = []
for (const [rgb, pct] of Object.entries(palette)) {
  const hi = Number(rgb) >>> 8
  const row = lookup[hi] || (lookup[hi] = new Uint16Array(256))
  row[Number(rgb) & 255] = 1 + Math.round((255 * pct) / 100)
}
async function mosaic(day: string, signal: AbortSignal, detail: boolean) {
  // Level 5 covers 54–81 E and 36–54 N. The global overview at level 2 has a partial final row.
  const size = 512,
    cols = detail ? 3 : 5,
    rows = detail ? 2 : 3
  const cv = document.createElement('canvas')
  cv.width = cols * size
  cv.height = detail ? 1024 : 1280
  const ctx = cv.getContext('2d', { willReadFrequently: true })!
  let next = 0,
    valid = 0
  async function worker() {
    while (next < rows * cols) {
      if (signal.aborted) throw Error('Canceled')
      const i = next++,
        x = i % cols,
        y = Math.floor(i / cols)
      const id = detail ? '5/' + (4 + y) + '/' + (26 + x) : '2/' + y + '/' + x
      const tile = await bitmap(base + day + '/2km/' + id + '.png', signal)
      try {
        if (signal.aborted || tile.width !== size || tile.height !== size) throw Error('Tile unavailable')
        const left = x * size,
          top = y * size
        ctx.drawImage(tile, left, top)
        const frame = ctx.getImageData(left, top, size, Math.min(size, cv.height - top))
        const p = frame.data
        for (let j = 0; j < p.length; j += 4) {
          const code = lookup[(p[j] << 8) | p[j + 1]]?.[p[j + 2]]
          if (!p[j + 3] || !code) {
            p[j] = p[j + 1] = p[j + 2] = p[j + 3] = 0
            continue
          }
          p[j] = p[j + 1] = p[j + 2] = code - 1
          valid++
        }
        ctx.putImageData(frame, left, top)
      } finally {
        tile.close()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  if (!valid || signal.aborted) throw Error('No coverage')
  return createImageBitmap(cv)
}
export async function loadRaster(day: string, signal: AbortSignal, url = liveUrl) {
  if (day) return mosaic(day, signal, false)
  const img = await bitmap(url || liveUrl, signal)
  if (img.width !== img.height * 2) {
    img.close()
    throw Error('Expected global raster')
  }
  return img
}
export const loadDetail = (day: string, signal: AbortSignal) => mosaic(day, signal, true)
