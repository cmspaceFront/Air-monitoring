// EPSG:4326 longitude first in WMS 1.1.1. Same extent as the archive detail texture.
const service = 'https://view.eumetsat.int/geoserver/ows?'
const width = 1024, height = 1120
const bbox = '48,13,80,48'
const offset = 5 * 3600000
export const localTime = (ms: number) => new Date(ms + offset).toISOString().slice(0, 16)
export const firstSlot = '2020-08-01T05:00'

async function latest(signal: AbortSignal) {
  const r = await fetch(service + 'service=WMS&request=GetCapabilities', { signal, cache: 'no-store' })
  if (!r.ok) throw Error('WMS capabilities')
  const doc = new DOMParser().parseFromString(await r.text(), 'application/xml')
  const name = Array.from(doc.getElementsByTagNameNS('*', 'Name')).find(n => n.textContent === 'msg_iodc:clm')
  const dim = name?.parentElement?.getElementsByTagNameNS('*','Dimension')[0]
  const ms = Date.parse(dim?.getAttribute('default') || '')
  if (!Number.isFinite(ms)) throw Error('Missing satellite time')
  return ms
}

async function pixels(band: string, time: string, signal: AbortSignal) {
  const path = service + 'service=WMS&version=1.1.1&request=GetMap&layers=msg_iodc:' + band +
    '&styles=&srs=EPSG:4326&bbox=' + bbox +
    '&width=' + width +
    '&height=' + height +
    '&format=image/png&transparent=true&time=' + time
  const res = await fetch(path, { signal })
  if (!res.ok) throw Error('Satellite image')
  const img = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' })
  try {
    if (img.width !== width || img.height !== height) throw Error('Unexpected dimensions')
    const cv = document.createElement('canvas')
    cv.width = width
    cv.height = height
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0)
    return ctx.getImageData(0, 0, width, height)
  } finally { img.close() }
}

export async function regionalFrame(slot: string, signal: AbortSignal) {
  const end = await latest(signal)
  const ms = slot ? Date.parse(slot + ':00+05:00') : end
  if (ms > end || (slot && slot < firstSlot) || ms % 900000) throw Error('Unavailable slot')
  const time = new Date(ms).toISOString().replace('.000Z','Z')
  const hour = new Date(ms + offset).getUTCHours()
  const [mask, ir, vis] = await Promise.all([
    pixels('clm', time, signal),
    pixels('ir108', time, signal).catch(() => null),
    hour >= 6 && hour < 20 ? pixels('vis006', time, signal).catch(() => null) : null
  ])
  if (signal.aborted) throw Error('Canceled')
  let valid = 0
  const p = mask.data
  for (let i = 0; i < p.length; i += 4) {
    const cloud = p[i] === 255 && p[i+1] === 255 && p[i+2] === 255
    const clear = !p[i] && ((p[i+1] === 192 && !p[i+2]) || (!p[i+1] && p[i+2] === 255))
    if (!p[i+3] || !(cloud || clear)) {
      p[i] = p[i+1] = p[i+2] = p[i+3] = 0
      continue
    }
    valid++
    // CLM alone decides cloud presence. Radiances only modulate the visual texture.
    const thermal = ir?.data[i+3] ? ir.data[i] / 255 : 0
    const light = vis?.data[i+3] ? vis.data[i] / 255 : 0
    const intensity = !cloud ? 0 : !ir && !vis ? 255 : Math.round(135 + 120 * Math.min(1, Math.max(thermal,light)*1.25))
    p[i] = p[i+1] = p[i+2] = intensity
  }
  if (!valid) throw Error('No coverage')
  return { img: await createImageBitmap(mask), ms, bands: 'CLM' + (ir ? ' + IR' : '') + (vis ? ' + VIS' : '') }
}
