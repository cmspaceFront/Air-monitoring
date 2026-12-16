import { useEffect, useState, useRef } from 'react'
import type { ChartDataPoint } from '../types'

type SatType = 'all' | 'type2'

interface UseChartDataProps {
  apiBaseUrl?: string
  parameter: string
  region: string
  year: number           // calendar year, e.g. 2025
  months: number         // 1–12 for a specific month; 13 = whole year
  satelliteType?: SatType
  enabled?: boolean      // fetch only when true (default true)
}

const toNumberSafe = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return null
    const n = Number(s.replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  return null
}

const sortByDate = (a: ChartDataPoint, b: ChartDataPoint): number => {
  const pa = (a.period || '').split('_')[0]
  const pb = (b.period || '').split('_')[0]
  const toTime = (x: string) => {
    if (/^\d{2}-\d{2}-\d{4}$/.test(x)) {
      const [d, m, y] = x.split('-').map(Number)
      return new Date(y, m - 1, d).getTime()
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(x)) {
      const [y, m, d] = x.split('-').map(Number)
      return new Date(y, m - 1, d).getTime()
    }
    return 0
  }
  return toTime(pa) - toTime(pb)
}

const formatPeriodForChart = (p?: string | null): string => {
  if (!p) return ''
  const start = p.split('_')[0]
  if (/^\d{2}-\d{2}-\d{4}$/.test(start)) return start
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    const [y, m, d] = start.split('-')
    return `${d}-${m}-${y}`
  }
  return start
}

const pickValue = (item: any): number | null => {
  const candidates = [
    item?.mean, item?.value, item?.avg, item?.average,
    item?.median, item?.concentration, item?.val
  ]
  for (const c of candidates) {
    const n = toNumberSafe(c)
    if (n !== null) return n
  }
  return null
}

const pickPeriod = (item: any): string | null => {
  const p = item?.period ?? item?.date ?? item?.datetime ?? item?.timestamp ?? item?.time
  if (p === null || p === undefined) return null
  if (typeof p === 'number') {
    const ms = p < 1e12 ? p * 1000 : p
    const d = new Date(ms)
    if (Number.isFinite(d.getTime())) {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${y}-${m}-${day}`
    }
  }
  const s = String(p).trim()
  if (!s) return null
  return s
}

export const useChartData = ({
  apiBaseUrl,
  parameter,
  region,
  year,
  months,
  satelliteType = 'all',
  enabled = true,
}: UseChartDataProps) => {
  const [chartData, setChartData] = useState<ChartDataPoint[]>([])
  const [loading, setLoading] = useState(false)
  const [minValue, setMinValue] = useState<number | null>(null)
  const [maxValue, setMaxValue] = useState<number | null>(null)

  const prevKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled) return

    if (!apiBaseUrl || !parameter || !region || region === 'all') {
      setChartData([])
      setMinValue(null)
      setMaxValue(null)
      setLoading(false)
      return
    }

    const key = `${apiBaseUrl}|${parameter}|${region}|${year}|${months}|${satelliteType}`
    if (prevKeyRef.current === key) return

    prevKeyRef.current = key
    let cancelled = false

    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true)

        try {
          const token = localStorage.getItem('authToken')
          const baseUrl = apiBaseUrl.trim().replace(/\/+$/, '')
          const source = satelliteType === 'type2' ? 'ADS' : 'S5'

          const url = new URL(`${baseUrl}/api/air_monitoring_points`)
          url.searchParams.set('gas', parameter)
          url.searchParams.set('region', region)
          url.searchParams.set('year', String(year))
          url.searchParams.set('months', String(months))
          url.searchParams.set('source', source)

          // без Content-Type (у GET нет тела) и без лишних заголовков — меньше CORS preflight
          const headers: HeadersInit = {
            accept: 'application/json',
          }
          if (token) headers.Authorization = `Bearer ${token}`

          const resp = await fetch(url.toString(), { method: 'GET', headers })
          if (!resp.ok) throw new Error(`API failed: ${resp.status} ${resp.statusText}`)

          const raw = await resp.json()
          const arr: any[] = Array.isArray(raw)
            ? raw
            : Array.isArray(raw?.data)
              ? raw.data
              : raw && typeof raw === 'object'
                ? [raw]
                : []

          const transformed: ChartDataPoint[] = arr
            .map((item) => {
              const v = pickValue(item)
              const per = pickPeriod(item)
              if (v === null || !per) return null
              return {
                month: formatPeriodForChart(per),
                date: formatPeriodForChart(per),
                period: per,
                unit: item?.unit ?? null,
                value: v,
              } as ChartDataPoint
            })
            .filter((x): x is ChartDataPoint => Boolean(x))
            .sort(sortByDate)

          if (!cancelled) {
            setChartData(transformed)
            const vals = transformed.map(i => i.value).filter(Number.isFinite)
            setMinValue(vals.length ? Math.min(...vals) : null)
            setMaxValue(vals.length ? Math.max(...vals) : null)
          }
        } catch {
          if (!cancelled) {
            setChartData([])
            setMinValue(null)
            setMaxValue(null)
          }
        } finally {
          if (!cancelled) {
            setLoading(false)
          }
        }
      })()
    }, 280)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [apiBaseUrl, parameter, region, year, months, satelliteType, enabled])

  return { chartData, loading, minValue, maxValue }
}
