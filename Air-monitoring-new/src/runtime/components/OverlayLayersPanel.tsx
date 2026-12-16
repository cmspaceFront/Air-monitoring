/** @jsx jsx */
import { jsx } from 'jimu-core';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadArcGISJSAPIModules } from 'jimu-arcgis';
import { ACTIVE_OVERLAY_LAYERS, OVERLAY_ACCENTS, type OverlayLayerKey } from '../constants';
import { getTashkentZoomExtent } from '../types/overlayFeature';
import { ensureCountryEntryView } from '../utils/mapViewUtils';
import { useLocale } from '../hooks/useLocale';
import './OverlayLayersPanel.css';

export type OverlayVisibility = Record<OverlayLayerKey, boolean>;
export type OverlayLoading = Partial<Record<OverlayLayerKey, boolean>>;
export type OverlayErrors = Partial<Record<OverlayLayerKey, string>>;

interface OverlayLayersPanelProps {
  visibility: OverlayVisibility;
  onChange: (key: OverlayLayerKey, visible: boolean) => void;
  loading?: OverlayLoading;
  errors?: OverlayErrors;
  viewRef?: React.RefObject<__esri.MapView | null>;
  /** Текущий регион сверху — для корректного zoom */
  selectedRegion?: string;
  /** Панель Qatlamlar открыли — включить режим таблицы справа */
  onPanelOpen?: () => void;
}


const LayersIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Zoom out на регион из шапки; если selectedRegion = all — на всю Узбекистан.
 * На deselect — более длинный и мягкий zoom-out.
 */
const zoomToOverlayOverview = async (
  view: __esri.MapView | null | undefined,
  soato?: string,
  opts?: { smoothOut?: boolean },
) => {
  if (!view) return;
  try {
    const isCountry =
      !soato || soato === 'all' || soato === '' || soato === '0';
    if (isCountry) {
      const wrapper = view.container?.closest('.map-container-wrapper') as HTMLElement | null;
      await ensureCountryEntryView(view, 'uz', wrapper, {
        animate: true,
        duration: opts?.smoothOut ? 900 : 700,
      });
      return;
    }

    const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];
    const box = getTashkentZoomExtent(soato);
    // при deselect сильнее расширяем target — меньше резкого «прыжка» к краям
    const pad = opts?.smoothOut ? 0.06 : 0.015;
    const w = box.xmax - box.xmin;
    const h = box.ymax - box.ymin;
    const target = new Extent({
      xmin: box.xmin - w * pad,
      ymin: box.ymin - h * pad,
      xmax: box.xmax + w * pad,
      ymax: box.ymax + h * pad,
      spatialReference: { wkid: 4326 },
    });
    // ease-out-expo: длинный мягкий тормоз на выходе
    const easeOutExpo = (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));
    await view.goTo(target, {
      duration: opts?.smoothOut ? 1900 : 1000,
      easing: opts?.smoothOut ? easeOutExpo : 'cubic-in-out',
      animate: true,
    } as any);
  } catch { /* ignore */ }
};

const OverlayLayersPanel = ({
  visibility,
  onChange,
  loading = {},
  errors = {},
  viewRef,
  selectedRegion,
  onPanelOpen,
}: OverlayLayersPanelProps) => {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const activeCount = useMemo(
    () => ACTIVE_OVERLAY_LAYERS.filter((l) => visibility[l.key]).length,
    [visibility],
  );
  const anyOn = activeCount > 0;

  const updatePopoverPos = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const gap = 10;
    const width = 260;
    const maxH = Math.min(window.innerHeight * 0.78, 560);
    let left = r.right + gap;
    let top = r.top; // верх меню = верх кнопки
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, r.left - width - gap);
    }
    if (top + maxH > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - maxH - 8);
    }
    setPopoverPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePopoverPos();
  }, [open, updatePopoverPos]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePopoverPos();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePopoverPos]);

  const handleToggleOne = (key: OverlayLayerKey) => {
    const next = !visibility[key];
    onChange(key, next);
    // deselect → более плавный zoom-out
    zoomToOverlayOverview(viewRef?.current, selectedRegion, { smoothOut: !next });
  };

  const popover = open
    ? createPortal(
      <div
        ref={popoverRef}
        className="overlay-layers-popover overlay-layers-popover--fixed"
        role="dialog"
        aria-label={t('overlays.title')}
        style={{ top: popoverPos.top, left: popoverPos.left }}
      >
        <div className="overlay-layers-head">
          <div className="overlay-layers-head-row">
            <span className="overlay-layers-popover-title">{t('overlays.title')}</span>
            <button
              type="button"
              className="overlay-layers-close"
              onClick={() => setOpen(false)}
              aria-label={t('overlays.close')}
              title={t('overlays.close')}
            >
              ×
            </button>
          </div>
        </div>

        <ul className="overlay-layers-list">
          {ACTIVE_OVERLAY_LAYERS.map((layer) => {
            const checked = Boolean(visibility[layer.key]);
            const isLoading = Boolean(loading[layer.key]);
            const error = errors[layer.key];
            const accent = OVERLAY_ACCENTS[layer.key] || layer.accent;
            return (
              <li key={layer.key}>
                <button
                  type="button"
                  className={`overlay-layers-row${checked ? ' is-on' : ''}${isLoading ? ' is-loading' : ''}`}
                  disabled={isLoading}
                  onClick={() => handleToggleOne(layer.key)}
                  aria-pressed={checked}
                >
                  <span className="overlay-layers-dot" style={{ background: accent }} aria-hidden="true" />
                  <span className="overlay-layers-row-label">
                    {t(layer.labelKey)}
                    {isLoading ? '…' : ''}
                  </span>
                  <span
                    className={`overlay-layers-switch${checked ? ' is-on' : ''}`}
                    aria-hidden="true"
                  >
                    <span className="overlay-layers-switch-knob" />
                  </span>
                </button>
                {error && (
                  <div className="overlay-layers-error" title={error}>{t('overlays.error')}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>,
      document.body,
    )
    : null;

  return (
    <div className={`overlay-layers-panel${anyOn ? ' is-active' : ''}`} ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className={`wind-toggle-button overlay-layers-toggle${open || anyOn ? ' active' : ''}`}
        onClick={() => {
          setOpen(true);
          onPanelOpen?.();
        }}
        title={t('overlays.open')}
        aria-label={t('overlays.open')}
        aria-expanded={open}
        aria-haspopup="true"
      >
        <LayersIcon />
        {anyOn && <span className="overlay-layers-badge">{activeCount}</span>}
      </button>
      {popover}
    </div>
  );
};

export default OverlayLayersPanel;
