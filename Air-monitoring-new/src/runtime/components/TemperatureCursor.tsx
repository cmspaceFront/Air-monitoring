/** @jsx jsx */
import { jsx } from 'jimu-core';
import { useState, useEffect, useMemo, RefObject } from 'react';
import { useLocale } from '../hooks/useLocale';
import { PARAMETERS } from '../constants';
import { getGasUnit, convertGasValue } from '../utils/gasUtils';

interface TemperatureCursorProps {
  temperature: number | null | undefined;
  windSpeed?: number | null | undefined;
  region?: string;
  mapContainerRef?: RefObject<HTMLDivElement>;
  temperatureSource?: 'ERA' | 'GFS';
  windSource?: 'old' | 'GFS';
  gasValue?: number | null | undefined;
  gasParameter?: string;
  satelliteType?: 'all' | 'type2';
  /** When true, gas value is hidden from hover overlay (methane sources mode) */
  methaneMode?: boolean;
}

const TemperatureCursor = ({
  temperature,
  windSpeed,
  region,
  mapContainerRef,
  temperatureSource,
  windSource,
  gasValue,
  gasParameter,
  satelliteType = 'all',
  methaneMode = false,
}: TemperatureCursorProps) => {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [visible, setVisible] = useState(false);
  const { t } = useLocale();

  // Конвертируем значение газа для ADS спутника
  const convertedGasValue = useMemo(() => {
    return convertGasValue(gasValue, gasParameter || '', satelliteType);
  }, [gasValue, gasParameter, satelliteType]);

  // Получаем информацию о параметре газа для отображения формулы и единицы измерения
  const gasParameterInfo = gasParameter ? PARAMETERS.find(p => p.value === gasParameter) : null;
  const gasFormula = gasParameterInfo?.formula || gasParameter || '';
  // Используем утилиту для получения единицы измерения
  const gasUnit = getGasUnit(gasParameter || '', satelliteType);

  // gasValue === null -> нет данных с растера - не показываем
  // gasValue === 0 -> NoData - показываем как NoData
  // в methane mode газ не отображаем совсем
  const showGas = !methaneMode &&
    convertedGasValue !== null && convertedGasValue !== undefined && !isNaN(convertedGasValue) && isFinite(convertedGasValue);

  const hasAnyValue =
    (temperature !== null && temperature !== undefined) ||
    (windSpeed !== null && windSpeed !== undefined && !isNaN(windSpeed) && windSpeed >= 0) ||
    showGas;

  useEffect(() => {
    // IMPORTANT: '.esri-view-surface' может появиться чуть позже первого рендера.
    // Поэтому не делаем early-return навсегда — слушатели ставим сразу, surface берём лениво.
    const getMapEl = () => mapContainerRef?.current || null;
    const getSurfaceEl = () => (getMapEl()?.querySelector('.esri-view-surface') as HTMLElement | null) || null;

    let raf = 0;
    let lastX = 0;
    let lastY = 0;

    // UI-слои, которые должны ВСЕГДА подавлять попап, даже если у них pointer-events: none.
    // (тогда elementFromPoint вернёт карту, но мы блокируем по bounding rect)
    const UI_BLOCK_SELECTORS: string[] = [
      // Core map UI
      '.zoom-controls',
      '.map-progress-wrapper',
      '.map-info-container',
      '.map-info-box',
      '.map-legend-gradient',

      // Fullscreen UI
      '.fullscreen-header-right',
      '.fullscreen-gas-info',
      '.fullscreen-satellite-toggle',
      '.fullscreen-controls-left',

      // Wind UI
      '.wind-toggle-switch',
      '.wind-theme-toggle-switch',
      '.wind-hour-wrapper',
      '.wind-control-panel',

      // Modals / overlays
      '.map-chart-modal',
      '.map-chart-modal-backdrop',
      '.map-chart-modal-backdrop-overlay',
      '.download-modal-overlay',
      '.download-modal-content',
      '.info-modal-overlay',
      '.info-modal-content',
      '.nodata-popup-backdrop',
      '.nodata-popup',

      // Header / selector portals
      '.date-picker-wrapper',
      '.date-picker-menu',
      '.date-picker-backdrop',
      '.date-picker-button',

      '.custom-dropdown-menu',
      '.custom-dropdown-button',
      '.custom-dropdown-wrapper',
      '.custom-dropdown-backdrop',
      '.custom-dropdown-tooltip',
      '.custom-dropdown-tooltip-content',

      '.language-selector',
      '.language-dropdown-toggle',
      '.language-dropdown-backdrop',
      '.language-dropdown-menu',

      '.profile-selector',
      '.profile-button',
      '.profile-dropdown-backdrop',
      '.profile-dropdown-menu',

      // Loading overlay (pointer-events: none)
      '.map-loading-overlay'
    ];

    const isPointInsideRect = (r: DOMRect, x: number, y: number) =>
      x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

    const isOverBlockedUiAt = (x: number, y: number): boolean => {
      for (const selector of UI_BLOCK_SELECTORS) {
        const nodes = document.querySelectorAll<HTMLElement>(selector);
        for (const node of nodes) {
          if (!node) continue;
          if (node.getClientRects().length === 0) continue;

          const rect = node.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (isPointInsideRect(rect, x, y)) return true;
        }
      }
      return false;
    };

    const isOverSurfaceAt = (x: number, y: number) => {
      const surfaceEl = getSurfaceEl();
      if (!surfaceEl) return false;

      // 1) если курсор над UI — попап запрещён
      if (isOverBlockedUiAt(x, y)) return false;

      // 2) показываем ТОЛЬКО если под курсором реальная поверхность рендера карты
      const el = document.elementFromPoint(x, y);
      if (!el) return false;
      return surfaceEl.contains(el);
    };

    const syncFromPoint = (x: number, y: number) => {
      if (!isOverSurfaceAt(x, y)) {
        setVisible(false);
        return;
      }
      setPosition({ x, y });
      setVisible(true);
    };

    // Ловим глобально: так мы мгновенно гасим попап, когда курсор над виджетами,
    // даже если они перекрывают карту “прозрачно” (pointer-events: none).
    const onPointerMoveCapture = (e: PointerEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        syncFromPoint(lastX, lastY);
      });
    };

    // Моментально прячем, когда пользователь начинает кликать по UI не на карте.
    const onPointerDownCapture = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t) return;

      const surfaceEl = getSurfaceEl();
      if (!surfaceEl) {
        setVisible(false);
        return;
      }
      if (!surfaceEl.contains(t)) setVisible(false);
    };

    const onWindowBlur = () => setVisible(false);
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') setVisible(false);
    };

    document.addEventListener('pointermove', onPointerMoveCapture, { capture: true, passive: true });
    document.addEventListener('pointerdown', onPointerDownCapture, { capture: true, passive: true });
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      document.removeEventListener('pointermove', onPointerMoveCapture, true);
      document.removeEventListener('pointerdown', onPointerDownCapture, true);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [mapContainerRef]);

  if (!visible || !hasAnyValue) return null;

  return (
    <div
      className="temperature-cursor"
      style={{
        position: 'fixed',
        left: `${position.x + 15}px`,
        top: `${position.y - 15}px`,
        pointerEvents: 'none',
        zIndex: 9999,
        backgroundColor: 'rgba(75, 0, 130, 0.9)',
        color: 'white',
        padding: '6px 10px',
        borderRadius: '6px',
        fontSize: '13px',
        fontWeight: 500,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
        fontFamily: 'sans-serif'
      }}
    >
      {temperature !== null && temperature !== undefined && (
        <div style={{ fontSize: '14px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
          <span>{temperature.toFixed(1)} °C</span>
          {temperatureSource && (
            <span style={{ fontSize: '11px', opacity: 0.85, fontWeight: 400, marginLeft: '2px' }}>
              {temperatureSource === 'ERA' ? 'ERA5' : 'NOAA'}
            </span>
          )}
        </div>
      )}

      {windSpeed !== null && windSpeed !== undefined && !isNaN(windSpeed) && windSpeed >= 0 && (
        <div style={{ fontSize: '14px', fontWeight: 600, marginTop: '4px', opacity: 0.9, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
          <span>
            {windSpeed.toFixed(1)} {t('wind.speedUnit')}
          </span>
          {windSource && (
            <span style={{ fontSize: '11px', opacity: 0.85, fontWeight: 400, marginLeft: '2px' }}>
              {windSource === 'old' ? 'ERA5' : 'NOAA'}
            </span>
          )}
        </div>
      )}

      {showGas && (
        <div style={{ fontSize: '14px', fontWeight: 600, marginTop: '4px', opacity: 0.9, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
          {convertedGasValue === 0 ? (
            <span style={{ color: '#ffcc00' }}>NoData</span>
          ) : (
            <span>
              {convertedGasValue}
              {gasUnit ? ` ${gasUnit}` : ''}
            </span>
          )}
          <span style={{ fontSize: '11px', opacity: 0.85, fontWeight: 400, marginLeft: '2px' }}>
            {gasFormula || gasParameter || ''}
          </span>
        </div>
      )}
    </div>
  );
};

export default TemperatureCursor;
