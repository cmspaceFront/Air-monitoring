/** @jsx jsx */
/** @jsxFrag React.Fragment */
import { React, jsx, type AllWidgetProps } from 'jimu-core'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { IMConfig } from '../config'
import { resolveWidgetAccess } from './utils/Access'
import { useMap } from './hooks/useMap'
import { useChartData } from './hooks/useChartData'
import { useLatestRegionalGas } from './hooks/useLatestRegionalGas'
import { useRasterStatistics } from './hooks/useRasterStatistics'
import { useLegendData } from './hooks/useLegendData' // ✅ ADD
import { useLocale } from './hooks/useLocale'
import type { MapInfo } from './types'
import type { OverlayFeatureRecord } from './types/overlayFeature'
import {
  resolveTashkentSoatoFromOverlay,
  TASHKENT_VILOYAT_SOATO,
} from './types/overlayFeature'
import { PARAMETERS, GAS_COLORS, DEFAULT_OVERLAY_VISIBILITY, OVERLAY_TABLE_ENABLED, type OverlayLayerKey } from './constants'
import { prefetchTemperatureRastersForDate } from './utils/imageServerTemperatureLoader'
import { formatGasDisplayValue } from './utils/gasUtils'
import { getLatestWindDate, type WindHeight } from './utils/imageServerWindLoader'
import { getAvailableGasDates, getRasterName, prefetchGasRasterCaches, prefetchGasRasterPriority, prefetchGasRasterForDate, prefetchAdjacentGasDates, peekRasterInfo, ensureGasDate, didRasterLookupFail } from './utils/imageServerGasLoader'
import Header from './components/Header'
import MapSection from './components/MapSection'
import ForecastWorkspace from './forecast/ForecastWorkspace'
import ChartSection from './components/ChartSection'
import MethaneTablePanel from './components/MethaneTablePanel'
import OverlayTablePanel from './components/OverlayTablePanel'
import { CardLoadingOverlay } from './components/CardLoadingOverlay'
import DownloadModal from './components/DownloadModal'
import DownloadToast from './components/DownloadToast'
import InfoModal from './components/InfoModal'
import type { DownloadFormData } from './components/DownloadForm'
import { performWordDownload } from './utils/performWordDownload'
import regionsData from './regions.json'
import { DEFAULT_API_BASE_URL, TEMPERATURE_IMAGE_SERVER_URL, WIND_IMAGE_SERVER_URL } from './serviceUrls'
import './style.css'

type SatType = 'all' | 'type2'

const normalizeImageServerUrl = (serviceUrl: string) => {
  const clean = serviceUrl.trim().replace(/\/+$/, '')
  return clean.endsWith('/ImageServer') ? clean : `${clean}/ImageServer`
}

const getGasImageUrl = (gas: string, satType: SatType) => {
  const root =
    satType === 'type2'
      ? `https://sgm.uzspace.uz/image/rest/services/Atmosphere_${gas}_2025_type2/`
      : `https://sgm.uzspace.uz/image/rest/services/Atmosphere_${gas}_2025_all/ImageServer`
  return normalizeImageServerUrl(root)
}

const getHour = () => new Date().getHours()

const Widget = (props: AllWidgetProps<IMConfig>) => {
  const { config, id } = props
  const { t, locale } = useLocale()


  const [globe, setGlobe] = useState(false)
  const [forecastActive, setForecastActive] = useState(false)
  const [maxarVisible, setMaxarVisible] = useState(false)
  const [selectedParameter, setSelectedParameter] = useState('')
  const [selectedRegion, setSelectedRegion] = useState('all')
  const [selectedCountry, setSelectedCountry] = useState('uz')
  const [satelliteType, setSatelliteType] = useState<SatType>('all')

  // ── Region access control ────────────────────────────────────────────────
  const [accessStatus, setAccessStatus] = useState<'loading' | 'allowed' | 'denied'>('loading')
  const [lockedRegion, setLockedRegion] = useState<string | null>(null)

  // ── Режим "Потенциальные источники метана" ──────────────────────────────
  const [methaneMode, setMethaneMode] = useState(false)
  const [selectedEmitObjectId, setSelectedEmitObjectId] = useState<number | null>(null)
  // Сохраняем газ, выбранный до входа в режим метана, чтобы восстановить при выходе
  const prevParameterRef = useRef<string>('')

  useEffect(() => {
    const rawAccessConfig = (config as any)?.accessConfig
    const accessConfig = rawAccessConfig
      ? (typeof rawAccessConfig.asMutable === 'function'
        ? rawAccessConfig.asMutable({ deep: true })
        : rawAccessConfig)
      : null

    let cancelled = false

    const resolveAccess = async () => {
      try {
        const result = await resolveWidgetAccess(accessConfig)
        if (cancelled) return

        if (result.status === 'no_rules') {
          // No access control configured — everyone has full access
          setAccessStatus('allowed')
          return
        }

        if (!result.canAccess) {
          setAccessStatus('denied')
          return
        }

        if (result.isFullAccess) {
          // Full access group — no region lock
          setAccessStatus('allowed')
          return
        }

        // rule_access — read region_soato from accessValues to determine lock
        const soato = result.accessValues['region_soato']
        if (soato) {
          const soatoStr = String(soato).trim()
          setLockedRegion(soatoStr)
          setSelectedRegion(soatoStr)
        }
        setAccessStatus('allowed')
      } catch {
        if (!cancelled) setAccessStatus('denied')
      }
    }

    resolveAccess()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleMethaneModeChange = useCallback((active: boolean) => {
    setMethaneMode(active)
    if (active) {
      setOverlayWorkspace(false)
      setSelectedParameter(prev => {
        prevParameterRef.current = prev  // сохраняем текущий газ
        return 'CH4'
      })
      // EMIT и справочные оверлеи взаимно исключают друг друга
      setOverlayVisibility({ ...DEFAULT_OVERLAY_VISIBILITY })
      setSelectedOverlayObjectId(null)
      setOverlayRows([])
    } else {
      setSelectedEmitObjectId(null)
      setSelectedParameter(prevParameterRef.current)  // восстанавливаем предыдущий газ
    }
  }, [])

  // Смена газа через dropdown — всегда выключает methane mode (radio-button логика)
  const handleParameterChange = useCallback((param: string) => {
    setSelectedParameter(param)
    setMethaneMode(false)
    setOverlayWorkspace(false)
  }, [])

  const [selectedDate, setSelectedDate] = useState('')
  const [currentWindHour, setCurrentWindHour] = useState(getHour())
  const [windEnabled, setWindEnabled] = useState(false)
  const [windHeight, setWindHeight] = useState<WindHeight>('10m')
  /** Дата ветра, когда газ (а значит и дата) не выбран — последняя дата с данными нужной высоты */
  const [fallbackWindDate, setFallbackWindDate] = useState('')
  const windDate = selectedDate || fallbackWindDate
  const [overlayVisibility, setOverlayVisibility] = useState({ ...DEFAULT_OVERLAY_VISIBILITY })
  /** Режим Qatlamlar: справа таблица (даже если все слои выкл.) вместо графика Statistika */
  const [overlayWorkspace, setOverlayWorkspace] = useState(false)
  const [overlayLoading, setOverlayLoading] = useState<Partial<Record<OverlayLayerKey, boolean>>>({})
  const [overlayErrors, setOverlayErrors] = useState<Partial<Record<OverlayLayerKey, string>>>({})
  const [overlayRows, setOverlayRows] = useState<OverlayFeatureRecord[]>([])
  const [selectedOverlayObjectId, setSelectedOverlayObjectId] = useState<number | null>(null)

  // Подтянуть новые ключи / убрать устаревшие (например qattiq) после hot-reload
  useEffect(() => {
    setOverlayVisibility((prev) => {
      const next = { ...DEFAULT_OVERLAY_VISIBILITY }
      let changed = false
        ; (Object.keys(DEFAULT_OVERLAY_VISIBILITY) as OverlayLayerKey[]).forEach((k) => {
          if (typeof prev[k] === 'boolean') {
            next[k] = prev[k]
          } else {
            changed = true
          }
        })
      Object.keys(prev).forEach((k) => {
        if (!(k in DEFAULT_OVERLAY_VISIBILITY)) changed = true
      })
      if (!changed) {
        const same = (Object.keys(DEFAULT_OVERLAY_VISIBILITY) as OverlayLayerKey[])
          .every((k) => prev[k] === next[k])
        if (same && Object.keys(prev).length === Object.keys(next).length) return prev
      }
      return next
    })
  }, [])

  const activeOverlayKeys = useMemo((): OverlayLayerKey[] => {
    return (Object.keys(DEFAULT_OVERLAY_VISIBILITY) as OverlayLayerKey[])
      .filter((k) => overlayVisibility[k])
  }, [overlayVisibility])

  const overlayTableMode = OVERLAY_TABLE_ENABLED && overlayWorkspace && !methaneMode

  const handleOverlayVisibilityChange = useCallback((key: OverlayLayerKey, visible: boolean) => {
    setOverlayVisibility((prev) => ({
      ...prev,
      [key]: visible,
    }))
    setSelectedOverlayObjectId(null)
    if (visible) {
      setOverlayWorkspace(true)
      setMethaneMode(false)
      setSelectedEmitObjectId(null)
      // верхний дропдаун региона → Ташкент (как при ручном выборе)
      if (!lockedRegion) setSelectedRegion(TASHKENT_VILOYAT_SOATO)
    } else {
      setOverlayErrors((prev) => {
        if (!prev[key]) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }, [lockedRegion])

  // Клик по таблице / карте оверлея → переключить регион (город или вилоят)
  useEffect(() => {
    if (lockedRegion) return
    if (selectedOverlayObjectId == null) return
    // OBJECTID пересекаются между слоями — предпочитаем видимый / активный слой
    const visibleKeys = new Set(
      (Object.entries(overlayVisibility) as [OverlayLayerKey, boolean][])
        .filter(([, v]) => v)
        .map(([k]) => k),
    )
    const row =
      overlayRows.find((r) => r.objectId === selectedOverlayObjectId && visibleKeys.has(r.layerKey))
      || overlayRows.find((r) => r.objectId === selectedOverlayObjectId)
    if (!row) return
    const soato = resolveTashkentSoatoFromOverlay(row)
    setSelectedRegion((prev) => (prev === soato ? prev : soato))
  }, [selectedOverlayObjectId, overlayRows, lockedRegion, overlayVisibility])

  const handleOverlayLoadingChange = useCallback((key: OverlayLayerKey, loading: boolean) => {
    setOverlayLoading(prev => {
      if (Boolean(prev[key]) === loading) return prev
      return { ...prev, [key]: loading }
    })
  }, [])

  const handleOverlayErrorChange = useCallback((key: OverlayLayerKey, error: string | null) => {
    setOverlayErrors(prev => {
      if (error) return { ...prev, [key]: error }
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  const prefetchedTemperatureDatesRef = useRef<Set<string>>(new Set())
  const [availableDates, setAvailableDates] = useState<string[]>([])

  const [hoverInfo, setHoverInfo] = useState<Partial<MapInfo> | null>(null)
  const [zoomRange, setZoomRange] = useState<[number, number]>([0, 11])
  const [progress, setProgress] = useState(72)
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false)
  const [isChartModalOpen, setIsChartModalOpen] = useState(false)
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false)
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false)
  const [downloadUiPhase, setDownloadUiPhase] = useState<'idle' | 'loading' | 'success'>('idle')
  const [downloadToast, setDownloadToast] = useState<
    null | { kind: 'success' | 'error'; filename?: string }
  >(null)

  const parameterLabel = t(`parameters.${selectedParameter}`) || ''

  const apiBaseUrl = useMemo(() => {
    const raw = (config as any)?.apiBaseUrl
    const base =
      typeof raw === 'string' && raw.trim().length > 0
        ? raw.trim()
        : DEFAULT_API_BASE_URL
    return base.replace(/\/+$/, '')
  }, [config])

  const overlayGisAuth = useMemo(() => {
    // Пароль из конфига больше не читаем (уйдёт в браузер). Auth = EXB session.
    return null
  }, [config])

  useEffect(() => {
    // В режиме источников метана CH4 всегда активен — не переключаем
    if (methaneMode) return
    // Пользователь явно снял выбор газа — не переключаем автоматически
    if (!selectedParameter) return

    const filtered =
      satelliteType === 'type2'
        ? PARAMETERS.filter(p => p.value !== 'CH4' && p.value !== 'AERAI')
        : PARAMETERS

    const ok = filtered.some(p => p.value === selectedParameter)
    if (!ok && filtered.length > 0) {
      setSelectedParameter(filtered[0].value)
    }
  }, [satelliteType, selectedParameter, methaneMode])

  const noDataPopupText = useMemo(() => {
    const messages: Record<string, string> = {
      en:
        "Satellite data for the selected area and time period is unavailable due to limitations related to data collection and/or processing, including issues with data availability and quality (cloud cover, orbital coverage, or processing failures).",
      'uz-Latn':
        "Sun’iy yo‘ldosh ma’lumotlari belgilangan hudud va vaqt oralig‘i uchun ma’lumotlarni yig‘ish va/yoki qayta ishlashdagi cheklovlar, jumladan ma’lumotlarning mavjudligi va sifati bilan bog‘liq muammolar (bulutlilik, orbital qamrov yoki qayta ishlashdagi nosozliklar) sababli mavjud emas.",
      'uz-Cyrl':
        "Сунъий йўлдош маълумотлари белгиланган ҳудуд ва вақт оралиғи учун маълумотларни йиғиш ва/ёки қайта ишлашдаги чекловлар, жумладан маълумотларнинг мавжудлиги ва сифати билан боғлиқ муаммолар (булутлилик, орбитал қамров ёки қайта ишлашдаги носозликлар) сабабли мавжуд эмас.",
      ru:
        "Спутниковые данные для указанной территории и временного периода отсутствуют по причине ограничений, связанных со сбором и/или обработкой данных, включая проблемы с доступностью и качеством данных (облачность, орбитальное покрытие или сбои при обработке)."
    }
    return messages[locale] || messages.ru
  }, [locale])

  const methaneImageUrl = getGasImageUrl('CH4', satelliteType)
  const coImageUrl = getGasImageUrl('CO', satelliteType)
  const no2ImageUrl = getGasImageUrl('NO2', satelliteType)
  const hchoImageUrl = getGasImageUrl('HCHO', satelliteType)
  const o3ImageUrl = getGasImageUrl('O3', satelliteType)
  const aeraiImageUrl = getGasImageUrl('AERAI', satelliteType)
  const so2ImageUrl = getGasImageUrl('SO2', satelliteType)

  const temperatureImageUrl = TEMPERATURE_IMAGE_SERVER_URL
  const defaultImageUrl = methaneImageUrl

  const effectiveImageServerUrl = !selectedParameter
    ? undefined
    : selectedParameter === 'CH4'
      ? methaneImageUrl
      : selectedParameter === 'CO'
        ? coImageUrl
        : selectedParameter === 'NO2'
          ? no2ImageUrl
          : selectedParameter === 'HCHO'
            ? hchoImageUrl
            : selectedParameter === 'O3'
              ? o3ImageUrl
              : selectedParameter === 'AERAI'
                ? aeraiImageUrl
                : selectedParameter === 'SO2'
                  ? so2ImageUrl
                  : undefined

  // Map identify updates only cursor information, never the regional statistics card.
  const handleMapClick = useCallback((info: Partial<MapInfo>) => {
    setHoverInfo(prev => {
      const next = { ...prev }
      if ('temperature' in info) next.temperature = info.temperature
      if ('windSpeed' in info) next.windSpeed = info.windSpeed
      if (info.temperatureSource !== undefined) next.temperatureSource = info.temperatureSource
      if (info.windSource !== undefined) next.windSource = info.windSource
      if ('gasValue' in info) next.gasValue = info.gasValue
      if ('gasParameter' in info) next.gasParameter = info.gasParameter
      return next
    })
  }, [])

  const handleCountryChange = useCallback((newCountry: string) => {
    if (lockedRegion) return // locked users cannot change country
    setSelectedCountry(newCountry)
    setSelectedRegion('all')
    setSelectedEmitObjectId(null) // сброс выбранного полигона эмиссии
  }, [lockedRegion])

  const handleRegionChange = useCallback((newRegion: string) => {
    if (lockedRegion) return // locked users cannot change region
    setSelectedRegion(prev => globe && newRegion === prev ? 'all' : newRegion)
    // Сброс выбора — не блокирует переход региона на карте
    setSelectedEmitObjectId(null)
    setSelectedOverlayObjectId(null)
  }, [lockedRegion, globe])

  // Same map-click toggle as the 3D globe; the 2D dropdown keeps its existing behavior.
  const handleMapRegionSelect = useCallback((newRegion: string) => {
    if (lockedRegion || globe) return
    setSelectedRegion(prev => newRegion === prev ? 'all' : newRegion)
    setSelectedEmitObjectId(null)
    setSelectedOverlayObjectId(null)
  }, [lockedRegion, globe])

  const legendBaseColor = GAS_COLORS[selectedParameter] || GAS_COLORS.CO

  // ✅ ГРАФИК — через API, автообновление при смене дропдаунов в ChartSection
  const [chartYear, setChartYear] = useState(() => new Date().getFullYear())
  // 13 = whole year view by default
  const [chartMonths, setChartMonths] = useState(() => 13)
  // True once the user explicitly opens the chart modal or changes year/month dropdowns
  const [chartUserActivated, setChartUserActivated] = useState(false)

  // Activate chart when the modal is opened by the user
  useEffect(() => {
    if (isChartModalOpen) setChartUserActivated(true)
  }, [isChartModalOpen])

  const handleChartFetch = useCallback((year: number, months: number) => {
    setChartYear(year)
    setChartMonths(months)
    setChartUserActivated(true)
  }, [])

  const [isFullscreen, setIsFullscreen] = useState(true)
  const [chartSectionRevealed, setChartSectionRevealed] = useState(false)
  const [nonFullscreenStable, setNonFullscreenStable] = useState(false)
  const [layoutSettled, setLayoutSettled] = useState(false)

  // Запрос к API графика — только после явного действия пользователя (клик на "График")
  // В fullscreen: после открытия модалки; в wide-режиме: после изменения год/месяц или открытия модалки
  const chartEnabled =
    chartUserActivated && (
      isChartModalOpen ||
      (layoutSettled && chartSectionRevealed && nonFullscreenStable && !isFullscreen)
    )

  const { chartData, loading } = useChartData({
    apiBaseUrl,
    parameter: selectedParameter,
    region: selectedRegion,
    year: chartYear,
    months: chartMonths,
    satelliteType,
    enabled: chartEnabled,
  })

  // ✅ ЛЕГЕНДА — через API /api/legenda (S5/ADS + date)
  const {
    minValue: apiLegendMinValue,
    maxValue: apiLegendMaxValue,
    unit: apiLegendUnit,
    hasNoData: apiLegendHasNoData,
    loading: apiLegendLoading
  } = useLegendData({
    apiBaseUrl,
    parameter: methaneMode ? undefined : selectedParameter,
    date: selectedDate,
    satelliteType
  })

  // Raster stats только как fallback, когда API легенды не дал min/max.
  // Задержка даёт тайлам газа и /api/legenda приоритет по сети.
  const [allowRasterFallback, setAllowRasterFallback] = useState(false)
  useEffect(() => {
    setAllowRasterFallback(false)
    if (methaneMode || !selectedParameter) return
    const t = setTimeout(() => setAllowRasterFallback(true), 1500)
    return () => clearTimeout(t)
  }, [selectedParameter, selectedDate, satelliteType, methaneMode])

  const needRasterStatsFallback =
    allowRasterFallback &&
    !apiLegendLoading &&
    apiLegendMinValue == null &&
    apiLegendMaxValue == null

  const {
    minValue: rasterMinValue,
    maxValue: rasterMaxValue,
    uniqueValues: rasterUniqueValues,
    hasNoData: rasterHasNoData,
    loading: rasterStatsLoading
  } = useRasterStatistics({
    imageServerUrl: effectiveImageServerUrl,
    parameter: selectedParameter,
    date: selectedDate,
    region: selectedRegion,
    enabled: needRasterStatsFallback
  })

  // ❗️Опционально: если хочешь, чтобы визуал карты совпадал с легендой API,
  // используй apiLegendMin/Max как приоритет для stretch:
  const renderMin = apiLegendMinValue ?? rasterMinValue ?? undefined
  const renderMax = apiLegendMaxValue ?? rasterMaxValue ?? undefined

  const warmGasUrls = useMemo(
    () => [
      { parameter: 'AERAI', url: aeraiImageUrl },
      { parameter: 'O3', url: o3ImageUrl },
      { parameter: 'CH4', url: methaneImageUrl },
      { parameter: 'CO', url: coImageUrl },
      { parameter: 'NO2', url: no2ImageUrl },
      { parameter: 'HCHO', url: hchoImageUrl },
      { parameter: 'SO2', url: so2ImageUrl },
    ],
    [
      aeraiImageUrl,
      o3ImageUrl,
      methaneImageUrl,
      coImageUrl,
      no2ImageUrl,
      hchoImageUrl,
      so2ImageUrl,
    ],
  )

  const { mapReady, startupFailed, retryStartup, requestTemperatureDebounced, clearMapHoverState, mapRef, viewRef, mapLoading, mapEntrance, lockEmitRaster, zoomToOverlayFeature } = useMap({
    maxarVisible: !globe && maxarVisible,
    allowed: accessStatus === "allowed",
    imageServerUrl: effectiveImageServerUrl,
    selectedRegion,
    selectedCountry,
    locale,
    onMapClick: handleMapClick,
    onRegionSelect: handleMapRegionSelect,
    baseColor: legendBaseColor,
    opacity: progress / 100,
    minValue: renderMin,
    maxValue: renderMax,
    paletteName: selectedParameter.toLowerCase(),
    selectedDate,
    selectedParameter,
    temperatureDate: selectedDate,
    temperatureHour: currentWindHour,
    windEnabled,
    windHeight,
    windDate,
    windHour: currentWindHour,
    satelliteType,
    methaneMode,
    onEmitRasterSelected: setSelectedEmitObjectId,
    lockedRegion,
    overlayVisibility,
    onOverlayLoadingChange: handleOverlayLoadingChange,
    onOverlayErrorChange: handleOverlayErrorChange,
    onOverlayFeaturesChange: setOverlayRows,
    onOverlayFeatureSelected: setSelectedOverlayObjectId,
    overlayGisAuth,
    isFullscreen,
    warmGasUrls,
  })

  const mapLoadingText = mapEntrance
    ? (t('map.loadingEntrance') || 'Открываем карту…')
    : (t('map.loadingRaster') || 'Загружаем растровые данные…')

  useEffect(() => {
    let cancelled = false

    // Не конкурируем с загрузкой тайлов газа: греем кеш температуры после паузы
    const timer = setTimeout(async () => {
      if (!selectedDate || prefetchedTemperatureDatesRef.current.has(selectedDate)) return
      try {
        await prefetchTemperatureRastersForDate(temperatureImageUrl, selectedDate)
        if (!cancelled) prefetchedTemperatureDatesRef.current.add(selectedDate)
      } catch {
        // ignore
      }
    }, 4000)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [selectedDate, temperatureImageUrl])

  const [noDataForSelectedDate, setNoDataForSelectedDate] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setChartSectionRevealed(true), 220)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    const t = setTimeout(() => setLayoutSettled(true), 400)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    if (isFullscreen) {
      setNonFullscreenStable(false)
      return
    }
    const t = setTimeout(() => setNonFullscreenStable(true), 280)
    return () => clearTimeout(t)
  }, [isFullscreen])

  /** Сайдбарный DatePicker монтируется только в fullscreen — при выходе закрываем, иначе «залипшее» open */
  useEffect(() => {
    if (!isFullscreen) {
      setIsDatePickerOpen(false)
    }
  }, [isFullscreen])

  // Перед показом слоя — гарантируем дату с реальным растром (CH4 отстаёт от «сегодня»)
  useEffect(() => {
    if (!selectedParameter || !effectiveImageServerUrl) return
    let abort = false

    const resolve = async () => {
      try {
        const date = await ensureGasDate(
          effectiveImageServerUrl,
          selectedParameter,
          selectedDate || undefined
        )
        if (abort) return
        if (date && date !== selectedDate) {
          setSelectedDate(date)
        }
      } catch {
        // ignore
      }
    }

    resolve()
    return () => {
      abort = true
    }
    // selectedDate специально НЕ в deps — иначе цикл; подставляем актуальный через closure
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedParameter, effectiveImageServerUrl])

  useEffect(() => {
    if (!effectiveImageServerUrl) return
    let abort = false

    const load = async () => {
      try {
        const dates = await getAvailableGasDates(effectiveImageServerUrl, selectedParameter || undefined)
        if (!abort) setAvailableDates(dates)
      } catch {
        // Keep the last known dates when ArcGIS is temporarily unavailable.
      }
    }

    load()
    return () => {
      abort = true
    }
  }, [effectiveImageServerUrl, selectedParameter])

  // AERAI/O3 — прогрев при старте (тяжёлые)
  useEffect(() => {
    prefetchGasRasterPriority(aeraiImageUrl, 'AERAI', selectedDate || undefined)
    prefetchGasRasterPriority(o3ImageUrl, 'O3', selectedDate || undefined)
  }, [aeraiImageUrl, o3ImageUrl])

  // Смена даты: сначала текущий газ, остальные — в фоне с задержкой
  useEffect(() => {
    if (!selectedDate || !selectedParameter || !effectiveImageServerUrl) return

    prefetchGasRasterForDate(effectiveImageServerUrl, selectedParameter, selectedDate)
    prefetchAdjacentGasDates(effectiveImageServerUrl, selectedParameter, selectedDate, 2)

    const deferred = window.setTimeout(() => {
      prefetchGasRasterCaches(warmGasUrls, selectedDate)
    }, 500)

    return () => window.clearTimeout(deferred)
  }, [selectedDate, selectedParameter, effectiveImageServerUrl, warmGasUrls])

  const handlePrefetchDate = useCallback((date: string) => {
    if (!date || !selectedParameter || !effectiveImageServerUrl) return
    prefetchGasRasterForDate(effectiveImageServerUrl, selectedParameter, date)
  }, [selectedParameter, effectiveImageServerUrl])

  useEffect(() => {
    if (availableDates.length === 0) return
    if (!selectedDate) {
      const latest = availableDates[availableDates.length - 1]
      if (latest) setSelectedDate(latest)
      return
    }
    if (availableDates.includes(selectedDate)) return

    const latestAvailableDate = availableDates[availableDates.length - 1]
    if (latestAvailableDate && latestAvailableDate !== selectedDate) {
      setSelectedDate(latestAvailableDate)
    }
  }, [availableDates, selectedDate])

  useEffect(() => {
    if (!selectedParameter || !effectiveImageServerUrl) {
      setNoDataForSelectedDate(false)
      return
    }
    let abort = false

    const check = async () => {
      try {
        const peek = peekRasterInfo(
          effectiveImageServerUrl,
          selectedParameter,
          selectedDate,
        )
        if (peek !== undefined) {
          if (!abort) setNoDataForSelectedDate(!peek?.name && availableDates.length > 0 && !availableDates.includes(selectedDate))
          return
        }

        setNoDataForSelectedDate(false)
        const rasterName = await getRasterName(
          effectiveImageServerUrl,
          selectedParameter,
          selectedDate
        )
        if (!abort) setNoDataForSelectedDate(
          !rasterName && availableDates.length > 0 &&
          !didRasterLookupFail(effectiveImageServerUrl, selectedParameter, selectedDate) &&
          !availableDates.includes(selectedDate)
        )
      } catch {
        if (!abort) setNoDataForSelectedDate(false)
      }
    }

    check()
    return () => {
      abort = true
    }
  }, [selectedParameter, selectedDate, effectiveImageServerUrl, availableDates])

  const formatValue = useCallback(
    (value: unknown, unit?: string): string => {
      const num = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(num)) return '-'

      const formatted = formatGasDisplayValue(num).replace('.', ',')
      if (selectedParameter === 'AERAI') return formatted

      const unitStr = unit || t(`parameters.${selectedParameter}.unit`) || t('unit')
      return `${formatted} ${unitStr}`
    },
    [t, selectedParameter]
  )

  const regionalGas = useLatestRegionalGas({
    apiBaseUrl,
    parameter: selectedParameter,
    region: selectedRegion,
    satelliteType,
    enabled: accessStatus === 'allowed' && !methaneMode,
  })
  const regionData = regionsData.find(r => r.region_soato === selectedRegion)
  const regionName = regionData ? regionData[locale] || regionData.ru
    : selectedRegion === 'all' ? t('selectRegion') : selectedRegion
  const mapInfo: MapInfo = {
    ...hoverInfo,
    region: regionName,
    date: regionalGas.point ? regionalGas.point.date.split('-').reverse().join('.') : '',
    value: regionalGas.point ? formatValue(regionalGas.point.value, regionalGas.point.unit) : '-',
  }

  useEffect(() => {
    if (chartData.length > 0) {
      setZoomRange([0, Math.max(0, chartData.length - 1)])
    }
  }, [chartData.length])

  const zoomAnimatingRef = useRef(false)

  const handleZoomIn = async () => {
    const view = viewRef.current
    if (!view || zoomAnimatingRef.current) return

    const currentZoom = view.zoom ?? 6
    const maxZoom = view.constraints?.maxZoom ?? 20
    const targetZoom = Math.min(maxZoom, currentZoom + 1)
    if (targetZoom <= currentZoom + 0.01) return

    zoomAnimatingRef.current = true
    try {
      await view.goTo(
        { center: view.center, zoom: targetZoom },
        { duration: 750, easing: 'cubic-in-out' } as any,
      )
    } catch { /* ignore abort */ }
    finally {
      zoomAnimatingRef.current = false
    }
  }

  const handleZoomOut = async () => {
    const view = viewRef.current
    if (!view || zoomAnimatingRef.current) return

    const currentZoom = view.zoom ?? 6
    const minZoom = view.constraints?.minZoom ?? 6
    const targetZoom = Math.max(minZoom, currentZoom - 1)
    if (targetZoom >= currentZoom - 0.01) return

    zoomAnimatingRef.current = true
    try {
      await view.goTo(
        { center: view.center, zoom: targetZoom },
        { duration: 750, easing: 'cubic-in-out' } as any,
      )
    } catch { /* ignore abort */ }
    finally {
      zoomAnimatingRef.current = false
    }
  }

  // Газ не выбран → selectedDate пустая → ветер берёт последнюю дату с данными выбранной высоты
  useEffect(() => {
    if (!windEnabled || selectedDate) return
    let abort = false
    getLatestWindDate(WIND_IMAGE_SERVER_URL, windHeight).then((date) => {
      if (!abort) setFallbackWindDate(date ?? '')
    })
    return () => {
      abort = true
    }
  }, [windEnabled, windHeight, selectedDate])

  const handleInfoClick = () => {
    setIsChartModalOpen(false)
    setIsDownloadModalOpen(false)
    setIsDatePickerOpen(false)
    setIsInfoModalOpen(true)
  }

  const dismissDownloadToast = useCallback(() => setDownloadToast(null), [])

  const handleWordDownloadRequest = useCallback(
    async (data: DownloadFormData) => {
      setDownloadUiPhase('loading')
      try {
        const { filename } = await performWordDownload({ apiBaseUrl, locale, data })
        setDownloadUiPhase('success')
        setDownloadToast({ kind: 'success', filename })
        window.setTimeout(() => setDownloadUiPhase('idle'), 2200)
      } catch {
        setDownloadUiPhase('idle')
        setDownloadToast({ kind: 'error' })
      }
    },
    [apiBaseUrl, locale]
  )

  const isWideChartOpen =
    layoutSettled && chartSectionRevealed && nonFullscreenStable && !isFullscreen

  if (accessStatus === 'loading') {
    return (
      <div className="widget-access-loading">
        <CardLoadingOverlay
          inline
          className="widget-access-loading-inner"
          color="rgba(167, 139, 202, 0.9)"
          text="Проверка доступа…"
          textClassName="widget-access-loading-text"
        />
      </div>
    )
  }

  if (accessStatus === 'denied') {
    return (
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: '100%', height: '100%', background: '#1a1a2e', color: '#e0d0f0',
          fontFamily: 'sans-serif', padding: '32px', boxSizing: 'border-box',
        }}
      >
        <div style={{ textAlign: 'center', maxWidth: '360px' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px', lineHeight: 1 }}>🔒</div>
          <h2 style={{ color: '#c084fc', marginBottom: '12px', fontSize: '20px', fontWeight: 700 }}>
            Нет доступа
          </h2>
          <p style={{ color: '#9ca3af', fontSize: '14px', lineHeight: '1.6', margin: 0 }}>
            У вас нет прав для просмотра этого виджета.<br />
            Обратитесь к администратору системы.
          </p>
        </div>
      </div>
    )
  }

  // Keep the same MapView DOM node in both layouts, outside scaled ExB panels.
  return createPortal(
    <div
      className={`air-dashboard atmosphere-monitoring-widget ${isFullscreen ? 'atmosphere-monitoring-widget--fullscreen' : ''} ${isWideChartOpen ? 'widget-chart-wide-open' : ''}${forecastActive && !lockedRegion ? ' air-forecast-active' : ''}`}
      data-widget-id={id}
    >
      {!isFullscreen && (
        <Header
          sceneActive={globe}
          selectedParameter={selectedParameter}
          selectedRegion={selectedRegion}
          selectedCountry={selectedCountry}
          selectedDate={selectedDate}
          availableDates={availableDates}
          onParameterChange={handleParameterChange}
          onRegionChange={handleRegionChange}
          onCountryChange={handleCountryChange}
          onDateChange={setSelectedDate}
          satelliteType={satelliteType}
          methaneMode={methaneMode}
          onMethaneModeChange={handleMethaneModeChange}
          lockedRegion={lockedRegion}
        />
      )}

      {!mapReady && (
        <div className="air-startup" role="status">
          {startupFailed ? (
            <button type="button" onClick={retryStartup}>
              {t('emissions.error')} · {t('emissions.retry')}
            </button>
          ) : t('map.loadingEntrance')}
        </div>
      )}
      <div className="map-container-section">
        <MapSection
          forecastActive={forecastActive && !lockedRegion}
          onOpenForecast={() => {
            if (!lockedRegion && mapReady) {
              setIsInfoModalOpen(false)
              setIsChartModalOpen(false)
              setIsDownloadModalOpen(false)
              setIsDatePickerOpen(false)
              setForecastActive(true)
            }
          }}
          globe={globe} setGlobe={setGlobe}
          maxarVisible={maxarVisible} onMaxarVisibleChange={setMaxarVisible}
          mapReady={mapReady}
          identify3D={requestTemperatureDebounced}
          clear3D={clearMapHoverState}
          cloudRasterUrl={config?.cloudRasterUrl}
          mapRef={mapRef}
          viewRef={viewRef}
          mapInfo={mapInfo}
          mapInfoLoading={regionalGas.loading}
          mapInfoStatusText={regionalGas.error ? t('map.regionalStatsError') :
            !regionalGas.loading && selectedParameter && !regionalGas.point && !methaneMode ? t('noData') : undefined}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onInfoClick={handleInfoClick}
          onCloseSiblingOverlays={() => setIsInfoModalOpen(false)}
          isChartModalOpen={isChartModalOpen}
          setIsChartModalOpen={setIsChartModalOpen}
          isDownloadModalOpen={isDownloadModalOpen}
          setIsDownloadModalOpen={setIsDownloadModalOpen}
          isDatePickerOpen={isDatePickerOpen}
          setIsDatePickerOpen={setIsDatePickerOpen}
          progress={progress}
          onProgressChange={setProgress}

          // легенда: API /api/legenda (или /api/legend), fallback — raster statistics
          legendMinValue={apiLegendMinValue ?? rasterMinValue ?? undefined}
          legendMaxValue={apiLegendMaxValue ?? rasterMaxValue ?? undefined}
          legendUnit={apiLegendUnit ?? undefined}
          legendBaseColor={legendBaseColor}
          legendParameter={selectedParameter}
          legendLoading={apiLegendLoading && (apiLegendMinValue == null && rasterStatsLoading)}
          legendUniqueValues={rasterUniqueValues ?? null}
          legendHasNoData={
            apiLegendHasNoData &&
            rasterHasNoData &&
            apiLegendMinValue == null &&
            rasterMinValue == null
          }

          apiBaseUrl={apiBaseUrl}
          windDate={windDate}
          windHour={currentWindHour}
          onWindHourChange={setCurrentWindHour}
          windEnabled={windEnabled}
          onWindEnabledChange={setWindEnabled}
          windHeight={windHeight}
          onWindHeightChange={setWindHeight}
          overlayVisibility={overlayVisibility}
          onOverlayVisibilityChange={handleOverlayVisibilityChange}
          onOverlayPanelOpen={() => setOverlayWorkspace(true)}
          onExitOverlayWorkspace={() => setOverlayWorkspace(false)}
          overlayLoading={overlayLoading}
          overlayErrors={overlayErrors}
          mapLoading={mapLoading}
          mapLoadingText={mapLoadingText}
          mapEntrance={mapEntrance}
          showNoDataPopup={!mapLoading && noDataForSelectedDate}
          noDataText={noDataPopupText}

          chartData={chartData}
          chartLoading={loading}
          chartParameter={selectedParameter}
          chartParameterLabel={parameterLabel}
          chartZoomRange={zoomRange}
          onChartZoomRangeChange={setZoomRange}
          chartBaseColor={legendBaseColor}
          chartSelectedRegion={selectedRegion}
          onChartFetch={handleChartFetch}
          chartCurrentMonths={chartMonths}
          chartCurrentYear={chartYear}

          isFullscreen={isFullscreen}
          onFullscreenChange={setIsFullscreen}

          selectedParameter={selectedParameter}
          selectedRegion={selectedRegion}
          selectedCountry={selectedCountry}
          selectedDate={selectedDate}
          availableDates={availableDates}
          onParameterChange={handleParameterChange}
          onRegionChange={handleRegionChange}
          onCountryChange={handleCountryChange}
          onDateChange={setSelectedDate}
          onPrefetchDate={handlePrefetchDate}
          satelliteType={satelliteType}
          onSatelliteTypeChange={setSatelliteType}

          methaneMode={methaneMode}
          onMethaneModeChange={handleMethaneModeChange}
          lockEmitRaster={lockEmitRaster}
          selectedEmitObjectId={selectedEmitObjectId}
          onSelectedEmitObjectIdChange={setSelectedEmitObjectId}
          overlayTableMode={overlayTableMode}
          overlayRows={overlayRows}
          overlayActiveKeys={activeOverlayKeys}
          overlayTableLoading={activeOverlayKeys.some((k) => overlayLoading[k])}
          overlayTableError={
            activeOverlayKeys.map((k) => overlayErrors[k]).find(Boolean) ?? null
          }
          selectedOverlayObjectId={selectedOverlayObjectId}
          onSelectedOverlayObjectIdChange={setSelectedOverlayObjectId}
          zoomToOverlayFeature={zoomToOverlayFeature}
          downloadUiPhase={downloadUiPhase}
          lockedRegion={lockedRegion}
        />
      </div>

      {/* В fullscreen график только в модалке. В обычном режиме — не рендерим до layoutSettled, чтобы при входе секция графика вообще не появлялась в DOM и не мелькала. */}
      {layoutSettled && !isFullscreen && chartSectionRevealed && nonFullscreenStable && (
        methaneMode ? (
          <div className="methane-table-inline">
            <MethaneTablePanel
              viewRef={viewRef}
              lockEmitRaster={lockEmitRaster}
              externalActiveId={selectedEmitObjectId}
              onActiveChange={setSelectedEmitObjectId}
              lockedRegionSoato={lockedRegion ?? undefined}
            />
          </div>
        ) : overlayTableMode ? (
          <div className="methane-table-inline">
            <OverlayTablePanel
              rows={overlayRows}
              activeLayerKeys={activeOverlayKeys}
              selectedRegion={selectedRegion}
              loading={activeOverlayKeys.some((k) => overlayLoading[k])}
              error={activeOverlayKeys.map((k) => overlayErrors[k]).find(Boolean) ?? null}
              viewRef={viewRef}
              zoomToOverlayFeature={zoomToOverlayFeature}
              externalActiveId={selectedOverlayObjectId}
              onActiveChange={setSelectedOverlayObjectId}
            />
          </div>
        ) : (
          <ChartSection
            chartData={chartData}
            loading={loading}
            parameter={selectedParameter}
            parameterLabel={parameterLabel}
            zoomRange={zoomRange}
            onZoomRangeChange={setZoomRange}
            baseColor={legendBaseColor}
            selectedRegion={selectedRegion}
            onFetch={handleChartFetch}
            currentMonths={chartMonths}
            currentYear={chartYear}
          />
        )
      )}

      <DownloadModal
        isOpen={isDownloadModalOpen}
        onClose={() => setIsDownloadModalOpen(false)}
        apiBaseUrl={apiBaseUrl}
        selectedParameter={selectedParameter}
        selectedCountry={selectedCountry}
        selectedRegion={selectedRegion}
        onWordDownloadRequest={handleWordDownloadRequest}
      />

      {downloadToast && (
        <DownloadToast
          kind={downloadToast.kind}
          filename={downloadToast.filename}
          title={downloadToast.kind === 'success' ? t('download.toastSaved') : t('download.toastError')}
          subtitle={downloadToast.kind === 'error' ? t('download.error') : undefined}
          onDismiss={dismissDownloadToast}
        />
      )}

      {forecastActive && !lockedRegion && (
        <ForecastWorkspace apiBaseUrl={apiBaseUrl} locale={locale} initialGas={selectedParameter}
          initialWind={windEnabled} initial3d={globe} initialOpacity={progress}
          onClose={() => setForecastActive(false)} />
      )}

      <InfoModal
        parameter={selectedParameter}
        isOpen={isInfoModalOpen}
        onClose={() => setIsInfoModalOpen(false)}
        satelliteType={satelliteType}
        windEnabled={windEnabled}
      />
    </div>,
    document.body
  )
}

export default Widget
