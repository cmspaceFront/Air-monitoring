/** @jsx jsx */
import { jsx } from 'jimu-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../hooks/useLocale'
import {
  fetchEmissionsComparison,
  peekEmissionsComparison,
  type EmissionValue,
  type EmissionsComparison
} from '../utils/emissionsComparison'
import './EmissionsComparisonCard.css'

interface EmissionsComparisonCardProps {
  open: boolean
  apiBaseUrl?: string
  /** Ключ источника, к которому относится выбранный объект — колонка подсвечивается */
  activeSourceKey?: string
  onClose: () => void
}

/** Порядок колонок и строк как в макете: Теплицы | ТЭЦ; NO₂, SO₂ */
const SOURCE_ORDER = ['greenhouses', 'chp']
const GAS_ORDER = ['NO2', 'SO2']
const GAS_FORMULA: Record<string, string> = { NO2: 'NO₂', SO2: 'SO₂' }
const ESTIMATE_KINDS = ['satellite', 'calculated'] as const

const NUMBER_LOCALE: Record<string, string> = {
  ru: 'ru-RU',
  en: 'en-US',
  'uz-Latn': 'uz-Latn-UZ',
  'uz-Cyrl': 'uz-Cyrl-UZ'
}

/** Длительность анимации закрытия — совпадает с CSS */
const LEAVE_MS = 220
/** Через сколько после остановки прокрутки полоса гаснет */
const SCROLL_IDLE_MS = 700
/** Отступ полосы от верха/низа области прокрутки */
const THUMB_INSET = 3

const EmissionsComparisonCard = ({ open, apiBaseUrl, activeSourceKey, onClose }: EmissionsComparisonCardProps) => {
  const { t, locale } = useLocale()
  const [data, setData] = useState<EmissionsComparison | null>(() =>
    apiBaseUrl ? peekEmissionsComparison(apiBaseUrl, locale) : null
  )
  const [error, setError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [noteOpen, setNoteOpen] = useState(false)
  // Держим DOM во время анимации закрытия
  const [rendered, setRendered] = useState(open)
  // Своя полоса прокрутки: у правого края карточки, видна только во время прокрутки
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const scrollIdleRef = useRef<number | null>(null)
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null)
  const [scrolling, setScrolling] = useState(false)

  const measureThumb = useCallback(() => {
    const el = bodyRef.current
    if (!el) return
    const { scrollTop, scrollHeight, clientHeight, offsetTop } = el
    if (scrollHeight <= clientHeight + 1) {
      setThumb(null)
      return
    }
    const track = clientHeight - THUMB_INSET * 2
    const height = Math.max(20, (clientHeight / scrollHeight) * track)
    const top = offsetTop + THUMB_INSET + (scrollTop / (scrollHeight - clientHeight)) * (track - height)
    setThumb({ top, height })
  }, [])

  const handleBodyScroll = useCallback(() => {
    measureThumb()
    setScrolling(true)
    if (scrollIdleRef.current) window.clearTimeout(scrollIdleRef.current)
    scrollIdleRef.current = window.setTimeout(() => setScrolling(false), SCROLL_IDLE_MS)
  }, [measureThumb])

  useEffect(() => () => {
    if (scrollIdleRef.current) window.clearTimeout(scrollIdleRef.current)
  }, [])

  useEffect(() => {
    if (open) {
      setRendered(true)
      return
    }
    const id = window.setTimeout(() => setRendered(false), LEAVE_MS)
    return () => window.clearTimeout(id)
  }, [open])

  useEffect(() => {
    if (!open || !apiBaseUrl) return
    let alive = true
    const cached = peekEmissionsComparison(apiBaseUrl, locale)
    if (cached) {
      setData(cached)
      setError(false)
      return
    }
    setError(false)
    fetchEmissionsComparison(apiBaseUrl, locale)
      .then((res) => {
        if (alive) setData(res)
      })
      .catch(() => {
        if (alive) setError(true)
      })
    return () => {
      alive = false
    }
  }, [open, apiBaseUrl, locale, reloadKey])

  useEffect(() => {
    const el = bodyRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measureThumb())
    ro.observe(el)
    Array.from(el.children).forEach((child) => ro.observe(child))
    return () => ro.disconnect()
  }, [data, rendered, measureThumb])

  const formatter = useMemo(
    () => new Intl.NumberFormat(NUMBER_LOCALE[locale] || 'ru-RU', { maximumFractionDigits: 3 }),
    [locale]
  )

  const formatEstimate = useCallback((v?: EmissionValue): string => {
    if (!v) return '—'
    if (v.value != null && Number.isFinite(v.value)) return formatter.format(v.value)
    if (v.min != null && v.max != null) return `${formatter.format(v.min)}–${formatter.format(v.max)}`
    return '—'
  }, [formatter])

  const sourceKeys = useMemo(() => {
    if (!data) return []
    const known = SOURCE_ORDER.filter((k) => data.sources[k])
    const extra = Object.keys(data.sources).filter((k) => !SOURCE_ORDER.includes(k))
    return [...known, ...extra]
  }, [data])

  const gasKeys = useMemo(() => {
    if (!data) return []
    const all = new Set<string>()
    sourceKeys.forEach((k) => Object.keys(data.sources[k]?.gases || {}).forEach((g) => all.add(g)))
    return [...GAS_ORDER.filter((g) => all.has(g)), ...[...all].filter((g) => !GAS_ORDER.includes(g))]
  }, [data, sourceKeys])

  if (!rendered) return null

  // подписи в одну строку (при нехватке места — многоточие), числа никогда не обрезаются
  const columns = `minmax(0, max-content) repeat(${Math.max(sourceKeys.length, 1)}, minmax(max-content, auto))`

  return (
    <section
      className={`emissions-card${open ? ' is-open' : ' is-leaving'}`}
      role="region"
      aria-label={t('emissions.title')}
    >
      <header className="emissions-card-head">
        <span className="emissions-card-title">{t('emissions.title')}</span>
        {data?.unit_label && <span className="emissions-card-unit">{data.unit_label}</span>}
        <button
          type="button"
          className="emissions-card-close"
          onClick={onClose}
          aria-label={t('emissions.close')}
          title={t('emissions.close')}
        >
          ×
        </button>
      </header>

      {!data && !error && (
        <div className="emissions-card-state" aria-live="polite">
          <span className="emissions-card-spinner" aria-hidden="true" />
          {t('emissions.loading')}
        </div>
      )}

      {!data && error && (
        <div className="emissions-card-state is-error" role="alert">
          {t('emissions.error')}
          <button type="button" className="emissions-card-retry" onClick={() => setReloadKey((k) => k + 1)}>
            {t('emissions.retry')}
          </button>
        </div>
      )}

      {data && (
        <div className="emissions-card-body" ref={bodyRef} onScroll={handleBodyScroll}>
          <div className="emissions-grid" style={{ gridTemplateColumns: columns }} role="table">
            <div className="emissions-grid-row emissions-grid-header" role="row">
              <span role="columnheader" />
              {sourceKeys.map((k) => (
                <span
                  key={k}
                  role="columnheader"
                  className={`emissions-col-head${k === activeSourceKey ? ' is-active' : ''}`}
                >
                  {data.sources[k]?.label || k}
                </span>
              ))}
            </div>

            {gasKeys.map((gas) => (
              <div key={gas} className="emissions-gas-group" role="rowgroup">
                {ESTIMATE_KINDS.map((kind, i) => (
                  <div key={kind} className="emissions-grid-row" role="row">
                    <span className="emissions-row-label" role="rowheader">
                      <span className={`emissions-gas${i === 0 ? '' : ' is-hidden'}`}>{GAS_FORMULA[gas] || gas}</span>
                      <span className="emissions-kind" title={data.labels?.[kind] || kind}>
                        {data.labels?.[kind] || kind}
                      </span>
                    </span>
                    {sourceKeys.map((k) => (
                      <span
                        key={k}
                        role="cell"
                        className={`emissions-value${k === activeSourceKey ? ' is-active' : ''}${kind === 'satellite' ? ' is-satellite' : ''}`}
                      >
                        {formatEstimate(data.sources[k]?.gases?.[gas]?.[kind])}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>

          {data.comment && (
            <div className={`emissions-note${noteOpen ? ' is-open' : ''}`}>
              <button
                type="button"
                className="emissions-note-toggle"
                onClick={() => setNoteOpen((v) => !v)}
                aria-expanded={noteOpen}
              >
                <span className="emissions-note-icon" aria-hidden="true">i</span>
                {t('emissions.note')}
                <span className="emissions-note-chevron" aria-hidden="true" />
              </button>
              <div className="emissions-note-body">
                <p>{data.comment}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {thumb && (
        <span
          className={`emissions-scroll-thumb${scrolling ? ' is-visible' : ''}`}
          style={{ top: thumb.top, height: thumb.height }}
          aria-hidden="true"
        />
      )}
    </section>
  )
}

export default EmissionsComparisonCard
