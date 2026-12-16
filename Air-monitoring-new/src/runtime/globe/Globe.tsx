/** @jsx jsx */
/** @jsxFrag React.Fragment */
import { jsx } from 'jimu-core'
import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { loadArcGISJSAPIModules } from 'jimu-arcgis'
import { loadAdminBoundaries } from '../utils/adminBoundaries'
import { fetchMethaneRasters } from '../services/methaneMosaicService'
import { attachClouds } from './renderer'
import { regionalFrame, localTime, firstSlot } from './iodc'
import { loadRaster, loadDetail } from './raster'
import { useColumns } from './columns'
import './globe.css'

interface Props {
  host: React.RefObject<HTMLDivElement>
  controlsHost: HTMLDivElement | null
  view: __esri.MapView
  setScene: (v: __esri.SceneView | null) => void
  locale: string
  region: string
  locked?: string | null
  country: string
  date: string
  gas: string
  source?: string
  url?: string
  onSelect?: (v: string) => void
  identify: (x: number, y: number) => void
  clear: () => void
  close: () => void
  methane: boolean
  emitId?: number | null
  onEmit?: (id: number) => void
  opacity: number
}
const labels: Record<string, string[]> = {
  ru: [
    'Атмосфера',
    'Последний снимок',
    'Архив',
    'Облачность',
    'День / ночь',
    'Сетка',
    'К региону',
    'Нет снимка',
    'Повторить',
    'Нет границ',
    'Столбцы газа',
    'Высота условная',
    'Нет проб',
    'Штриховка — нет данных',
    'Сцена недоступна',
    'Весь мир',
    'Над землей',
    'Рельеф',
    'Слой недоступен',
    'Исходный',
    'Мягкий',
  ],
  en: [
    'Atmosphere',
    'Latest',
    'Archive',
    'Clouds',
    'Day / night',
    'Grid',
    'Region',
    'No image',
    'Retry',
    'No borders',
    'Gas columns',
    'Relative height',
    'No samples',
    'Hatching indicates gaps',
    'Scene unavailable',
    'World',
    'Above ground',
    'Terrain',
    'Layer unavailable',
    'Original',
    'Soft',
  ],
  'uz-Latn': [
    'Atmosfera',
    'Oxirgi tasvir',
    'Arxiv',
    'Bulutlilik',
    'Kun / tun',
    'Tarmoq',
    'Hudud',
    'Tasvir yo‘q',
    'Qayta urinish',
    'Chegaralar yo‘q',
    'Gaz ustunlari',
    'Shartli balandlik',
    'Namuna yo‘q',
    'Shtrix — ma’lumot yo‘q',
    'Sahna ochilmadi',
    'Dunyo',
    'Yer ustida',
    'Relyef',
    'Qatlam mavjud emas',
    'Asl',
    'Yumshoq',
  ],
  'uz-Cyrl': [
    'Атмосфера',
    'Охирги тасвир',
    'Архив',
    'Булутлилик',
    'Кун / тун',
    'Тармоқ',
    'Ҳудуд',
    'Тасвир йўқ',
    'Қайта уриниш',
    'Чегаралар йўқ',
    'Газ устунлари',
    'Шартли баландлик',
    'Намуна йўқ',
    'Штрих — маълумот йўқ',
    'Саҳна очилмади',
    'Дунё',
    'Ер устида',
    'Рельеф',
    'Қатлам мавжуд эмас',
    'Асл',
    'Юмшоқ',
  ],
}
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const groups: Record<string, string> = { uz: 'UZB', om: 'Oman', ae: 'United Arab Emirates' }
const centers: Record<string, number[]> = { uz: [64.5, 41.5], om: [56, 21], ae: [54, 24] }
export default function Globe(props: Props) {
  const current = useRef(props)
  current.current = props
  const { host, view, locale, date, url, region, country, locked, gas, source, methane, emitId } = props
  const t = labels[locale] || labels.en
  const canvas = useRef<HTMLCanvasElement>(null)
  const [scene, setScene] = useState<any>(null)
  const [renderError, markRenderError] = useState(false)
  const [overlay, setOverlay] = useState<ReturnType<typeof attachClouds> | null>(null)
  const [panel, show] = useState(false)
  const [preferLocal, setLocal] = useState(true)
  const regional = country === 'uz' && preferLocal
  const [clock, setClock] = useState('14:00')
  const [stamp, setStamp] = useState('')
  const [archive, setArchive] = useState(false)
  const [day, setDay] = useState(date || iso(Date.now() - 86400000))
  const [alpha, setAlpha] = useState(45)
  const [soft, setSoft] = useState(true)
  const loaded = useRef('')
  const [clouds, toggle] = useState(true)
  const [grid, setGrid] = useState(false)
  const [night, setNight] = useState(false)
  const [retry, reload] = useState(0)
  const [home, recenter] = useState(0)
  const [status, setStatus] = useState('loading')
  const [fatal, setFatal] = useState(false)
  const [boundaryRetry, refreshBoundaries] = useState(0)
  const [missing, noBorders] = useState(false)
  const [mode, setMode] = useState('ground')
  const columns = mode === 'columns'
  const [extent, setExtent] = useState<any>(null)
  const [hover, setHover] = useState('')
  const borders = useRef<any[]>([])
  const key = archive ? day : ''
  const slot = regional && key ? key + 'T' + clock : ''
  const columnStatus = useColumns(
    scene,
    mode !== 'ground' && !!gas && !methane,
    extent,
    gas,
    date,
    source,
    props.opacity,
    overlay,
    mode === 'lift',
  )
  useEffect(() => {
    if (date) setDay(date)
  }, [date])
  useEffect(() => {
    if (!view || !host.current) return
    let alive = true,
      s: any,
      fx: ReturnType<typeof attachClouds> | undefined
    let highlight: any,
      active: any,
      frame = 0
    const handles: any[] = []
    const timeout = window.setTimeout(() => {
      if (alive && !s?.ready) setFatal(true)
    }, 30000)
    const open = async () => {
      const [SceneView, Graphic, external] = await loadArcGISJSAPIModules([
        'esri/views/SceneView',
        'esri/Graphic',
        'esri/views/3d/externalRenderers',
      ])
      if (!alive) return
      s = new SceneView({
        container: host.current,
        map: view.map,
        viewingMode: 'global',
        qualityProfile: 'medium',
        camera: { position: { longitude: 35, latitude: 26, z: 20500000 }, tilt: 0, heading: 0 },
        ui: { components: ['attribution'] },
        environment: {
          starsEnabled: true,
          atmosphereEnabled: true,
          atmosphere: { quality: 'high' },
          lighting: { type: 'virtual', directShadowsEnabled: false },
        },
        popupEnabled: false,
      })
      await s.when()
      if (!alive) return
      clearTimeout(timeout)
      setFatal(false)
      setScene(s)
      current.current.setScene(s)
      try {
        fx = attachClouds(canvas.current!, s, external)
        setOverlay(fx)
      } catch {
        markRenderError(true)
        setStatus('error')
      }
      let tracking = false
      const clear = () => {
        if (!tracking) return
        tracking = false
        if (highlight) s.graphics.remove(highlight)
        highlight = null
        active = null
        setHover('')
        current.current.clear()
      }
      const find = (pt: any) =>
        pt && borders.current.find((b) => b.geom.extent.contains(pt) && b.geom.contains(pt))
      let pointerX = 0, pointerY = 0, lastPick = -Infinity
      const pick = (now: number) => {
        if (now - lastPick < 31) {
          frame = requestAnimationFrame(pick)
          return
        }
        frame = 0
        lastPick = now
        if (!alive || s.interacting) return
        const pt = s.toMap({ x: pointerX, y: pointerY })
        const item = pt && active && borders.current.includes(active) &&
          active.geom.extent.contains(pt) && active.geom.contains(pt) ? active : find(pt)
        if (!pt || (current.current.locked && !item)) {
          clear()
          return
        }
        tracking = true
        if (active !== item) {
          active = item
          setHover(item?.name || '')
          if (item && !current.current.methane) {
            if (highlight) {
              highlight.geometry = item.geom
            } else {
              highlight = new Graphic({
                geometry: item.geom,
                symbol: {
                  type: 'simple-fill',
                  color: [56, 208, 244, 0.09],
                  outline: { color: '#77e5ff', width: 1.6 },
                },
              })
              s.graphics.add(highlight)
            }
          } else if (highlight) {
            s.graphics.remove(highlight)
            highlight = null
          }
        }
        current.current.identify(pt.longitude, pt.latitude)
      }
      handles.push(
        s.on('pointer-move', (e: any) => {
          pointerX = e.x
          pointerY = e.y
          if (!frame) frame = requestAnimationFrame(pick)
        }),
        s.on('pointer-leave', () => {
          cancelAnimationFrame(frame)
          frame = 0
          clear()
        }),
        s.on('click', async (e: any) => {
          const p = current.current
          if (p.methane) {
            const layers = s.map.layers
              .toArray()
              .filter((l: any) => /^EMIT CH4 (Markers|Polygons)/.test(l.title))
            if (!layers.length) return
            const result = await s.hitTest(e, { include: layers }).catch(() => null)
            const a = result?.results?.[0]?.graphic?.attributes
            const id = a?.OBJECTID ?? a?.objectid ?? a?.objectId
            if (alive && id != null && current.current.methane) p.onEmit?.(Number(id))
            return
          }
          const item = find(e.mapPoint)
          if (!p.locked && item) p.onSelect?.(item.id)
        }),
        s.watch('fatalError', (err: any) => {
          if (err && alive) setFatal(true)
        }),
      )
    }
    void open().catch(() => {
      if (alive) setFatal(true)
    })
    return () => {
      alive = false
      clearTimeout(timeout)
      cancelAnimationFrame(frame)
      handles.forEach((h) => h.remove())
      fx?.destroy()
      if (s) {
        s.map = null
        s.destroy()
      }
      current.current.setScene(null)
    }
  }, [view])
  useEffect(() => {
    if (!scene) return
    let alive = true,
      lockHandle: any,
      retryTimer = 0
    borders.current = []
    setExtent(null)
    setHover('')
    const id = locked || region
    const center = centers[country] || centers.uz
    const fly = async () => {
      const [data, [Polygon]] = await Promise.all([
        loadAdminBoundaries(),
        loadArcGISJSAPIModules(['esri/geometry/Polygon']),
      ])
      if (!alive) return
      const rows = (data?.features || [])
        .filter(
          (f) =>
            f.attributes.shapeGroup === groups[country] && (!locked || f.attributes.region_soato === locked),
        )
        .map((f) => ({
          id: f.attributes.region_soato,
          name: f.attributes.shapeName,
          geom: new Polygon({ rings: f.geometry.rings, spatialReference: data!.spatialReference }),
        }))
      borders.current = rows
      const targets = id && id !== 'all' ? rows.filter((row) => row.id === id) : rows
      let box: any = null
      for (const row of targets) box = box ? box.union(row.geom.extent) : row.geom.extent.clone()
      noBorders(!box)
      if (!box && boundaryRetry < 3) {
        retryTimer = window.setTimeout(() => refreshBoundaries((n) => n + 1), 2000 * (boundaryRetry + 1))
        if (locked) return
      } else if (locked && !box) {
        current.current.close()
        return
      }
      setExtent(box ? { box, targets } : null)
      const target = box
        ? { target: box.clone().expand(1.22), tilt: 12, heading: 0 }
        : { center, scale: 11000000, tilt: 0 }
      if (locked) {
        await scene.goTo(target, { animate: false })
        if (!alive) return
        const limit = box.clone().expand(1.3)
        const maxScale = scene.scale * 1.3
        lockHandle = scene.watch('stationary', (still: boolean) => {
          if (still && alive && (!limit.contains(scene.center) || scene.scale > maxScale))
            void scene.goTo(target, { animate: false }).catch(() => {})
        })
      } else await scene.goTo(target, { duration: home ? 850 : 1800, easing: 'in-out-cubic' })
    }
    void fly().catch((err) => {
      if (alive && err?.name !== 'AbortError') noBorders(true)
    })
    return () => {
      alive = false
      clearTimeout(retryTimer)
      lockHandle?.remove()
    }
  }, [scene, region, country, locked, home, boundaryRetry])
  useEffect(() => {
    overlay?.country(region === 'all' && !locked ? extent : null)
  }, [overlay, region, extent, locked])
  useEffect(() => {
    if (!scene || !methane || emitId == null) return
    let live = true
    void fetchMethaneRasters()
      .then((rows) => {
        const row = rows.find((r) => r.objectId === emitId)
        if (live && row)
          return scene.goTo({ center: [row.centerX, row.centerY], scale: 95000, tilt: 25 }, { duration: 950 })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [scene, methane, emitId])
  useEffect(() => {
    if (!scene) return
    const update = () => {
      scene.environment.lighting = night
        ? { type: 'sun', date: slot ? new Date(slot + ':00+05:00') : key ? new Date(key + 'T12:00:00Z') : new Date(), directShadowsEnabled: false }
        : { type: 'virtual' }
    }
    update()
    const timer = window.setInterval(update, 60000)
    return () => clearInterval(timer)
  }, [night, key, scene, slot])
  useEffect(() => {
    if (archive || !clouds) return
    const timer = window.setInterval(() => reload((n) => n + 1), regional ? 900000 : 10800000)
    return () => clearInterval(timer)
  }, [archive, clouds, regional])
  useEffect(() => {
    if (!overlay || !clouds) return
    const requestId = JSON.stringify([key, country, url, retry, regional, slot])
    if (!regional && loaded.current === requestId && status === 'ok') return
    loaded.current = ''
    let active = true
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 45000)
    setStatus('loading')
    overlay.set(0, grid)
    // Fetch a new date only after input settles.
    const delay = window.setTimeout(
      () => {
        if (regional) {
          regionalFrame(slot, ctrl.signal).then(({ img, ms, bands }) => {
            try {
              if (!active) return
              if (ctrl.signal.aborted) throw Error('timeout')
              overlay.detail(img, true)
              setStamp(localTime(ms).replace('T', ' ') + ' UTC+5 · ' + bands)
              setStatus('ok')
            } finally { img.close() }
          }).catch(() => { if (active) setStatus('error') })
            .finally(() => clearTimeout(timer))
          return
        }
        loadRaster(key, ctrl.signal, url)
          .then(async (img) => {
            try {
              if (!active) return
              if (ctrl.signal.aborted) throw Error('timeout')
              overlay.upload(img)
              setStatus('ok')
            } finally {
              img.close()
            }
            if (key && active && country === 'uz') {
              try {
                const detail = await loadDetail(key, ctrl.signal)
                try {
                  if (active && !ctrl.signal.aborted) overlay.detail(detail)
                } finally {
                  detail.close()
                }
              } catch {
                /* The global frame remains valid when regional tiles are unavailable. */
              }
            }
            if (active && !ctrl.signal.aborted) loaded.current = requestId
          })
          .catch(() => {
            if (active) setStatus('error')
          })
          .finally(() => {
            clearTimeout(timer)
            ctrl.abort()
          })
      },
      key ? 200 : 0,
    )
    return () => {
      active = false
      clearTimeout(delay)
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [overlay, key, retry, url, clouds, country, regional, slot])
  useEffect(() => {
    overlay?.set(clouds && status === 'ok' ? alpha / 100 : 0, grid, soft)
  }, [overlay, grid, clouds, alpha, status, soft])
  return (
    <>
      <div className="air-3d" style={{ visibility: scene && (!locked || extent) ? 'visible' : 'hidden' }}>
        <div className="air-scene" ref={host} />
        <canvas className="air-weather" ref={canvas} />
      </div>
      {fatal ? (
        <div className="air-fail">
          {t[14]}{' '}
          <button type="button" onClick={props.close}>
            2D
          </button>
        </div>
      ) : props.controlsHost ? createPortal(
        <>
          <button
            type="button"
            className="zoom-btn air-cloud-button"
            aria-expanded={panel}
            aria-label={t[0]}
            title={t[0]}
            onClick={() => show(v => !v)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 16.2A4.5 4.5 0 0 0 18 7.8 6.5 6.5 0 0 0 5.6 10 3.5 3.5 0 0 0 6 17h12.5a4.5 4.5 0 0 0 1.5-.8Z" />
            </svg>
            {(renderError || missing || (clouds && status === 'error')) && <span className="air-cloud-status" aria-hidden="true" />}
          </button>
          {panel && (
            <div className="air-panel" role="group" aria-label={t[0]}>
              <div className="air-panel-heading"><strong>{t[0]}</strong><button type="button" aria-label={t[0]} onClick={() => show(false)}>×</button></div>
              <div className="air-actions">
                <button type="button" title={t[6]} aria-label={t[6]} onClick={() => recenter((i) => i + 1)}>
                  ◎ {t[6]}
                </button>
                {!locked && (
                  <button
                    type="button"
                    title={t[15]}
                    aria-label={t[15]}
                    onClick={() =>
                      scene
                        ?.goTo(
                          { center: centers[country] || centers.uz, scale: 115000000, heading: 0, tilt: 0 },
                          { duration: 1400 },
                        )
                        .catch(() => {})
                    }
                  >
                    ⊕ {t[15]}
                  </button>
                )}
              </div>
              {country === 'uz' && (
                <div>
                  <button type="button" aria-pressed={regional} onClick={() => setLocal(true)}>UZ · Meteosat</button>
                  <button type="button" aria-pressed={!regional} onClick={() => setLocal(false)}>{t[15]}</button>
                </div>
              )}
              {regional && <small>54–81° E · 36–54° N · {t[13]}</small>}
              <div>
                <button type="button" aria-pressed={!archive} onClick={() => setArchive(false)}>
                  {t[1]}
                </button>
                <button type="button" aria-pressed={archive} onClick={() => setArchive(true)}>
                  {t[2]}
                </button>
              </div>
              {archive && (
                <input
                  type="date"
                  aria-label={t[2]}
                  min={regional ? firstSlot.slice(0,10) : '2002-07-04'}
                  max={regional ? localTime(Date.now()).slice(0,10) : iso(Date.now())}
                  value={day}
                  onChange={(e) => {
                    if (e.target.value && e.target.validity.valid) setDay(e.target.value)
                  }}
                />
              )}
              {archive && regional && (
                  <label>UTC+5
                    <select value={clock} onChange={(e) => setClock(e.target.value)}>
                      {Array.from({length:96}, (_,i) => {
                        const hm = String(Math.floor(i/4)).padStart(2,'0') + ':' + String(i%4*15).padStart(2,'0')
                        return <option key={hm} value={hm}>{hm}</option>
                      })}
                    </select>
                  </label>
              )}
              <div>
                <button type="button" aria-pressed={clouds} onClick={() => toggle(!clouds)}>
                  {t[3]}
                </button>
                <input
                  type="range"
                  aria-label={t[3]}
                  min="0"
                  max="100"
                  value={alpha}
                  onChange={(e) => setAlpha(+e.target.value)}
                />
                <span>{alpha}%</span>
              </div>
              <div>
                <button type="button" aria-pressed={!soft} onClick={() => setSoft(false)}>
                  {t[19]}
                </button>
                <button type="button" aria-pressed={soft} onClick={() => setSoft(true)}>
                  {t[20]}
                </button>
              </div>
              <div>
                <button type="button" aria-pressed={night} onClick={() => setNight(!night)}>
                  {t[4]}
                </button>
                <button type="button" aria-pressed={grid} onClick={() => setGrid(!grid)}>
                  {t[5]}
                </button>
              </div>
              {gas && !methane && (
                <label>
                  {gas} · {date}
                  <select value={mode} onChange={(e) => setMode(e.target.value)}>
                    <option value="ground">{t[17]}</option>
                    <option value="lift">{t[16]}</option>
                    <option value="columns">{t[10]}</option>
                  </select>
                </label>
              )}
              {mode !== 'ground' && gas && (
                <small>
                  {t[11]} · {columnStatus === 'error' || !extent ? (columns ? t[12] : t[18]) : columnStatus}
                </small>
              )}
              {regional && clouds && status === 'ok' && <small>{stamp}</small>}
              {!regional && archive && (
                <small>
                  NASA Aqua MODIS · {t[13]} {night ? ' · 12 UTC' : ''}
                </small>
              )}
              {missing && <small role="status">{t[9]}</small>}
              {renderError && <small role="status">WebGL 2 · {t[18]}</small>}
              {clouds && !renderError && status === 'error' && (
                <button type="button" onClick={() => reload(i => i + 1)}>{t[7]} · {t[8]}</button>
              )}
              {clouds && status === 'loading' && <small role="status">☁ …</small>}
            </div>
          )}
        </>, props.controlsHost
      ) : null}
      {hover && !panel && !fatal && <span className="air-hover-label">{hover}</span>}
      {scene && clouds && status === 'ok' && (
        <small className="air-credit">
          {regional ? '© EUMETSAT · ' + stamp : archive ? 'NASA GIBS · MODIS ' + day : 'Contains modified EUMETSAT data · Matt Eason'}
        </small>
      )}
    </>
  )
}
