/** Latest daily regional measurement, independent of chart/calendar selection. */
export interface RegionalGasPoint {
  date: string // YYYY-MM-DD, not the date of the request
  value: number
  unit?: string
}

export interface RegionalGasQuery {
  apiBaseUrl: string
  parameter: string
  region: string
  satelliteType: 'all' | 'type2'
}

const MIN_YEAR = 2018 // same archive lower bound as ChartSection

export function tashkentDay(now = new Date()): string {
  // Uzbekistan is UTC+5, no daylight saving. Do not depend on browser timezone.
  return new Date(now.getTime() + 5 * 3600000).toISOString().slice(0, 10)
}

export function normalizeDailyDate(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw < 1e12 ? raw * 1000 : raw)
    return Number.isFinite(d.getTime()) ? tashkentDay(d) : null
  }
  if (typeof raw !== 'string') return null
  const head = raw.trim().split('_')[0].split(/[T\s]/)[0]
  const iso = /^(\d{4})[-./](\d{2})[-./](\d{2})$/.exec(head)
  const dmy = /^(\d{2})[-./](\d{2})[-./](\d{4})$/.exec(head)
  const day = iso ? `${iso[1]}-${iso[2]}-${iso[3]}`
    : dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : null
  if (!day) return null
  const d = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null
}

function numberOrNull(raw: unknown): number | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  if (typeof raw === 'string' && !raw.trim()) return null
  const value = typeof raw === 'number' ? raw : Number(raw.trim().replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

export function latestDailyPoint(raw: unknown, month: string, today: string): RegionalGasPoint | null {
  const obj = raw as any
  if (obj?.error || obj?.detail || obj?.success === false) throw new Error('Regional gas API returned an error')
  const rows: any[] = Array.isArray(raw) ? raw : Array.isArray(obj?.data) ? obj.data
    : obj && typeof obj === 'object' ? [obj] : []
  let latest: RegionalGasPoint | null = null
  for (const row of rows) {
    // Same aliases and priority as useChartData; preserve zero and negative values.
    const value = [row?.mean, row?.value, row?.avg, row?.average, row?.median, row?.concentration, row?.val]
      .map(numberOrNull).find(v => v !== null)
    const date = normalizeDailyDate(row?.period ?? row?.date ?? row?.datetime ?? row?.timestamp ?? row?.time)
    if (value == null || !date || !date.startsWith(`${month}-`) || date > today) continue
    if (!latest || date > latest.date) {
      latest = { date, value, unit: typeof row?.unit === 'string' ? row.unit : undefined }
    }
  }
  return latest
}

export async function fetchLatestRegionalGas(
  query: RegionalGasQuery,
  signal: AbortSignal,
  token: string | null,
  now = new Date(),
): Promise<RegionalGasPoint | null> {
  const today = tashkentDay(now)
  let year = Number(today.slice(0, 4))
  let month = Number(today.slice(5, 7))
  const headers: HeadersInit = { accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  // months=13 is the monthly aggregate chart, NOT daily measurements.
  // Search actual daily records one month at a time, including previous years.
  while (year >= MIN_YEAR) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const url = new URL(`${query.apiBaseUrl.trim().replace(/\/+$/, '')}/api/air_monitoring_points`)
    url.searchParams.set('gas', query.parameter)
    url.searchParams.set('region', query.region)
    url.searchParams.set('year', String(year))
    url.searchParams.set('months', String(month))
    url.searchParams.set('source', query.satelliteType === 'type2' ? 'ADS' : 'S5')
    const response = await fetch(url.toString(), { method: 'GET', headers, signal })
    // A server/auth error is not evidence that there are no newer measurements.
    if (!response.ok) throw new Error(`Regional gas API HTTP ${response.status}`)
    const point = latestDailyPoint(await response.json(), `${year}-${String(month).padStart(2, '0')}`, today)
    if (point) return point
    if (--month === 0) { month = 12; year-- }
  }
  return null
}
