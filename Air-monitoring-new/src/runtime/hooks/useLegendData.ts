import { useEffect, useRef, useState } from 'react'

interface UseLegendDataProps {
  apiBaseUrl?: string
  parameter?: string
  date?: string
  satelliteType?: 'all' | 'type2'
}

interface LegendApiResponse {
  min: number | string | null
  max: number | string | null
  mean?: number | string | null
  unit: string | null
}

const normalizeDateToISO = (input?: string): string | null => {
  if (!input) return null
  const s = String(input).trim()

  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s

  // DD.MM.YYYY / DD-MM-YYYY / DD/MM/YYYY -> YYYY-MM-DD
  const m1 = s.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/)
  if (m1) {
    const [, dd, mm, yyyy] = m1
    return `${yyyy}-${mm}-${dd}`
  }

  // YYYY.MM.DD / YYYY/MM/DD -> YYYY-MM-DD
  const m2 = s.match(/^(\d{4})[./-](\d{2})[./-](\d{2})$/)
  if (m2) {
    const [, yyyy, mm, dd] = m2
    return `${yyyy}-${mm}-${dd}`
  }

  return null
}

const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const t = v.trim().replace(',', '.')
    if (!t) return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return null
}

export const useLegendData = ({
  apiBaseUrl,
  parameter,
  date,
  satelliteType = 'all'
}: UseLegendDataProps) => {
  const [minValue, setMinValue] = useState<number | null>(null)
  const [maxValue, setMaxValue] = useState<number | null>(null)
  const [unit, setUnit] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [hasNoData, setHasNoData] = useState(false)

  const prevParamsRef = useRef<{
    apiBaseUrl?: string
    parameter?: string
    dateISO?: string
    satelliteType?: 'all' | 'type2'
  } | null>(null)

  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const dateISO = normalizeDateToISO(date)

    if (!apiBaseUrl || !parameter || !dateISO) {
      setMinValue(null)
      setMaxValue(null)
      setUnit(null)
      setHasNoData(false)
      setLoading(false)
      prevParamsRef.current = { apiBaseUrl, parameter, dateISO: dateISO ?? undefined, satelliteType }
      return
    }

    const current = { apiBaseUrl, parameter, dateISO, satelliteType }
    const prev = prevParamsRef.current

    if (
      prev &&
      prev.apiBaseUrl === current.apiBaseUrl &&
      prev.parameter === current.parameter &&
      prev.dateISO === current.dateISO &&
      prev.satelliteType === current.satelliteType
    ) return

    prevParamsRef.current = current

    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac

    const load = async () => {
      setLoading(true)
      setHasNoData(false)
      setUnit(null)

      try {
        const baseUrl = apiBaseUrl.trim().replace(/\/+$/, '')
        const source = satelliteType === 'type2' ? 'ADS' : 'S5'

        const token = localStorage.getItem('authToken')
        const headers: HeadersInit = {
          accept: 'application/json'
        }
        if (token) headers.Authorization = `Bearer ${token}`

        const endpoints = ['/api/legenda', '/api/legend']
        let resp: Response | null = null

        for (const path of endpoints) {
          const url = new URL(`${baseUrl}${path}`)
          url.searchParams.set('gas', parameter)
          url.searchParams.set('source', source)
          url.searchParams.set('date', dateISO)

          const attempt = await fetch(url.toString(), { method: 'GET', headers, signal: ac.signal })
          if (attempt.ok) {
            resp = attempt
            break
          }
          if (attempt.status !== 404) {
            const errorText = await attempt.text().catch(() => '')
            console.warn('[useLegendData] API error:', attempt.status, attempt.statusText, errorText)
            resp = attempt
            break
          }
        }

        if (!resp || !resp.ok) {
          console.warn('[useLegendData] legend API unavailable, raster fallback will be used')
          setHasNoData(true)
          setMinValue(null)
          setMaxValue(null)
          setUnit(null)
          return
        }

        const data: LegendApiResponse = await resp.json()

        const min = toNum(data?.min)
        const max = toNum(data?.max)

        if (min !== null && max !== null) {
          setMinValue(min)
          setMaxValue(max)
          setUnit(data?.unit ?? null)
          setHasNoData(min === max)
        } else {
          setMinValue(null)
          setMaxValue(null)
          setUnit(null)
          setHasNoData(true)
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return
        console.error('[useLegendData] fetch error:', e)
        setMinValue(null)
        setMaxValue(null)
        setUnit(null)
        setHasNoData(true)
      } finally {
        setLoading(false)
      }
    }

    load()
    return () => ac.abort()
  }, [apiBaseUrl, parameter, date, satelliteType])

  return { minValue, maxValue, unit, hasNoData, loading }
}
