/** @jsx jsx */
/** @jsxFrag React.Fragment */
import { jsx } from 'jimu-core';
import React, { RefObject, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { MapInfo } from '../types';
import MapInfoBox from './MapInfoBox';
import Globe from '../globe/Globe';
import { ForecastIcon } from '../forecast/ForecastWorkspace';
import { forecastLabels } from '../forecast/labels';
import MapControls from './MapControls';
import MapLegend from './MapLegend';
import MapProgress from './MapProgress';
import WindAnimation from './WindAnimation';
import TemperatureCursor from './TemperatureCursor';
import ChartSection from './ChartSection';
import { ChartDataPoint } from '../types';
import DatePicker from './DatePicker';
import LanguageSelector from './LanguageSelector';
import ProfileSelector from './ProfileSelector';
import CustomDropdown from './CustomDropdown';
import { GAS_COLORS, PARAMETERS, OVERLAY_TABLE_ENABLED } from '../constants';
import { useLocale } from '../hooks/useLocale';
import { MapPinIcon, AtomIcon } from './Icons';
import lineChartIcon from '../assets/Line Chart.svg';
import infoIcon from '../assets/Info.svg';
import regionsData from '../regions.json';
import countriesData from '../countries.json'; // ✅ ДОБАВЛЕНО
import './MapSection.css';
import './RightControlsLayout.css';
import NoDataPopup from './NoDataPopup';
import MethaneSourcesToggle from './MethaneSourcesToggle';
import WindHeightSwitch from './WindHeightSwitch';
import type { WindHeight } from '../utils/imageServerWindLoader';
import MethaneTablePanel from './MethaneTablePanel';
import EmissionsComparisonCard from './EmissionsComparisonCard';

/** Размер таблицы оверлеев по умолчанию (пользователь может растянуть за угол) */
const OVERLAY_TABLE_WIDTH = 380;
const OVERLAY_TABLE_MAX_HEIGHT = 320;
import { fetchEmissionsComparison } from '../utils/emissionsComparison';
import OverlayTablePanel from './OverlayTablePanel';
import { CardLoadingOverlay } from './CardLoadingOverlay';
import OverlayLayersPanel, {
  type OverlayVisibility,
  type OverlayLoading,
  type OverlayErrors,
} from './OverlayLayersPanel';
import type { OverlayLayerKey } from '../constants';
import type { OverlayFeatureRecord } from '../types/overlayFeature';

interface MapSectionProps {
  forecastActive?: boolean;
  onOpenForecast?: () => void;
  globe: boolean;
  setGlobe: React.Dispatch<React.SetStateAction<boolean>>;
  maxarVisible: boolean;
  onMaxarVisibleChange: (enabled:boolean)=>void;
  mapReady: boolean;
  identify3D: (lon:number,lat:number)=>void;
  clear3D: ()=>void;
  cloudRasterUrl?: string;
  mapRef: RefObject<HTMLDivElement>;
  viewRef: RefObject<__esri.MapView | null>;
  mapInfo: MapInfo | null;
  mapInfoLoading?: boolean;
  mapInfoStatusText?: string;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onInfoClick?: () => void;
  onCloseSiblingOverlays?: () => void;
  isChartModalOpen?: boolean;
  setIsChartModalOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  isDownloadModalOpen?: boolean;
  setIsDownloadModalOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  isDatePickerOpen?: boolean;
  setIsDatePickerOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  progress?: number;
  onProgressChange?: (value: number) => void;
  onPlayPause?: () => void;
  legendMinValue?: number;
  legendMaxValue?: number;
  legendBaseColor?: string;
  legendParameter?: string;
  legendUnit?: string | null;
  legendLoading?: boolean;
  legendUniqueValues?: number[] | null;
  legendHasNoData?: boolean;
  apiBaseUrl?: string;
  windDate?: string;
  windHour?: number;
  onWindHourChange?: (hour: number) => void;
  windEnabled?: boolean;
  onWindEnabledChange?: (enabled: boolean) => void;
  /** Высота ветра 10 м / 100 м */
  windHeight?: WindHeight;
  onWindHeightChange?: (height: WindHeight) => void;
  mapLoading?: boolean;
  mapLoadingText?: string;
  /** Первый вход — мягкий reveal + zoom-in */
  mapEntrance?: boolean;
  showNoDataPopup?: boolean;
  noDataText?: string;
  chartData?: ChartDataPoint[];
  chartLoading?: boolean;
  chartParameter?: string;
  chartParameterLabel?: string;
  chartZoomRange?: [number, number];
  onChartZoomRangeChange?: (range: [number, number]) => void;
  chartBaseColor?: string;
  chartSelectedRegion?: string;
  onChartFetch?: (year: number, months: number) => void;
  chartCurrentMonths?: number;
  chartCurrentYear?: number;
  isFullscreen?: boolean;
  onFullscreenChange?: (value: boolean) => void;
  selectedParameter?: string;
  selectedRegion?: string;
  selectedCountry?: string; // ✅ ДОБАВЛЕНО
  selectedDate?: string;
  availableDates?: string[];
  onParameterChange?: (value: string) => void;
  onRegionChange?: (value: string) => void;
  onCountryChange?: (value: string) => void; // ✅ ДОБАВЛЕНО
  onDateChange?: (value: string) => void;
  onPrefetchDate?: (date: string) => void;
  satelliteType?: 'all' | 'type2';
  onSatelliteTypeChange?: (value: 'all' | 'type2') => void;
  methaneMode?: boolean;
  onMethaneModeChange?: (active: boolean) => void;
  lockEmitRaster?: (objectId: number) => Promise<void>;
  selectedEmitObjectId?: number | null;
  onSelectedEmitObjectIdChange?: (objectId: number | null) => void;
  /** Таблица оверлея (как EMIT) */
  overlayTableMode?: boolean;
  overlayRows?: OverlayFeatureRecord[];
  overlayActiveKeys?: OverlayLayerKey[];
  overlayTableLoading?: boolean;
  overlayTableError?: string | null;
  selectedOverlayObjectId?: number | null;
  onSelectedOverlayObjectIdChange?: (objectId: number | null) => void;
  zoomToOverlayFeature?: (
    objectId: number | null,
    opts?: {
      duration?: number;
      intermediate?: boolean;
      prefetchOnly?: boolean;
      layerKey?: import('../constants').OverlayLayerKey;
    },
  ) => Promise<void>;
  /** Word download: idle | loading (pill anim) | success (check on button) */
  downloadUiPhase?: 'idle' | 'loading' | 'success';
  /** When set, region/country dropdowns are locked and map cannot pan outside this region */
  lockedRegion?: string | null;
  overlayVisibility?: OverlayVisibility;
  onOverlayVisibilityChange?: (key: OverlayLayerKey, visible: boolean) => void;
  /** Открыли панель Qatlamlar — режим таблицы справа */
  onOverlayPanelOpen?: () => void;
  /** Клик по графику — выйти из overlay workspace */
  onExitOverlayWorkspace?: () => void;
  overlayLoading?: OverlayLoading;
  overlayErrors?: OverlayErrors;
}

const MapSection = ({
  globe, setGlobe, maxarVisible, onMaxarVisibleChange,
  mapReady, identify3D, clear3D, cloudRasterUrl,
  mapRef,
  viewRef,
  mapInfo,
  mapInfoLoading = false,
  mapInfoStatusText,
  onZoomIn,
  onZoomOut,
  onInfoClick,
  onCloseSiblingOverlays,
  isChartModalOpen: externalChartOpen,
  setIsChartModalOpen: setExternalChartOpen,
  isDownloadModalOpen: externalDownloadOpen,
  setIsDownloadModalOpen: setExternalDownloadOpen,
  isDatePickerOpen: externalDatePickerOpen,
  setIsDatePickerOpen: setExternalDatePickerOpen,
  progress = 72,
  onProgressChange,
  onPlayPause,
  legendMinValue,
  legendMaxValue,
  legendBaseColor,
  legendParameter,
  legendUnit,
  legendLoading = false,
  legendUniqueValues,
  legendHasNoData = false,
  apiBaseUrl,
  windDate = new Date().toISOString().split('T')[0],
  windHour = new Date().getHours(),
  onWindHourChange,
  mapLoading = false,
  mapLoadingText,
  mapEntrance = false,
  showNoDataPopup = false,
  noDataText = 'Нет данных для этого района',
  chartData = [],
  chartLoading = false,
  chartParameter = '',
  chartParameterLabel = '',
  chartZoomRange,
  onChartZoomRangeChange,
  chartBaseColor = '#FF1493',
  chartSelectedRegion,
  onChartFetch,
  chartCurrentMonths = 0,
  chartCurrentYear,
  isFullscreen: externalIsFullscreen = true,
  onFullscreenChange,
  selectedParameter = 'CO',
  selectedRegion = 'all',
  selectedCountry = 'uz', // ✅ ДОБАВЛЕНО с default
  selectedDate = new Date().toISOString().split('T')[0],
  availableDates = [],
  onParameterChange,
  onRegionChange,
  onCountryChange, // ✅ ДОБАВЛЕНО
  onDateChange,
  onPrefetchDate,
  satelliteType = 'all',
  onSatelliteTypeChange,
  windEnabled: externalWindEnabled,
  onWindEnabledChange,
  windHeight = '10m',
  onWindHeightChange,
  methaneMode = false,
  onMethaneModeChange,
  lockEmitRaster,
  selectedEmitObjectId,
  onSelectedEmitObjectIdChange,
  overlayTableMode = false,
  overlayRows = [],
  overlayActiveKeys = [],
  overlayTableLoading = false,
  overlayTableError = null,
  selectedOverlayObjectId = null,
  onSelectedOverlayObjectIdChange,
  zoomToOverlayFeature,
  downloadUiPhase = 'idle',
  lockedRegion = null,
  forecastActive = false,
  onOpenForecast,
  overlayVisibility,
  onOverlayVisibilityChange,
  onOverlayPanelOpen,
  onExitOverlayWorkspace,
  overlayLoading,
  overlayErrors,
}: MapSectionProps) => {
  const [internalWindEnabled, setInternalWindEnabled] = useState(false);
  const windEnabled = externalWindEnabled !== undefined ? externalWindEnabled : internalWindEnabled;
  const setWindEnabled = (enabled: boolean) => {
    if (onWindEnabledChange) {
      onWindEnabledChange(enabled);
    } else {
      setInternalWindEnabled(enabled);
    }
  };
  const [darkTheme, setDarkTheme] = useState(false);
  const [internalIsFullscreen, setInternalIsFullscreen] = useState(true);
  const [internalChartOpen, setInternalChartOpen] = useState(false);
  const [internalDownloadOpen, setInternalDownloadOpen] = useState(false);
  const isChartModalOpen = setExternalChartOpen !== undefined ? (externalChartOpen ?? false) : internalChartOpen;
  const setIsChartModalOpen = setExternalChartOpen ?? setInternalChartOpen;
  const isDownloadModalOpen = setExternalDownloadOpen !== undefined ? (externalDownloadOpen ?? false) : internalDownloadOpen;
  const setIsDownloadModalOpen = setExternalDownloadOpen ?? setInternalDownloadOpen;
  const [showNoDataPopupOnClick, setShowNoDataPopupOnClick] = useState(false);
  const [showInterpolationNote, setShowInterpolationNote] = useState(false);
  const [internalDatePickerOpen, setInternalDatePickerOpen] = useState(false);
  const isDatePickerOpen = setExternalDatePickerOpen !== undefined ? (externalDatePickerOpen ?? false) : internalDatePickerOpen;
  const setIsDatePickerOpen = setExternalDatePickerOpen ?? setInternalDatePickerOpen;
  // Increment to force-close the fullscreen DatePicker from outside (uncontrolled-friendly)
  const [datePickerCloseKey, setDatePickerCloseKey] = useState(0);
  const chartButtonRef = useRef<HTMLButtonElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const [controlsCompact, setControlsCompact] = useState(false);
  const windAnchorRef = useRef<HTMLDivElement | null>(null);
  /** Сдвиг переключателя 10/100 м: в 2-колоночном режиме выносим его за правый край колонки */
  const [windHeightOffset, setWindHeightOffset] = useState(0);

  // ── Table panel: resize + pin ──────────────────────────────────────────
  const [tablePinned, setTablePinned] = useState(false);
  const [tableWidth, setTableWidth] = useState(680);
  const [tableHeight, setTableHeight] = useState(400);
  const [tablePos, setTablePos] = useState<{ left: number; top: number } | null>(null);
  /** Stable refs so event-handler closures always see current values */
  const tableWidthRef = useRef(680);
  const tableHeightRef = useRef(400);
  const tablePosRef = useRef<{ left: number; top: number } | null>(null);
  const tablePinnedRef = useRef(false);
  const tableUserResizedRef = useRef(false);
  // keep refs in sync
  useEffect(() => { tableWidthRef.current = tableWidth; }, [tableWidth]);
  useEffect(() => { tableHeightRef.current = tableHeight; }, [tableHeight]);
  useEffect(() => { tablePosRef.current = tablePos; }, [tablePos]);
  useEffect(() => { tablePinnedRef.current = tablePinned; }, [tablePinned]);

  // Мало строк → компактная высота (без пустого «полотна»)
  useEffect(() => {
    if (!isChartModalOpen || !(methaneMode || overlayTableMode)) {
      tableUserResizedRef.current = false;
      return;
    }
    if (tableUserResizedRef.current) return;

    const maxH = Math.min(Math.floor(window.innerHeight * 0.55), 480);
    // у оверлеев мало колонок (теплицы — только площадь): узкая таблица
    const w = overlayTableMode
      ? Math.min(OVERLAY_TABLE_WIDTH, window.innerWidth - 32)
      : 680;
    setTableWidth(w);
    tableWidthRef.current = w;
    if (overlayTableMode) {
      const n = Math.max(overlayRows?.length ?? 0, 0);
      const chrome = 128; // tabs + subheader + thead
      const rowH = 34;
      const ideal = chrome + Math.max(n, 1) * rowH + 12;
      // ≤8 строк — по контенту; больше — обычная высота
      const h = n > 0 && n <= 8
        ? Math.max(148, Math.min(ideal, maxH))
        : Math.min(OVERLAY_TABLE_MAX_HEIGHT, maxH);
      setTableHeight(h);
      tableHeightRef.current = h;
    } else {
      const h = Math.min(400, maxH);
      setTableHeight(h);
      tableHeightRef.current = h;
    }
  }, [isChartModalOpen, methaneMode, overlayTableMode, overlayRows?.length]);

  // Flash selected-gas-info on parameter change
  const gasInfoRef = useRef<HTMLDivElement | null>(null);
  const prevParamRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (prevParamRef.current !== undefined && prevParamRef.current !== selectedParameter && gasInfoRef.current) {
      gasInfoRef.current.classList.remove('gas-updated');
      void gasInfoRef.current.offsetWidth; // reflow to restart animation
      gasInfoRef.current.classList.add('gas-updated');
      const t = setTimeout(() => gasInfoRef.current?.classList.remove('gas-updated'), 500);
      return () => clearTimeout(t);
    }
    prevParamRef.current = selectedParameter;
  }, [selectedParameter]);

  const [ppmTooltipVisible, setPpmTooltipVisible] = useState(false);
  const [ppmTooltipRect, setPpmTooltipRect] = useState<{ top: number; left: number } | null>(null);
  const ppmButtonRef = useRef<HTMLDivElement | null>(null);
  const ppmTooltipHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeOtherOverlays = () => {
    onCloseSiblingOverlays?.();
    setIsDownloadModalOpen(false);
    setIsDatePickerOpen(false);
    setDatePickerCloseKey(prev => prev + 1);
  };

  // ── Table resize: drag top-left corner → resize from that corner ────────
  const handleTableResizeMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    tableUserResizedRef.current = true;
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = tableWidthRef.current;
    const startH = tableHeightRef.current;
    const startPos = tablePosRef.current ? { ...tablePosRef.current } : null;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX; // positive = moved right
      const dy = ev.clientY - startY; // positive = moved down
      // top-left handle: left → wider, up → taller
      const newW = Math.max(320, Math.min(startW - dx, window.innerWidth - 40));
      const newH = Math.max(140, Math.min(startH - dy, window.innerHeight - 80));
      tableWidthRef.current = newW;
      tableHeightRef.current = newH;
      setTableWidth(newW);
      setTableHeight(newH);
      // When pinned keep bottom-right corner fixed
      if (tablePinnedRef.current && startPos) {
        const newPos = {
          left: Math.max(0, startPos.left + startW - newW),
          top: Math.max(0, startPos.top + startH - newH),
        };
        tablePosRef.current = newPos;
        setTablePos(newPos);
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  // ── Table drag (only when pinned): drag the header bar ─────────────────
  const handleTableHeaderDragMouseDown = useCallback((e: React.MouseEvent) => {
    if (!tablePinnedRef.current) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startPos = tablePosRef.current ?? {
      left: window.innerWidth - tableWidthRef.current - 20,
      top: window.innerHeight - tableHeightRef.current - 130,
    };

    const onMove = (ev: MouseEvent) => {
      const newPos = {
        left: Math.max(0, Math.min(startPos.left + ev.clientX - startX, window.innerWidth - 80)),
        top: Math.max(0, Math.min(startPos.top + ev.clientY - startY, window.innerHeight - 60)),
      };
      tablePosRef.current = newPos;
      setTablePos(newPos);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  // ── PIN toggle ───────────────────────────────────────────────────────────
  const handleToggleTablePin = useCallback(() => {
    setTablePinned(prev => {
      const pinning = !prev;
      tablePinnedRef.current = pinning;
      if (pinning && !tablePosRef.current) {
        const pos = {
          left: window.innerWidth - tableWidthRef.current - 20,
          top: window.innerHeight - tableHeightRef.current - 130,
        };
        tablePosRef.current = pos;
        setTablePos(pos);
      }
      if (!pinning) {
        // Reset to default bottom-right anchor (keep size)
        tablePosRef.current = null;
        setTablePos(null);
      }
      return pinning;
    });
  }, []);

  useEffect(() => {
    if (showNoDataPopup) {
      setShowNoDataPopupOnClick(true);
    } else {
      setShowNoDataPopupOnClick(false);
    }
  }, [showNoDataPopup]);

  useEffect(() => {
    // В режиме источников метана CH4 всегда активен — не переключаем
    if (!onParameterChange || methaneMode) return;
    // Пользователь явно снял выбор газа — не переключаем автоматически
    if (!selectedParameter) return;

    const filteredParameters = satelliteType === 'type2'
      ? PARAMETERS.filter(param => param.value !== 'CH4' && param.value !== 'AERAI')
      : PARAMETERS;

    const isSelectedParameterAvailable = filteredParameters.some(param => param.value === selectedParameter);

    if (!isSelectedParameterAvailable && filteredParameters.length > 0) {
      const preferred = filteredParameters.find(p => p.value === 'CO')?.value;
      const nextParam = preferred || filteredParameters[0].value;

      if (nextParam !== selectedParameter) {
        onParameterChange(nextParam);
      }
    }
  }, [satelliteType, selectedParameter, onParameterChange, methaneMode]);

  const isFullscreen = onFullscreenChange ? externalIsFullscreen : internalIsFullscreen;

  // ── Controls column: switch to 2-col only when legend is visible AND overlaps ──
  useEffect(() => {
    if (!isFullscreen) { setControlsCompact(false); return; }

    const check = () => {
      const controlsEl = controlsRef.current;
      if (!controlsEl) return;

      // Legend is only rendered when: !methaneMode && isRegionSelected && legendParameter
      // Check the actual DOM element so we never compact unnecessarily
      const legendEl = document.querySelector<HTMLElement>('.map-section-fullscreen .map-legend-gradient');
      if (!legendEl) { setControlsCompact(false); return; }

      // Projected single-column height (use cell count, NOT DOM height → avoids oscillation)
      const cellCount = 7
        + (windEnabled ? 1 : 0)      // dark-mode toggle
        + (showNoDataPopup ? 1 : 0)  // no-data indicator
        + (overlayVisibility ? 1 : 0); // overlay layers button
      const projH = cellCount * 40 + (cellCount - 1) * 8;

      // Controls top is stable (governed by CSS `top`, not by grid columns)
      const controlsTop = controlsEl.getBoundingClientRect().top;
      const projBottom = controlsTop + projH;

      // Real legend top from DOM (bottom-anchored, unaffected by compact state)
      const legendTop = legendEl.getBoundingClientRect().top;

      setControlsCompact(projBottom > legendTop - 8);
    };

    // Double-rAF: first frame React finishes paint, second frame layout is settled
    let raf2: number;
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(check); });
    window.addEventListener('resize', check);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.removeEventListener('resize', check);
    };
    // Re-run whenever anything that controls legend visibility changes
  }, [isFullscreen, windEnabled, showNoDataPopup, legendParameter, selectedRegion, methaneMode, overlayVisibility]);

  useLayoutEffect(() => {
    const anchor = windAnchorRef.current;
    const column = controlsRef.current;
    if (!windEnabled || !anchor || !column) return;
    const offset = column.getBoundingClientRect().right - anchor.getBoundingClientRect().right;
    setWindHeightOffset(Math.max(0, Math.round(offset)));
  }, [windEnabled, controlsCompact, isFullscreen]);

  const handleToggleFullscreen = () => {
    if (onFullscreenChange) {
      onFullscreenChange(!externalIsFullscreen);
    } else {
      setInternalIsFullscreen(!internalIsFullscreen);
    }
  };

  const parameterBaseColor = legendBaseColor || GAS_COLORS[selectedParameter] || GAS_COLORS['CO'];

  const [scene,setScene] = useState<__esri.SceneView | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [atmosphereHost, setAtmosphereHost] = useState<HTMLDivElement | null>(null);
  const zoomScene = (step:number) => {
    if (!scene) return;
    scene.goTo({center:scene.center, scale:scene.scale * Math.pow(2,-step)}, {duration:320})
      .catch(()=>{ /* interrupted camera motion */ });
  };
  const { t, locale } = useLocale();

  // Карточка сравнения выбросов: открыта, пока включён слой теплиц
  // (данные общие по теплицам/ТЭЦ, не по конкретному полигону)
  const greenhousesActive = overlayActiveKeys.includes('teplitsa');
  const [emissionsDismissed, setEmissionsDismissed] = useState(false);
  const emissionsCardOpen = greenhousesActive && !methaneMode && !emissionsDismissed;

  useEffect(() => {
    // слой выключили — при следующем включении карточка снова откроется
    if (!greenhousesActive) setEmissionsDismissed(false);
  }, [greenhousesActive]);

  useEffect(() => {
    // закрыли крестиком, затем выбрали теплицу — показать снова
    if (selectedOverlayObjectId != null) setEmissionsDismissed(false);
  }, [selectedOverlayObjectId]);

  useEffect(() => {
    // загрузка сразу при включении слоя — карточка открывается уже с данными
    if (greenhousesActive && apiBaseUrl) {
      fetchEmissionsComparison(apiBaseUrl, locale).catch(() => { /* карточка покажет ошибку */ });
    }
  }, [greenhousesActive, apiBaseUrl, locale]);

  const regionValue = String(selectedRegion ?? '');
  const isRegionSelected =
    regionValue !== 'all' &&
    regionValue !== '' &&
    regionValue !== '0';

  // ✅ ДОБАВЛЕНО: Подготовка опций для дропдауна страны
  const countryOptions = useMemo(() => countriesData.map(country => ({
    value: country.code,
    label: country[locale as 'uz-Cyrl' | 'uz-Latn' | 'ru' | 'en'] || country.ru,
    icon: <MapPinIcon />
  })), [locale]);

  // ✅ ИЗМЕНЕНО: Подготовка опций для дропдауна региона (фильтруем по стране)
  const regionOptions = useMemo(() => [
    {
      value: 'all',
      label: t('allRegions'),
      icon: <MapPinIcon />
    },
    ...regionsData
      .filter(region => region.countryId === selectedCountry) // ✅ ФИЛЬТРАЦИЯ ПО СТРАНЕ
      .map(region => ({
        value: region.region_soato,
        label: region[locale as 'uz-Cyrl' | 'uz-Latn' | 'ru' | 'en'] || region.ru,
        icon: <MapPinIcon />
      }))
  ], [locale, selectedCountry, t]);

  return (
    <div className={`map-section 
      ${isFullscreen ? 'map-section-fullscreen' : ''} 
      ${isChartModalOpen ? 'map-section-chart-open' : ''} 
      ${isDatePickerOpen ? 'map-section-date-open' : ''}
      ${windEnabled ? 'wind-active' : ''}   // ✅ ДОБАВИТЬ
    `}>
      <div className={`map-container-wrapper${mapEntrance ? ' map-entrance' : ' map-entrance-done'}`}>
        <div className={`map-info-container ${showInterpolationNote ? 'has-ads-note' : ''} ${isFullscreen ? 'fullscreen-right-info' : ''}`}>
          {showInterpolationNote && (
            <div className="ads-interpolation-note">
              {t('satellite.interpolationNote')}
            </div>
          )}
          <div className={`map-info-box-wrapper ${!isRegionSelected ? 'no-region-selected' : ''}`}>
            <div className="map-info-box-header">
              <MapInfoBox
                info={mapInfo}
                loading={mapInfoLoading}
                statusText={mapInfoStatusText}
                selectedRegion={selectedRegion}
              />
            </div>
            <div className="map-info-box-footer">
              <button
                className="ads-interpolation-toggle"
                onClick={() => setShowInterpolationNote(!showInterpolationNote)}
                title={t('buttons.info')}
                aria-label={t('buttons.info')}
              >
                1:1
              </button>
              <div
                className="map-info-ppm-button"
                ref={ppmButtonRef}
                onMouseEnter={() => {
                  if (ppmTooltipHideTimeoutRef.current) {
                    clearTimeout(ppmTooltipHideTimeoutRef.current);
                    ppmTooltipHideTimeoutRef.current = null;
                  }
                  const el = ppmButtonRef.current;
                  if (el) {
                    const rect = el.getBoundingClientRect();

                    const isTabletLandscape =
                      window.innerWidth <= 1400 && window.innerHeight <= 1024;

                    const tooltipW = isTabletLandscape ? 200 : 220;
                    const viewportPadding = isTabletLandscape ? 14 : 12;

                    setPpmTooltipRect({
                      top: rect.bottom + 8,
                      left: Math.max(
                        viewportPadding,
                        Math.min(
                          rect.right - tooltipW,
                          window.innerWidth - tooltipW - viewportPadding
                        )
                      ),
                    });
                    setPpmTooltipVisible(true);
                  }
                }}
                onMouseLeave={() => {
                  ppmTooltipHideTimeoutRef.current = setTimeout(() => {
                    setPpmTooltipVisible(false);
                    setPpmTooltipRect(null);
                    ppmTooltipHideTimeoutRef.current = null;
                  }, 300);
                }}
              >
                <img src={infoIcon} alt="" width={16} height={16} className="map-info-ppm-icon" />
                <span className="map-info-ppm-label">PPM</span>
              </div>
            </div>
          </div>
          <div className="emissions-card-anchor">
            {/* Карточка выбросов занимает то же место — пока она открыта, подсказку не показываем */}
            {!emissionsCardOpen && (
              <div className="satellite-update-note" role="note">
                <svg className="satellite-update-note-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
                  <path d="M12 7v5l3 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{t('satellite.updateNote')}</span>
              </div>
            )}
            <EmissionsComparisonCard
              open={emissionsCardOpen}
              apiBaseUrl={apiBaseUrl}
              activeSourceKey="greenhouses"
              onClose={() => setEmissionsDismissed(true)}
            />
          </div>
        </div>

        {/* ✅ ИЗМЕНЕНО: Секция в правом верхнем углу - добавлен dropdown страны */}
        {isFullscreen && (
          <div className="fullscreen-header-right">
            <div className="fullscreen-logos">
              <img
                src={require('../assets/uzcosmos logo white.png')}
                alt={t('buttons.uzcosmosLogo')}
                className="fullscreen-logo"
              />
            </div>
            <h1 className="fullscreen-title">{t('title')}{globe && <span className="air-beta">3D BETA</span>}</h1>

            {/* ✅ НОВЫЙ: Выбор страны */}
            <div style={lockedRegion ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
              <CustomDropdown
                value={selectedCountry}
                options={countryOptions}
                onChange={onCountryChange || (() => { })}
                icon={<MapPinIcon />}
                selectedColor="#4A90E2"
                align="left"
                placeholder={t('selectCountry') || 'Select Country'}
              />
            </div>

            {/* Существующий: Выбор региона */}
            <div
              className={`fullscreen-region-dropdown${isRegionSelected ? ' is-region-selected' : ''}`}
              style={lockedRegion ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
            >
              <CustomDropdown
                value={selectedRegion}
                options={regionOptions}
                onChange={onRegionChange || (() => { })}
                icon={<MapPinIcon />}
                selectedColor={parameterBaseColor}
                align="left"
                placeholder={t('selectRegion')}
              />
            </div>
          </div>
        )}

        {isFullscreen && (
          <>
            <div ref={gasInfoRef} className="selected-gas-info fullscreen-gas-info">
              <div className="selected-gas-content">
                <div
                  className="selected-gas-icon"
                  style={{
                    color: (!methaneMode && !selectedParameter) ? 'rgba(255,255,255,0.35)' : parameterBaseColor,
                    transition: 'color 0.2s'
                  }}
                >
                  <AtomIcon />
                </div>
                <div className="selected-gas-details">
                  {methaneMode ? (
                    <>
                      <div className="selected-gas-name">
                        {t('methane.emitTitle') || 'Эмиссия метана'}
                      </div>
                      <div className="selected-gas-formula" style={{ color: parameterBaseColor }}>
                        CH₄
                      </div>
                      <div className="selected-gas-source" style={{
                        fontSize: '11px',
                        opacity: 0.7,
                        marginTop: '4px',
                        fontWeight: 400
                      }}>
                        {t('methane.emitSource') || 'EMIT'}
                      </div>
                    </>
                  ) : !selectedParameter ? (
                    <div className="selected-gas-name" style={{ opacity: 0.5 }}>
                      {t('selectGas')}
                    </div>
                  ) : (() => {
                    const selectedParameterInfo = PARAMETERS.find(p => p.value === selectedParameter);
                    const parameterFormula = selectedParameterInfo?.formula || selectedParameter;
                    const parameterLabel = t(`parameters.${selectedParameter}`) || selectedParameter;
                    const dataSourceText = satelliteType === 'type2'
                      ? t('satellite.switchToType2')
                      : t('satellite.switchToAll');
                    const sourceName = dataSourceText.split(/\s+[—\-]\s+/)[0].trim();
                    return (
                      <>
                        <div className="selected-gas-name">
                          {parameterLabel}
                        </div>
                        <div className="selected-gas-formula" style={{ color: parameterBaseColor }}>
                          {parameterFormula}
                        </div>
                        <div className="selected-gas-source" style={{
                          fontSize: '11px',
                          opacity: 0.7,
                          marginTop: '4px',
                          fontWeight: 400
                        }}>
                          {sourceName}
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
            <button
              className={`satellite-toggle-button fullscreen-satellite-toggle ${satelliteType === 'type2' ? 'active' : ''}`}
              disabled={methaneMode}
              onClick={() => {
                if (onSatelliteTypeChange) {
                  const newSatelliteType = satelliteType === 'all' ? 'type2' : 'all';
                  onSatelliteTypeChange(newSatelliteType);
                }
              }}
              title={satelliteType === 'all' ? t('satellite.switchToType2') : t('satellite.switchToAll')}
              aria-label={satelliteType === 'all' ? t('satellite.switchToType2') : t('satellite.switchToAll')}
              style={{ opacity: methaneMode ? 0.35 : 1, transition: 'opacity 0.2s' }}
            >
              <span className={`satellite-toggle-option ${satelliteType === 'all' ? 'active' : ''}`}>S5</span>
              <span className={`satellite-toggle-option ${satelliteType === 'type2' ? 'active' : ''}`}>ADS</span>
            </button>
            {!globe && (<button
              className={`layer-toggle-button fullscreen-layer-toggle ${!maxarVisible ? 'active' : ''}`}
              onClick={() => onMaxarVisibleChange?.(!maxarVisible)}
              title={maxarVisible ? 'Скрыть Maxar' : 'Показать Maxar'}
              aria-label={maxarVisible ? 'Скрыть Maxar' : 'Показать Maxar'}
            >
              <span className={`layer-toggle-option ${!maxarVisible ? 'active' : ''}`}>OFF</span>
              <span className={`layer-toggle-option ${maxarVisible ? 'active' : ''}`}>MX</span>
            </button>)}
          </>
        )}

        <div ref={mapRef} className="map-container" style={scene ? {opacity:0,pointerEvents:'none'} : undefined} />
        {globe && mapReady && <Globe methane={!!methaneMode} emitId={selectedEmitObjectId} opacity={progress ?? 72}
          onEmit={id=>{onSelectedEmitObjectIdChange?.(id);void lockEmitRaster?.(id)}} host={host} controlsHost={atmosphereHost} view={viewRef.current!} setScene={setScene}
          locale={locale} date={selectedDate} url={cloudRasterUrl} region={selectedRegion}
          country={selectedCountry} locked={lockedRegion} onSelect={onRegionChange}
          identify={identify3D} clear={clear3D} close={()=>setGlobe(false)}
          gas={methaneMode ? '' : selectedParameter} source={satelliteType} />}
        <MapControls
          sceneActive={globe}
          atmosphereControlRef={mapReady ? setAtmosphereHost : undefined}
          maxar={!globe && !isFullscreen ? maxarVisible : undefined}
          onMaxar={()=>onMaxarVisibleChange(!maxarVisible)}
          onGlobe={() => {clear3D();setGlobe(v=>!v)}}
          onZoomIn={scene ? ()=>zoomScene(1) : onZoomIn}
          onZoomOut={scene ? ()=>zoomScene(-1) : onZoomOut}
          onInfoClick={onInfoClick}
          onToggleFullscreen={handleToggleFullscreen}
          isFullscreen={isFullscreen}
        />
        {!isFullscreen && onOpenForecast && (
          <button type="button" className="map-control-btn air-forecast-entry-inline"
            disabled={!mapReady || !!lockedRegion}
            title={lockedRegion ? forecastLabels(locale).limited : forecastLabels(locale).forecast}
            aria-label={forecastLabels(locale).forecast}
            onClick={() => { closeOtherOverlays(); setIsChartModalOpen(false); setShowNoDataPopupOnClick(false); onOpenForecast(); }}>
            <ForecastIcon />
          </button>
        )}
        <MapProgress
          progress={progress}
          onProgressChange={onProgressChange}
          onPlayPause={onPlayPause}
          windEnabled={windEnabled}
        />
        <WindAnimation
          scene={scene}
          mapReady={mapReady && !globe}
          viewRef={viewRef}
          apiBaseUrl={apiBaseUrl}
          enabled={windEnabled}
          forecastSuspended={forecastActive}
          onEnabledChange={(enabled) => {
            setWindEnabled(enabled);
          }}
          currentDate={windDate}
          currentHour={windHour}
          onHourChange={onWindHourChange}
          onDateChange={onDateChange}
          darkTheme={darkTheme}
          onDarkThemeChange={setDarkTheme}
          hideTogglesInFullscreen={isFullscreen}
          windHeight={windHeight}
          onWindHeightChange={onWindHeightChange}
          isEmitLocked={methaneMode}
        />
        {!methaneMode && (isRegionSelected || !!scene) && legendParameter && (
          <MapLegend
            minValue={legendMinValue ?? undefined}
            maxValue={legendMaxValue ?? undefined}
            baseColor={legendBaseColor || '#1bead9'}
            parameter={legendParameter}
            unit={legendUnit ?? null}
            loading={legendLoading}
            uniqueValues={legendUniqueValues}
            hasNoData={legendHasNoData}
            satelliteType={satelliteType}
          />
        )}

        <TemperatureCursor
          temperature={mapInfo?.temperature}
          windSpeed={mapInfo?.windSpeed}
          region={mapInfo?.region}
          mapContainerRef={scene ? host : mapRef}
          temperatureSource={mapInfo?.temperatureSource}
          windSource={mapInfo?.windSource}
          gasValue={mapInfo?.gasValue}
          gasParameter={mapInfo?.gasParameter}
          satelliteType={satelliteType}
          methaneMode={methaneMode}
        />
        {mapLoading && !mapEntrance && (
          <CardLoadingOverlay
            className="map-loading-overlay"
            text={mapLoadingText}
            textClassName="map-loading-text"
          />
        )}
        {!isFullscreen && showNoDataPopup && (
          <button
            className="no-data-indicator"
            onClick={() => {
              setShowNoDataPopupOnClick(true);
            }}
            title={noDataText}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"
                fill="currentColor"
              />
            </svg>
          </button>
        )}

        <NoDataPopup
          show={showNoDataPopupOnClick}
          message={noDataText}
          onDismiss={() => setShowNoDataPopupOnClick(false)}
        />

        {isFullscreen && (
          <div
            ref={controlsRef}
            className={`fullscreen-controls-left${controlsCompact ? ' fullscreen-controls-left--compact' : ''}`}
          >
            {/*
              Gas dropdown + MethaneSourcesToggle — взаимно эксклюзивные (radio-button логика).
              Оба всегда кликабельны для переключения режима.
              Неактивный dimmed (opacity 0.45).
              - Клик dropdown → handleParameterChange() в widget.tsx выключает methane mode
              - Клик toggle   → onMethaneModeChange(true) включает methane mode, CH4 принудительно
            */}
            <div
              className="mode-selector-group"
              title={methaneMode ? t('methane.modeHint') : ''}
            >
              {/* Gas dropdown — заблокирован когда methane mode активен */}
              <div style={{ opacity: methaneMode ? 0.45 : 1, pointerEvents: methaneMode ? 'none' : 'auto', transition: 'opacity 0.2s' }}>
                <CustomDropdown
                  value={selectedParameter}
                  options={(satelliteType === 'type2'
                    ? PARAMETERS.filter(param => param.value !== 'CH4' && param.value !== 'AERAI')
                    : PARAMETERS
                  ).map(param => ({
                    value: param.value,
                    label: `${t(`parameters.${param.value}`)} (${param.formula})`,
                    icon: <AtomIcon />
                  }))}
                  onChange={onParameterChange || (() => { })}
                  icon={<AtomIcon />}
                  selectedColor={methaneMode ? 'rgba(255,255,255,0.3)' : parameterBaseColor}
                  align="right"
                  placeholder={t('selectGas')}
                  allowDeselect={true}
                />
              </div>

              {/* MethaneSourcesToggle — dimmed когда methane mode не активен */}
              <div style={{ opacity: methaneMode ? 1 : 0.45, transition: 'opacity 0.2s' }}>
                <MethaneSourcesToggle
                  active={methaneMode}
                  onChange={onMethaneModeChange || (() => { })}
                />
              </div>
            </div>

            {onOpenForecast && (
              <button type="button" className="map-control-btn air-forecast-entry"
                disabled={!mapReady || !!lockedRegion}
                title={lockedRegion ? forecastLabels(locale).limited : forecastLabels(locale).forecast}
                aria-label={forecastLabels(locale).forecast}
                aria-pressed={false}
                onClick={() => { closeOtherOverlays(); setIsChartModalOpen(false); setShowNoDataPopupOnClick(false); onOpenForecast(); }}>
                <ForecastIcon />
              </button>
            )}

            {/* Справочные слои — тот же dropdown, что и газ; повторный клик снимает выбор */}
            {overlayVisibility && onOverlayVisibilityChange && (
              <div
                className={`overlay-layers-control${Object.values(overlayVisibility).some(Boolean) ? ' is-active' : ''}`}
                style={{ opacity: methaneMode ? 0.45 : 1, pointerEvents: methaneMode ? 'none' : 'auto', transition: 'opacity 0.2s' }}
              >
                <OverlayLayersPanel
                  visibility={overlayVisibility}
                  onChange={onOverlayVisibilityChange}
                  loading={overlayLoading}
                  errors={overlayErrors}
                  viewRef={viewRef}
                  selectedRegion={selectedRegion}
                  onPanelOpen={onOverlayPanelOpen}
                />
              </div>
            )}

            {/* Отдельная кнопка «Qatlam jadvali» (выключена — OVERLAY_TABLE_ENABLED в constants.ts) */}
            {OVERLAY_TABLE_ENABLED && overlayVisibility && onOverlayVisibilityChange && (
              <button
                type="button"
                className={`map-control-btn overlay-table-btn${overlayTableMode && isChartModalOpen ? ' is-active' : ''}`}
                style={{ opacity: methaneMode ? 0.45 : 1, pointerEvents: methaneMode ? 'none' : 'auto', transition: 'opacity 0.2s' }}
                title={t('overlays.tableButton')}
                aria-label={t('overlays.tableButton')}
                aria-pressed={overlayTableMode && isChartModalOpen}
                onClick={() => {
                  closeOtherOverlays();
                  onOverlayPanelOpen?.();
                  setIsChartModalOpen(true);
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="2" />
                  <path d="M3 9h18M3 15h18M9 3v18" stroke="currentColor" strokeWidth="2" />
                </svg>
              </button>
            )}

            {/* Chart — всегда график; таблица метана только в MX */}
            <button
              ref={chartButtonRef}
              className={`map-control-btn ${methaneMode ? 'methane-mode-chart-btn' : ''}`}
              title={methaneMode ? t('methane.tableButton') : t('showChart')}
              onClick={() => {
                closeOtherOverlays();
                if (methaneMode) {
                  setIsChartModalOpen(true);
                  return;
                }
                if (overlayTableMode) onExitOverlayWorkspace?.();
                setIsChartModalOpen(true);
              }}
              aria-label={methaneMode ? t('methane.tableButton') : t('showChart')}
            >
              {methaneMode ? (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="2" />
                  <path d="M3 9h18M3 15h18M9 3v18" stroke="currentColor" strokeWidth="2" />
                </svg>
              ) : (
                <img
                  src={lineChartIcon}
                  alt={t('showChart')}
                  width={24}
                  height={24}
                  className="chart-icon"
                />
              )}
            </button>
            <button
              className="map-control-btn"
              title={t('buttons.info')}
              onClick={onInfoClick}
              aria-label={t('buttons.info')}
            >
              <img src={infoIcon} alt={t('buttons.info')} width={20} height={20} />
            </button>
            <div className="wind-toggle-anchor" ref={windAnchorRef}>
              <button
                className={`wind-toggle-button ${windEnabled ? 'active' : ''}`}
                onClick={() => {
                  const newValue = !windEnabled;
                  setWindEnabled(newValue);
                }}
                title={windEnabled ? t('wind.toggleOn') : t('wind.toggleOff')}
                aria-label={windEnabled ? t('wind.toggleOn') : t('wind.toggleOff')}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round" />
                </svg>
              </button>
              {windEnabled && onWindHeightChange && (
                <WindHeightSwitch
                  value={windHeight}
                  onChange={onWindHeightChange}
                  side="right"
                  style={windHeightOffset ? { left: `calc(100% + 8px + ${windHeightOffset}px)` } : undefined}
                />
              )}
            </div>
            {windEnabled && (
              <button
                className={`dark-mode-toggle-button ${darkTheme ? 'active' : ''}`}
                onClick={() => setDarkTheme(!darkTheme)}
                title={darkTheme ? t('wind.themeDark') : t('wind.themeLight')}
                aria-label={darkTheme ? t('wind.themeDark') : t('wind.themeLight')}
              >
                {darkTheme ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"
                      fill="currentColor" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle cx="12" cy="12" r="4" fill="currentColor" />
                    <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round" />
                  </svg>
                )}
              </button>
            )}
            {isFullscreen && showNoDataPopup && (
              <button
                className="no-data-indicator fullscreen-indicator"
                onClick={() => {
                  closeOtherOverlays();
                  setIsChartModalOpen(false);
                  setShowNoDataPopupOnClick(true);
                }}
                title={noDataText}
                aria-label={t('buttons.noDataIndicator')}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"
                    fill="currentColor"
                  />
                </svg>
              </button>
            )}
            <button
              type="button"
              className={`map-control-btn download-button${downloadUiPhase === 'loading' ? ' download-button--loading' : ''
                }${downloadUiPhase === 'success' ? ' download-button--success' : ''}`}
              onClick={() => {
                if (downloadUiPhase === 'loading') return;
                onCloseSiblingOverlays?.();
                setIsChartModalOpen(false);
                setIsDatePickerOpen(false);
                setDatePickerCloseKey(prev => prev + 1);
                setIsDownloadModalOpen(true);
              }}
              title={t('download.title') || 'Скачать документ'}
              aria-label={t('download.title') || 'Скачать документ'}
              aria-busy={downloadUiPhase === 'loading'}
            >
              <span className="download-button-icon-wrap">
                <span className="download-icon-arrow" aria-hidden>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className="download-icon-loading" aria-hidden>
                  <svg className="download-spinner-svg" width="22" height="22" viewBox="0 0 24 24" fill="none">
                    <circle
                      cx="12"
                      cy="12"
                      r="9"
                      stroke="rgba(255,255,255,0.12)"
                      strokeWidth="2"
                      fill="none"
                    />
                    <circle
                      cx="12"
                      cy="12"
                      r="9"
                      stroke="#c4b5fd"
                      strokeWidth="2"
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray="14 46"
                      strokeDashoffset="0"
                    />
                  </svg>
                </span>
                <span className="download-icon-success" aria-hidden>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                    <circle
                      cx="12"
                      cy="12"
                      r="10"
                      fill="rgba(34, 197, 94, 0.22)"
                      stroke="rgba(134, 239, 172, 0.95)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M7.5 12.2l2.8 2.8L16.5 8.3"
                      stroke="#ecfccb"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </span>
            </button>
            <DatePicker
              selectedDate={selectedDate}
              onDateChange={onDateChange || (() => { })}
              onPrefetchDate={onPrefetchDate}
              availableDates={availableDates}
              closeKey={datePickerCloseKey}
              onOpenChange={(open) => {
                setIsDatePickerOpen(open);
                if (open) {
                  onCloseSiblingOverlays?.();
                  setIsChartModalOpen(false);
                  setIsDownloadModalOpen(false);
                }
              }}
            />
          </div>
        )}

        {/* Модалка графика / таблицы метана / таблицы оверлея — единая структура */}
        {isFullscreen && isChartModalOpen && (
          <React.Fragment>
            <div className="map-chart-modal-backdrop-overlay" />
            <div className={`map-chart-modal-backdrop ${windEnabled ? 'wind-enabled' : 'wind-disabled'}`}>
              <div
                className={`map-chart-modal${(methaneMode || overlayTableMode) ? ' map-chart-modal--table' : ''}${(methaneMode || overlayTableMode) && tablePinned ? ' map-chart-modal--pinned' : ''}${overlayTableMode && (overlayRows?.length ?? 0) > 0 && (overlayRows?.length ?? 0) <= 8 ? ' map-chart-modal--table-compact' : ''}`}
                style={(methaneMode || overlayTableMode) ? {
                  width: tableWidth,
                  height: tableHeight,
                  maxWidth: 'none',
                  maxHeight: 'none',
                  ...(tablePinned && tablePos
                    ? { position: 'fixed' as const, left: tablePos.left, top: tablePos.top, right: 'auto', bottom: 'auto' }
                    : {}
                  ),
                } : undefined}
              >
                {/* ── Resize handle: top-left corner ── */}
                {(methaneMode || overlayTableMode) && (
                  <div
                    className="map-chart-modal-resize-handle"
                    onMouseDown={handleTableResizeMouseDown}
                    title="Изменить размер"
                  />
                )}

                {/* ── Шапка таблицы: заголовок слева, пин/закрыть справа ── */}
                {(methaneMode || overlayTableMode) && (
                  <div
                    className={`map-chart-modal-toolbar${tablePinned ? ' is-draggable' : ''}`}
                    onMouseDown={tablePinned ? handleTableHeaderDragMouseDown : undefined}
                  >
                    <div className="map-chart-modal-toolbar-title">
                      {methaneMode ? t('methane.tableButton') : t('overlays.tableButton')}
                    </div>
                    <div className="map-chart-modal-toolbar-actions">
                      <button
                        type="button"
                        className={`map-chart-modal-pin${tablePinned ? ' active' : ''}`}
                        onClick={handleToggleTablePin}
                        onMouseDown={(e) => e.stopPropagation()}
                        aria-label={tablePinned ? 'Открепить панель' : 'Закрепить панель'}
                        title={tablePinned ? 'Открепить панель' : 'Закрепить панель'}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="map-chart-modal-close"
                        onClick={() => setIsChartModalOpen(false)}
                        onMouseDown={(e) => e.stopPropagation()}
                        aria-label={t('buttons.closeChart')}
                        title={t('buttons.closeChart')}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}

                {!methaneMode && !overlayTableMode && (
                  <button
                    className="map-chart-modal-close"
                    onClick={() => setIsChartModalOpen(false)}
                    aria-label={t('buttons.closeChart')}
                    title={t('buttons.closeChart')}
                  >
                    ×
                  </button>
                )}

                {methaneMode ? (
                  <MethaneTablePanel
                    viewRef={viewRef}
                    lockEmitRaster={lockEmitRaster}
                    externalActiveId={selectedEmitObjectId}
                    onActiveChange={onSelectedEmitObjectIdChange}
                    lockedRegionSoato={lockedRegion ?? undefined}
                  />
                ) : overlayTableMode ? (
                  <OverlayTablePanel
                    rows={overlayRows}
                    activeLayerKeys={overlayActiveKeys}
                    selectedRegion={selectedRegion}
                    loading={overlayTableLoading}
                    error={overlayTableError}
                    viewRef={viewRef}
                    zoomToOverlayFeature={zoomToOverlayFeature}
                    externalActiveId={selectedOverlayObjectId}
                    onActiveChange={onSelectedOverlayObjectIdChange}
                  />
                ) : !isRegionSelected ? (
                  <div className="map-chart-modal-no-region">
                    <MapPinIcon />
                    <h3 className="map-chart-modal-no-region-title">
                      {t('chart.selectRegionTitle')}
                    </h3>
                    <p className="map-chart-modal-no-region-message">
                      {t('chart.selectRegionMessage')}
                    </p>
                  </div>
                ) : chartZoomRange && onChartZoomRangeChange ? (
                  <ChartSection
                    chartData={chartData}
                    loading={chartLoading}
                    parameter={chartParameter}
                    parameterLabel={chartParameterLabel}
                    zoomRange={chartZoomRange}
                    onZoomRangeChange={onChartZoomRangeChange}
                    baseColor={chartBaseColor}
                    selectedRegion={chartSelectedRegion}
                    uiVariant="compact"
                    onFetch={onChartFetch}
                    currentMonths={chartCurrentMonths}
                    currentYear={chartCurrentYear}
                  />
                ) : (
                  <CardLoadingOverlay
                    inline
                    className="map-chart-modal-loader"
                    text={t('chart.loading')}
                  />
                )}
              </div>
            </div>
          </React.Fragment>
        )}

      </div>
      {ppmTooltipVisible && ppmTooltipRect && createPortal(
        <div
          className="map-info-ppm-tooltip map-info-ppm-tooltip-portal"
          style={{
            position: 'fixed',
            top: ppmTooltipRect.top,
            left: ppmTooltipRect.left,
            zIndex: 1013,
          }}
          onMouseEnter={() => {
            if (ppmTooltipHideTimeoutRef.current) {
              clearTimeout(ppmTooltipHideTimeoutRef.current);
              ppmTooltipHideTimeoutRef.current = null;
            }
          }}
          onMouseLeave={() => {
            setPpmTooltipVisible(false);
            setPpmTooltipRect(null);
          }}
        >
          {t('ppmDescription')}
        </div>,
        document.body
      )}
    </div>
  );
};

export default MapSection;