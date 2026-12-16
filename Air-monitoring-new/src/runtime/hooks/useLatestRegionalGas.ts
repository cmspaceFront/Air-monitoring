import { useEffect, useState } from 'react'
import { fetchLatestRegionalGas, type RegionalGasPoint, type RegionalGasQuery } from '../utils/latestRegionalGas'

interface Props extends RegionalGasQuery { enabled: boolean }
interface Result {
  key: string
  point: RegionalGasPoint | null
  error: boolean
}

export function useLatestRegionalGas({ apiBaseUrl, parameter, region, satelliteType, enabled }: Props) {
  const key = enabled && apiBaseUrl && parameter && region && region !== 'all' && region !== '0'
    ? JSON.stringify([apiBaseUrl, parameter, region, satelliteType]) : ''
  const [result, setResult] = useState<Result | null>(null)

  useEffect(() => {
    setResult(null)
    if (!key) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = localStorage.getItem('authToken')
          const point = await fetchLatestRegionalGas({ apiBaseUrl, parameter, region, satelliteType }, controller.signal, token)
          if (!controller.signal.aborted) setResult({ key, point, error: false })
        } catch (err) {
          if (!controller.signal.aborted) {
            console.warn('[RegionalGas] Latest measurement unavailable', err)
            setResult({ key, point: null, error: true })
          }
        }
      })()
    }, 180)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [key, apiBaseUrl, parameter, region, satelliteType])

  const current = key && result?.key === key ? result : null
  return { point: current?.point ?? null, loading: Boolean(key && !current), error: current?.error ?? false }
}
