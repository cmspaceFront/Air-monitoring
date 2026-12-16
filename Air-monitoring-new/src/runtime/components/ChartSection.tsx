/** @jsx jsx */
import { jsx } from 'jimu-core'
import React, { useState, useRef, useCallback, useMemo, useLayoutEffect, memo } from 'react'
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine
} from 'recharts'
import type { ChartDataPoint } from '../types'
import ZoomSlider from './ZoomSlider'
import { useLocale } from '../hooks/useLocale'
import CustomDropdown from './CustomDropdown'
import { CardLoader } from './CardLoadingOverlay'
import { formatGasDisplayValue } from '../utils/gasUtils'
import './ChartSection.css'

const PARAMETER_THRESHOLDS: Record<string, number> = {
  CH4: 1920,
  CO: 0.03,
  NO2: 0.0001,
  SO2: 0.0001,
  HCHO: 0.00005,
  O3: 0.014,
  AERAI: 1.0,
}

function darkenColor(hex: string, factor: number): string {
  const num = parseInt(hex.replace('#', ''), 16)
  const r = Math.max(0, Math.floor((num >> 16) * (1 - factor)))
  const g = Math.max(0, Math.floor(((num >> 8) & 0x00FF) * (1 - factor)))
  const b = Math.max(0, Math.floor((num & 0x0000FF) * (1 - factor)))
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

function lightenColor(hex: string, factor: number): string {
  const num = parseInt(hex.replace('#', ''), 16)
  const r = Math.min(255, Math.floor((num >> 16) + (255 - (num >> 16)) * factor))
  const g = Math.min(255, Math.floor(((num >> 8) & 0x00FF) + (255 - ((num >> 8) & 0x00FF)) * factor))
  const b = Math.min(255, Math.floor((num & 0x0000FF) + (255 - (num & 0x0000FF)) * factor))
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

function formatDateDayOnly(dateStr: string): string {
  const parts = dateStr.split(/[-/.]/)
  if (parts.length >= 3) {
    if (parts[0].length <= 2) return parts[0]
    if (parts[0].length === 4) return parts[2]
  }
  return dateStr
}

function formatThresholdValue(value: number): string {
  return formatGasDisplayValue(value)
}

/** Extract month number (1–12) from various date string formats */
function extractMonth(dateStr: string): number {
  if (!dateStr) return 0
  const head = dateStr.trim().split(/[T\s]/)[0]
  const parts = head.split(/[-/.]/)
  if (parts.length >= 3) {
    if (parts[0].length === 4) {
      const mm = parseInt(parts[1], 10)
      return mm >= 1 && mm <= 12 ? mm : 0
    }
    if (parts[2].length === 4) {
      const mm = parseInt(parts[1], 10)
      return mm >= 1 && mm <= 12 ? mm : 0
    }
  }
  if (parts.length === 2) {
    const a = parts[0]
    const b = parts[1]
    if (a.length === 4) {
      const mm = parseInt(b, 10)
      return mm >= 1 && mm <= 12 ? mm : 0
    }
    if (b.length === 4) {
      const mm = parseInt(a, 10)
      return mm >= 1 && mm <= 12 ? mm : 0
    }
  }
  return 0
}

function monthFromChartPoint(item: ChartDataPoint): number {
  const periodHead = (item.period ?? '').split(/[_\s]/)[0] ?? ''
  const fromDate = extractMonth(item.date ?? '')
  if (fromDate >= 1 && fromDate <= 12) return fromDate
  const fromPeriod = extractMonth(periodHead)
  if (fromPeriod >= 1 && fromPeriod <= 12) return fromPeriod
  return 0
}

type FormattedChartRow = ChartDataPoint & { displayDate?: string; originalDate?: string }

/** Без замыканий на state — для ref-колбэков и тиков оси */
function resolveMonthForDrillPayload(
  payload: any | undefined,
  dataIndex: number | undefined,
  rows: FormattedChartRow[],
): number {
  if (payload) {
    let m = extractMonth(payload.originalDate ?? payload.date ?? '')
    if (m >= 1 && m <= 12) return m
    const periodHead = String(payload.period ?? '').split(/[_\s]/)[0] ?? ''
    m = extractMonth(periodHead)
    if (m >= 1 && m <= 12) return m
  }
  if (typeof dataIndex === 'number' && dataIndex >= 0 && dataIndex < rows.length) {
    const row = rows[dataIndex]
    const m = monthFromChartPoint(row)
    if (m >= 1 && m <= 12) return m
    if (rows.length <= 12 && rows.length > 0) return dataIndex + 1
  }
  return 0
}

function hexToRgba(hex: string, alpha: number): string {
  const num = parseInt(hex.replace('#', ''), 16)
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

const MONTH_KEYS_RU = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
] as const

/** Вертикальная линия курсора тултипа: тонкая видимая + широкая прозрачная для клика. */
interface AnnualDrillVerticalCursorProps {
  points?: Array<{ x?: number; y?: number }>
  stroke?: string
  payloadIndex?: number
  drillRef: React.MutableRefObject<(index: number) => void>
}

function AnnualDrillVerticalCursorInner({
  points,
  stroke = 'rgba(255, 255, 255, 0.35)',
  payloadIndex,
  drillRef,
}: AnnualDrillVerticalCursorProps) {
  if (!points?.[0] || !points?.[1]) return null
  const yTop = Math.min(points[0].y ?? 0, points[1].y ?? 0)
  const yBottom = Math.max(points[0].y ?? 0, points[1].y ?? 0)
  const x = Number(points[0].x ?? 0)
  const onHit = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (typeof payloadIndex === 'number' && Number.isFinite(payloadIndex)) {
      drillRef.current(payloadIndex)
    }
  }
  return (
    <g
      className="chart-annual-drill-cursor"
      pointerEvents="auto"
      style={{ cursor: 'pointer' }}
      onClick={onHit}
    >
      <line
        x1={x}
        x2={x}
        y1={yTop}
        y2={yBottom}
        stroke="transparent"
        strokeWidth={28}
        strokeLinecap="round"
      />
      <line
        x1={x}
        x2={x}
        y1={yTop}
        y2={yBottom}
        stroke={stroke}
        strokeWidth={1}
        pointerEvents="none"
      />
    </g>
  )
}

const AnnualDrillVerticalCursor = memo(
  AnnualDrillVerticalCursorInner,
  (prev, next) =>
    prev.payloadIndex === next.payloadIndex &&
    prev.drillRef === next.drillRef &&
    prev.stroke === next.stroke &&
    prev.points?.[0]?.x === next.points?.[0]?.x &&
    prev.points?.[0]?.y === next.points?.[0]?.y &&
    prev.points?.[1]?.y === next.points?.[1]?.y,
)

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const cr = entries[0]?.contentRect
      if (!cr) return
      setSize(prev => {
        const w = Math.round(cr.width)
        const h = Math.round(cr.height)
        if (prev.width === w && prev.height === h) return prev
        return { width: w, height: h }
      })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, size }
}

interface ChartSectionProps {
  chartData: ChartDataPoint[]
  loading?: boolean
  parameter: string
  parameterLabel: string
  zoomRange: [number, number]
  onZoomRangeChange: (range: [number, number]) => void
  baseColor?: string
  selectedRegion?: string
  uiVariant?: 'wide' | 'compact'
  /** Called on year/month dropdown change or годовой drill-down click */
  onFetch?: (year: number, months: number) => void
  /** Active months value (13 = whole year, 1–12 = specific month) */
  currentMonths?: number
  /** Active year value */
  currentYear?: number
}

const ChartSection = ({
  chartData,
  loading = false,
  parameter,
  parameterLabel,
  zoomRange,
  onZoomRangeChange,
  baseColor = '#FF1493',
  selectedRegion,
  uiVariant = 'wide',
  onFetch,
  currentMonths,
  currentYear,
}: ChartSectionProps) => {
  const { t } = useLocale()

  const [paintReady, setPaintReady] = useState(false)
  React.useLayoutEffect(() => {
    let raf2: number
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setPaintReady(true))
    })
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2) }
  }, [])

  const { ref: rootRef, size } = useElementSize<HTMLDivElement>()
  const [smoothSize, setSmoothSize] = useState(() => ({ width: 0, height: 0 }))
  React.useEffect(() => {
    const handle = window.setTimeout(() => {
      setSmoothSize(prev => {
        if (prev.width === size.width && prev.height === size.height) return prev
        return { width: size.width, height: size.height }
      })
    }, 40)
    return () => window.clearTimeout(handle)
  }, [size.width, size.height])

  const containerW = smoothSize.width
  const containerH = smoothSize.height

  const chartMetrics = useMemo(() => {
    const isCompact = uiVariant === 'compact'
    let h = isCompact ? 260 : 350
    if (!isCompact) {
      if (containerW > 0 && containerW < 520) h = 250
      else if (containerW > 0 && containerW < 760) h = 300
      else h = 350
    }
    const minChartH = isCompact ? 200 : 160
    if (containerH > 0) {
      const chrome = isCompact ? 85 : 130
      h = Math.max(minChartH, Math.min(h, containerH - chrome))
    } else {
      h = Math.max(minChartH, h)
    }
    const rightMargin = isCompact ? 18 : 40
    const bottomMargin = isCompact ? 26 : 34
    const headerMb = isCompact ? 8 : 20
    return { h, rightMargin, bottomMargin, headerMb }
  }, [uiVariant, containerW, containerH])

  const xAxisInterval = useMemo(() => {
    if (containerW >= 720) return 0
    return 'preserveStartEnd' as const
  }, [containerW])

  // ── Year / month local selectors ────────────────────────────────────────
  const [localYear, setLocalYear] = useState(() => new Date().getFullYear())
  // 13 = whole year view by default
  const [localMonths, setLocalMonths] = useState(() => 13)

  // Sync selectors when parent confirms a fetch (e.g. after drill-down)
  React.useEffect(() => {
    if (currentYear) setLocalYear(currentYear)
    if (currentMonths && currentMonths > 0) setLocalMonths(currentMonths)
  }, [currentYear, currentMonths])

  const isAnnual = localMonths === 13

  const [chartDrillIn, setChartDrillIn] = useState(false)
  const prevViewMonthsRef = useRef<number | null>(null)
  const drilledFromAnnualRef = useRef(false)

  useLayoutEffect(() => {
    const prev = prevViewMonthsRef.current
    const m = localMonths
    if (prev !== null && prev === 13 && m >= 1 && m <= 12 && drilledFromAnnualRef.current) {
      setChartDrillIn(true)
      const id = window.setTimeout(() => {
        setChartDrillIn(false)
        drilledFromAnnualRef.current = false
      }, 500)
      prevViewMonthsRef.current = m
      return () => window.clearTimeout(id)
    }
    prevViewMonthsRef.current = m
  }, [localMonths])

  const yearOptionsForFetch = useMemo(() => {
    const thisYear = new Date().getFullYear()
    const opts: { value: string; label: string }[] = []
    for (let y = thisYear; y >= 2018; y--) opts.push({ value: String(y), label: String(y) })
    return opts
  }, [])

  const monthOptionsForFetch = useMemo(() => {
    const monthOpts = MONTH_KEYS_RU.map((key, i) => ({ value: String(i + 1), label: t(`months.${key}`) }))
    return [{ value: '13', label: t('chart.wholeYear') || 'Весь год' }, ...monthOpts]
  }, [t])

  const monthLabels = useMemo(
    () => MONTH_KEYS_RU.map(key => t(`months.${key}`)),
    [t],
  )

  // ── Formatted data ───────────────────────────────────────────────────────
  const formattedData = useMemo((): FormattedChartRow[] => {
    return chartData.map(item => {
      const m = monthFromChartPoint(item)
      const monthLabel = m >= 1 && m <= 12 ? monthLabels[m - 1] : String(m)
      return {
        ...item,
        displayDate: isAnnual ? monthLabel : formatDateDayOnly(item.date ?? ''),
        originalDate: item.date,
      }
    })
  }, [chartData, isAnnual, monthLabels])

  const chartColors = useMemo(() => ({
    main: baseColor,
    dark: darkenColor(baseColor, 0.3),
    medium: darkenColor(baseColor, 0.1),
    light: lightenColor(baseColor, 0.2)
  }), [baseColor])

  const visibleData = useMemo(() => {
    return formattedData.slice(zoomRange[0], zoomRange[1] + 1)
  }, [formattedData, zoomRange])

  const yAxisWidth = useMemo(() => {
    const isCompact = uiVariant === 'compact'
    const rows = isAnnual ? formattedData : visibleData
    const nums = rows
      .map(r => Number(r.value))
      .filter(n => Number.isFinite(n))
    const samples = nums.length ? [Math.min(...nums), Math.max(...nums)] : [0]
    const longest = Math.max(2, ...samples.map(n => formatGasDisplayValue(n).length))
    const charPx = isCompact ? 7 : 8
    const minW = isCompact ? 36 : 44
    const maxW = isCompact ? 64 : 76
    return Math.min(maxW, Math.max(minW, longest * charPx + 8))
  }, [uiVariant, isAnnual, formattedData, visibleData])

  const formattedDataRef = useRef<FormattedChartRow[]>([])
  const onFetchRef = useRef(onFetch)
  const localYearRef = useRef(localYear)
  const localMonthsRef = useRef(localMonths)
  const performAnnualDrillRef = useRef<(m: number) => void>(() => {})
  const drillFromIndexRef = useRef<(idx: number) => void>(() => {})

  formattedDataRef.current = formattedData
  onFetchRef.current = onFetch
  localYearRef.current = localYear
  localMonthsRef.current = localMonths

  performAnnualDrillRef.current = (m: number) => {
    if (m < 1 || m > 12) return
    if (localMonthsRef.current !== 13) return
    const fetch = onFetchRef.current
    if (!fetch) return
    drilledFromAnnualRef.current = true
    setLocalMonths(m)
    fetch(localYearRef.current, m)
  }

  drillFromIndexRef.current = (idx: number) => {
    const rows = formattedDataRef.current
    const m = resolveMonthForDrillPayload(rows[idx], idx, rows)
    if (m >= 1 && m <= 12) performAnnualDrillRef.current(m)
  }

  const annualTickMeta = useMemo(() => {
    const map = new Map<string, number>()
    if (!isAnnual) return map
    formattedData.forEach((row, idx) => {
      map.set(String(row.displayDate ?? ''), resolveMonthForDrillPayload(row, idx, formattedData))
    })
    return map
  }, [isAnnual, formattedData])

  /** Все 12 месяцев: подпись снизу, поворот ~45° вверх-вправо (как «рост» от оси) */
  const renderAnnualAxisTick = useCallback(
    (tickProps: any) => {
      const { x, y, payload } = tickProps
      const label = String(payload?.value ?? '')
      const monthNum = annualTickMeta.get(label) ?? 0
      const canDrill = Boolean(isAnnual && onFetch && monthNum >= 1 && monthNum <= 12)
      return (
        <g transform={`translate(${x},${y})`}>
          <text
            fill="#60719E"
            fontSize={12}
            fontWeight={600}
            textAnchor="end"
            dominantBaseline="middle"
            transform="rotate(-45)"
            dy={4}
            dx={-2}
            style={{ cursor: canDrill ? 'pointer' : undefined }}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (canDrill) performAnnualDrillRef.current(monthNum)
            }}
          >
            {label}
          </text>
        </g>
      )
    },
    [annualTickMeta, isAnnual, onFetch],
  )

  const latestValue = chartData.length > 0 ? chartData[chartData.length - 1]?.value : null

  const activeDateRef = useRef<string | null>(null)
  const [activeDate, setActiveDate] = useState<string | null>(null)

  const chartSurfaceRef = useRef<HTMLDivElement | null>(null)

  /** Смена набора данных / периода / зума — перезапуск «прорисовки» линии слева направо */
  const chartLineAnimSignature = useMemo(() => {
    if (loading) return ''
    const n = chartData.length
    if (n === 0) return ''
    const first = String(chartData[0]?.date ?? chartData[0]?.period ?? '')
    const last = String(chartData[n - 1]?.date ?? chartData[n - 1]?.period ?? '')
    const lastVal = chartData[n - 1]?.value
    const zoom = isAnnual ? 'a' : `${zoomRange[0]}-${zoomRange[1]}`
    return `${localYear}-${localMonths}-${n}-${first}-${last}-${String(lastVal)}-${parameter}-${zoom}`
  }, [loading, localYear, localMonths, chartData, parameter, isAnnual, zoomRange])

  /** Recharts 3 отрисовывает path после layout (plotArea) — ждём path и длину > 0, затем dash-анимация */
  React.useEffect(() => {
    if (loading || formattedData.length === 0 || !chartLineAnimSignature) return

    const surface = chartSurfaceRef.current
    if (!surface) return

    let cancelled = false
    let rafId = 0
    let timeoutId = 0
    let attempts = 0
    const maxAttempts = 90

    const reduceMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)

    const resetCurveStyles = () => {
      const selectors = ['.recharts-line-curve', '.recharts-area-curve']
      selectors.forEach(sel => {
        surface.querySelectorAll<SVGPathElement>(sel).forEach(p => {
          p.style.transition = ''
          p.style.strokeDasharray = ''
          p.style.strokeDashoffset = ''
          p.style.removeProperty('will-change')
        })
      })
      surface.querySelectorAll<SVGPathElement>('.recharts-area-area').forEach(fp => {
        fp.style.transition = ''
        fp.style.opacity = '1'
      })
    }

    const pickLongestStrokePath = (): SVGPathElement | null => {
      const svg = surface.querySelector('svg')
      const root = svg ?? surface
      const prefer = ['.recharts-line-curve', '.recharts-area-curve'] as const
      let best: SVGPathElement | null = null
      let bestLen = 0
      for (const sel of prefer) {
        root.querySelectorAll(sel).forEach(node => {
          if (node instanceof SVGPathElement && typeof node.getTotalLength === 'function') {
            const L = node.getTotalLength()
            if (Number.isFinite(L) && L > bestLen) {
              bestLen = L
              best = node
            }
          }
        })
        if (bestLen > 4) return best
      }
      return bestLen > 4 ? best : null
    }

    const pickAreaFillPath = (): SVGPathElement | null => {
      const svg = surface.querySelector('svg')
      const root = svg ?? surface
      const el = root.querySelector('.recharts-area-area')
      return el instanceof SVGPathElement ? el : null
    }

    const startDashReveal = (path: SVGPathElement, fillPath: SVGPathElement | null) => {
      if (reduceMotion) {
        resetCurveStyles()
        return
      }
      const len = path.getTotalLength()
      path.style.transition = 'none'
      path.style.strokeDasharray = `${len}`
      path.style.strokeDashoffset = `${len}`
      path.style.willChange = 'stroke-dashoffset'

      if (fillPath) {
        fillPath.style.transition = 'none'
        fillPath.style.opacity = '0'
      }

      const armTransition = () => {
        if (cancelled) return
        const ms = 1200
        path.style.transition = `stroke-dashoffset ${ms}ms cubic-bezier(0.22, 1, 0.36, 1)`
        path.style.strokeDashoffset = '0'

        if (fillPath) {
          fillPath.style.transition = `opacity ${Math.round(ms * 0.75)}ms ease-out ${Math.round(ms * 0.12)}ms`
          fillPath.style.opacity = '1'
        }
      }

      rafId = window.requestAnimationFrame(() => {
        if (cancelled) return
        window.requestAnimationFrame(armTransition)
      })
    }

    const tick = () => {
      if (cancelled) return
      attempts += 1
      const path = pickLongestStrokePath()
      if (path) {
        startDashReveal(path, pickAreaFillPath())
        return
      }
      if (attempts >= maxAttempts) return
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    timeoutId = window.setTimeout(tick, 120)

    return () => {
      cancelled = true
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(timeoutId)
      resetCurveStyles()
    }
  }, [chartLineAnimSignature, loading, formattedData.length, containerW, containerH, chartMetrics.h])

  const formatFullDate = useCallback((dateStr: string): string => {
    const parts = dateStr.split(/[-/.]/)
    if (parts.length >= 3) {
      if (parts[0].length <= 2) return `${parts[0]}-${parts[1]}-${parts[2]}`
      if (parts[0].length === 4) return `${parts[2]}-${parts[1]}-${parts[0]}`
    }
    return dateStr
  }, [])

  const tooltipTint = useMemo(
    () => ({
      bg: hexToRgba(chartColors.main, 0.5),
      border: hexToRgba(chartColors.main, 0.5),
    }),
    [chartColors.main],
  )

  const tooltipContent = useCallback(({ active, payload }: any) => {
    if (active && payload && payload.length > 0) {
      const data = payload[0].payload
      const displayDate = data?.displayDate
      const originalDate = data?.originalDate
      const value = payload[0].value

      if (displayDate && activeDateRef.current !== displayDate) {
        activeDateRef.current = displayDate
        setActiveDate(displayDate)
      }

      if (displayDate && value !== undefined) {
        const numValue = typeof value === 'number' ? value : parseFloat(String(value))
        if (!isNaN(numValue)) {
          const fullDate = originalDate ? formatFullDate(originalDate) : displayDate
          return (
            <div style={{
              backgroundColor: tooltipTint.bg,
              border: `0.5px solid ${tooltipTint.border}`,
              borderRadius: '16px',
              color: '#ffffff',
              padding: '8px 12px',
              backdropFilter: 'blur(1px)',
              WebkitBackdropFilter: 'blur(1px)',
              fontSize: '16px',
              fontWeight: 600,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px'
            }}>
              <span>
                {formatGasDisplayValue(numValue)}{parameter !== 'AERAI' && ` ${t(`parameters.${parameter}.unit`) || t('unit')}`}
              </span>
              <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.6)', fontWeight: 400 }}>
                {fullDate}
              </span>
            </div>
          )
        }
      }
    } else {
      if (activeDateRef.current !== null) {
        activeDateRef.current = null
        setActiveDate(null)
      }
    }
    return null
  }, [t, tooltipTint, parameter, formatFullDate])

  const annualTooltipCursorEl = useMemo(
    () => <AnnualDrillVerticalCursor drillRef={drillFromIndexRef} />,
    [],
  )

  // ── Годовой drill-down: клик по линии / точке (заливка не перехватывает события) ──
  const handleChartClick = useCallback((chartEvent: any) => {
    if (localMonthsRef.current !== 13 || !onFetchRef.current) return
    const rows = formattedDataRef.current
    let payload = chartEvent?.activePayload?.[0]?.payload
    const idx = chartEvent?.activeTooltipIndex
    if (payload == null && typeof idx === 'number' && rows[idx]) payload = rows[idx]
    const m = resolveMonthForDrillPayload(payload, typeof idx === 'number' ? idx : undefined, rows)
    if (m >= 1 && m <= 12) performAnnualDrillRef.current(m)
  }, [])

  const renderAreaDot = useCallback(
    (props: any) => {
      const { cx, cy, payload, index } = props
      if (cx == null || cy == null) return null
      const annual = localMonthsRef.current === 13 && Boolean(onFetchRef.current)
      if (!annual) {
        return (
          <g>
            <circle cx={cx} cy={cy + 2} r={9} fill={chartColors.dark} stroke="none" opacity={0.8} />
            <circle cx={cx} cy={cy} r={9} fill={chartColors.medium} stroke={chartColors.medium} strokeWidth={2} filter="url(#dotShadow)" />
          </g>
        )
      }
      const onDotClick = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const m = resolveMonthForDrillPayload(payload, index, formattedDataRef.current)
        if (m >= 1 && m <= 12) performAnnualDrillRef.current(m)
      }
      return (
        <g onClick={onDotClick} style={{ cursor: 'pointer' }}>
          <circle cx={cx} cy={cy} r={22} fill="transparent" />
          <circle cx={cx} cy={cy + 2} r={9} fill={chartColors.dark} stroke="none" opacity={0.8} />
          <circle cx={cx} cy={cy} r={9} fill={chartColors.medium} stroke={chartColors.medium} strokeWidth={2} filter="url(#dotShadow)" />
        </g>
      )
    },
    [chartColors.dark, chartColors.medium],
  )

  const renderAreaActiveDot = useCallback(
    (props: any) => {
      const { cx, cy, payload, index } = props
      const annual = localMonthsRef.current === 13 && Boolean(onFetchRef.current)
      if (cx == null || cy == null) {
        return <circle r={annual ? 12 : 9} fill={chartColors.light} stroke={chartColors.light} strokeWidth={2} />
      }
      if (!annual) {
        return (
          <circle cx={cx} cy={cy} r={9} fill={chartColors.light} stroke={chartColors.light} strokeWidth={2} />
        )
      }
      const onActiveClick = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const m = resolveMonthForDrillPayload(payload, index, formattedDataRef.current)
        if (m >= 1 && m <= 12) performAnnualDrillRef.current(m)
      }
      return (
        <g onClick={onActiveClick} style={{ cursor: 'pointer' }}>
          <circle cx={cx} cy={cy} r={24} fill="transparent" />
          <circle cx={cx} cy={cy} r={12} fill={chartColors.light} stroke={chartColors.light} strokeWidth={2} />
        </g>
      )
    },
    [chartColors.light],
  )

  const handleBackToYear = useCallback(() => {
    if (!onFetch) return
    drilledFromAnnualRef.current = false
    setLocalMonths(13)
    onFetch(localYear, 13)
  }, [onFetch, localYear])

  return (
    <div
      ref={rootRef}
      className={`chart-section chart-section--${uiVariant}`}
      style={{ opacity: paintReady ? 1 : 0, transition: 'opacity 0.2s ease-out' }}
    >
      {/* ── Header ── */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: `${chartMetrics.headerMb}px`
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', minWidth: 0 }}>
          <h2 className="chart-title" style={{ margin: 0, minWidth: 0 }}>
            {t('chartTitle')}{parameter ? ` ${parameter} (${parameterLabel})` : ''}
          </h2>

          <div className="year-selector">
            <CustomDropdown
              value={String(localYear)}
              options={yearOptionsForFetch}
              onChange={v => {
                const y = Number(v)
                setLocalYear(y)
                onFetch?.(y, localMonths)
              }}
              selectedColor={baseColor}
            />
          </div>

          <div className="month-selector">
            {isAnnual ? (
              <CustomDropdown
                value={String(localMonths)}
                options={monthOptionsForFetch}
                onChange={v => {
                  const m = Number(v)
                  setLocalMonths(m)
                  onFetch?.(localYear, m)
                }}
                selectedColor={baseColor}
              />
            ) : (
              <button
                type="button"
                className="chart-month-back-btn"
                onClick={handleBackToYear}
              >
                <svg className="chart-month-back-btn__icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                  <path
                    fill="currentColor"
                    d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"
                  />
                </svg>
                <span>{t('chart.back')}</span>
              </button>
            )}
          </div>
        </div>

        {latestValue !== null && (
          <div className="chart-value-display">
            {t(`parameters.${parameter}.unit`) || t('unit')}
          </div>
        )}
      </div>

      {/* ── Chart area ── */}
      <div className="chart-container">
        <div className="chart-content">
          {loading ? (
            <div className="chart-loader">
              <CardLoader size="lg" color={baseColor} />
            </div>
          ) : selectedRegion === 'all' ? (
            <div className="chart-no-data" style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              height: `${chartMetrics.h}px`, fontSize: '18px', color: '#60719E', fontWeight: 600
            }}>
              {t('selectRegion')}
            </div>
          ) : formattedData.length > 0 ? (
            <div>
              {/* ZoomSlider only in monthly view (годовой has few points, no need) */}
              {!isAnnual && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                  <div style={{ width: '30px', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="chart-zoom-slider-wrapper">
                      <ZoomSlider
                        zoomRange={zoomRange}
                        handleSliderChange={onZoomRangeChange}
                        sortedData={formattedData}
                        textColor="#ffffff"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div
                ref={chartSurfaceRef}
                className={chartDrillIn ? 'chart-surface chart-surface--drill-in' : 'chart-surface'}
                style={{
                  width: containerW > 0 ? '100%' : (uiVariant === 'compact' ? 480 : 560),
                  minWidth: containerW > 0 ? undefined : (uiVariant === 'compact' ? 480 : 560),
                  height: chartMetrics.h,
                  minHeight: chartMetrics.h,
                  cursor: isAnnual && onFetch ? 'pointer' : undefined
                }}
              >
                <ResponsiveContainer
                  width={containerW > 0 ? '100%' : (uiVariant === 'compact' ? 480 : 560)}
                  height={chartMetrics.h}
                >
                  <ComposedChart
                    data={isAnnual ? formattedData : visibleData}
                    margin={{
                      top: 10,
                      right: chartMetrics.rightMargin,
                      left: 0,
                      bottom: chartMetrics.bottomMargin + (isAnnual ? 20 : 0)
                    }}
                    onClick={isAnnual ? handleChartClick : undefined}
                  >
                    <defs>
                      <linearGradient id={`colorValue-${parameter}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={chartColors.main} stopOpacity={0.3} />
                        <stop offset="100%" stopColor={chartColors.main} stopOpacity={0} />
                      </linearGradient>
                      <filter id="dotShadow">
                        <feGaussianBlur in="SourceAlpha" stdDeviation="3" />
                        <feOffset dx="0" dy="2" result="offsetblur" />
                        <feComponentTransfer><feFuncA type="linear" slope="0.3" /></feComponentTransfer>
                        <feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>
                      </filter>
                    </defs>

                    <CartesianGrid
                      strokeDasharray="0"
                      stroke="#3E4A6C"
                      strokeWidth={0.5}
                      vertical={false}
                    />

                    <XAxis
                      dataKey="displayDate"
                      stroke="none"
                      tick={isAnnual ? renderAnnualAxisTick : { fill: '#60719E', fontSize: 14, fontWeight: 600 }}
                      tickLine={false}
                      axisLine={false}
                      type="category"
                      height={isAnnual ? 52 : 32}
                      tickMargin={isAnnual ? 2 : 12}
                      interval={isAnnual ? 0 : (xAxisInterval as any)}
                      minTickGap={isAnnual ? 0 : (xAxisInterval === 0 ? 0 : 14)}
                    />

                    <YAxis
                      stroke="none"
                      tick={{ fill: '#60719E', fontSize: uiVariant === 'compact' ? 11 : 13, fontWeight: 600 }}
                      tickLine={false}
                      domain={['auto', 'auto']}
                      width={yAxisWidth}
                      tickFormatter={formatGasDisplayValue}
                      tickMargin={4}
                    />

                    <Tooltip
                      content={tooltipContent}
                      cursor={isAnnual && onFetch ? annualTooltipCursorEl : true}
                    />

                    {!isAnnual && activeDate && (
                      <ReferenceLine x={activeDate} stroke="#3E4A6C" strokeWidth={0.5} />
                    )}

                    {PARAMETER_THRESHOLDS[parameter] !== undefined && (
                      <ReferenceLine
                        y={PARAMETER_THRESHOLDS[parameter]}
                        stroke="#FF4444"
                        strokeWidth={1.5}
                        strokeDasharray="6 3"
                      />
                    )}

                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="none"
                      strokeWidth={0}
                      fill={`url(#colorValue-${parameter})`}
                      isAnimationActive={false}
                      dot={false}
                      activeDot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      name=""
                      stroke={chartColors.main}
                      strokeWidth={3}
                      dot={renderAreaDot}
                      activeDot={renderAreaActiveDot}
                      isAnimationActive={false}
                      connectNulls={false}
                      style={{ pointerEvents: 'stroke' } as React.CSSProperties}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Hint for годовой drill-down */}
              {isAnnual && onFetch && (
                <div style={{ textAlign: 'center', marginTop: '6px', fontSize: '12px', color: '#60719E' }}>
                  {t('chart.clickBarDrillDown') || 'Нажмите на месяц для детализации'}
                </div>
              )}
            </div>
          ) : (
            <div className="chart-no-data">{t('noData')}</div>
          )}
        </div>
      </div>

      {PARAMETER_THRESHOLDS[parameter] !== undefined &&
        !loading &&
        selectedRegion !== 'all' &&
        formattedData.length > 0 && (
          <div className="chart-elevated-value-line" role="note">
            <span className="chart-elevated-value-label">{t('chart.elevatedValue')}:</span>
            <span className="chart-elevated-value-number">
              {formatThresholdValue(PARAMETER_THRESHOLDS[parameter])}
              {parameter !== 'AERAI' && ` ${t(`parameters.${parameter}.unit`) || t('unit')}`}
            </span>
          </div>
        )}
    </div>
  )
}

export default ChartSection
