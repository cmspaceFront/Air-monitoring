import regionsData from '../regions.json'
import type { DownloadFormData } from '../components/DownloadForm'
import { DEFAULT_API_BASE_URL } from '../serviceUrls'

const DEFAULT_DOWNLOAD_API = DEFAULT_API_BASE_URL

export function normalizeDownloadApiBase(url?: string): string {
  return (url?.trim() || DEFAULT_DOWNLOAD_API).replace(/\/+$/, '')
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

interface CreateDownloadJobResponse {
  job_id?: string
  status?: string
}

interface DownloadJobStatusResponse {
  status?: string
  error?: string | null
  ready?: boolean
}

function extractDownloadJobId(data: CreateDownloadJobResponse): string | null {
  const id = data?.job_id
  return typeof id === 'string' && id.length > 0 ? id : null
}

function parseDownloadJobOutcome(data: DownloadJobStatusResponse): 'pending' | 'ready' | 'failed' {
  if (data?.error) return 'failed'
  const st = (data?.status ?? '').toLowerCase()
  if (st === 'failed' || st === 'error') return 'failed'
  if (data?.ready === true || st === 'done' || st === 'completed' || st === 'success') return 'ready'
  return 'pending'
}

function getApiLanguage(locale: string): string {
  const map: Record<string, string> = {
    ru: 'ru',
    en: 'en',
    'uz-Latn': 'uz',
    'uz-Cyrl': 'uz_cyrl',
  }
  return map[locale] ?? 'ru'
}

function getRegionNameForFilename(regionSoato: string, locale: string): string {
  const region = regionsData.find((r: { region_soato: string }) => r.region_soato === regionSoato)
  if (!region) return 'document'
  const r = region as Record<string, string>
  return r[locale] || r.en || r.ru || 'document'
}

function buildDownloadFilename(regionName: string, date: string, gases: string[] = []): string {
  const safe = regionName.replace(/[\s/\\:*?"<>|]/g, '_').replace(/_+/g, '_').trim() || 'document'
  const gasPart =
    gases.length > 0 ? `${gases.map(g => (g || '').toUpperCase()).filter(Boolean).join('_')}_` : ''
  return `${safe}_${gasPart}${date}.docx`
}

export interface PerformWordDownloadParams {
  apiBaseUrl?: string
  locale: string
  data: DownloadFormData
}

/** POST job → poll status → GET file blob → trigger browser download. */
export async function performWordDownload({ apiBaseUrl, locale, data }: PerformWordDownloadParams): Promise<{ filename: string }> {
  const baseUrl = normalizeDownloadApiBase(apiBaseUrl)
  const requestBody = {
    gas: data.selectedGases,
    count_gase: data.selectedPeriod,
    date: data.selectedDate,
    region: parseInt(data.selectedRegion, 10),
    language: getApiLanguage(locale),
  }

  const createRes = await fetch(`${baseUrl}/api/download`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(requestBody),
  })

  if (!createRes.ok) {
    throw new Error(`HTTP error! status: ${createRes.status}`)
  }

  const createJson: CreateDownloadJobResponse = await createRes.json()
  const jobId = extractDownloadJobId(createJson)
  if (!jobId) {
    throw new Error('No job_id in download response')
  }

  const pollIntervalMs = 1500
  const maxWaitMs = 5 * 60 * 1000
  const deadline = Date.now() + maxWaitMs
  let ready = false

  while (Date.now() < deadline) {
    const statusRes = await fetch(`${baseUrl}/api/download/${encodeURIComponent(jobId)}/status`, {
      headers: { Accept: 'application/json' },
    })
    if (!statusRes.ok) {
      throw new Error(`HTTP error! status: ${statusRes.status}`)
    }
    const statusJson: DownloadJobStatusResponse = await statusRes.json()
    const outcome = parseDownloadJobOutcome(statusJson)
    if (outcome === 'ready') {
      ready = true
      break
    }
    if (outcome === 'failed') {
      throw new Error(typeof statusJson.error === 'string' ? statusJson.error : 'Download job failed')
    }
    await sleep(pollIntervalMs)
  }

  if (!ready) {
    throw new Error('Download timed out')
  }

  const fileRes = await fetch(`${baseUrl}/api/download/${encodeURIComponent(jobId)}/file`)
  if (!fileRes.ok) {
    throw new Error(`HTTP error! status: ${fileRes.status}`)
  }
  const blob = await fileRes.blob()

  const regionName = getRegionNameForFilename(data.selectedRegion, locale)
  const filename = buildDownloadFilename(regionName, data.selectedDate, data.selectedGases)

  const url = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)

  return { filename }
}
