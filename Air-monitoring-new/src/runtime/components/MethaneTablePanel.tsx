/** @jsx jsx */
import { jsx } from 'jimu-core';
import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { loadArcGISJSAPIModules } from 'jimu-arcgis';
import {
  fetchMethaneRasters,
  clearMethaneCache,
  type MethaneRasterRecord,
} from '../services/methaneMosaicService';
import { useLocale, type Locale } from '../hooks/useLocale';
import regionsData from '../regions.json';
import { ensureCountryEntryView } from '../utils/mapViewUtils';
import { CardLoader } from './CardLoadingOverlay';
import './MethaneTablePanel.css';

interface MethaneTablePanelProps {
  viewRef?: React.RefObject<__esri.MapView | null>;
  lockEmitRaster?: (objectId: number | null) => Promise<void>;
  /** objectId выбранного растра — управляется снаружи (клик на карту) */
  externalActiveId?: number | null;
  /** Уведомляет родителя о смене активной строки (клик по таблице) */
  onActiveChange?: (objectId: number | null) => void;
  /** SOATO региона для фильтрации строк EMIT (когда пользователь заблокирован к одному региону) */
  lockedRegionSoato?: string;
}

type SortDir = 'asc' | 'desc';
type SortKey = keyof MethaneRasterRecord;

interface ColDef {
  key: SortKey;
  labelKey: string;
  titleKey?: string;
  render: (r: MethaneRasterRecord) => React.ReactNode;
  sortValue: (r: MethaneRasterRecord) => string | number;
  /** Скрывать колонку если все значения null/undefined */
  optional?: true;
}

const fmt = (v: number | null | undefined, decimals = 2) =>
  v == null ? '—' : v.toFixed(decimals);

const fmtKm2 = (v: number | null | undefined) =>
  v == null ? '—' : v.toFixed(4) + ' km²';

/** Возвращает значение вилоята в зависимости от языка интерфейса */
const getViloyatValue = (r: MethaneRasterRecord, locale: Locale): string => {
  switch (locale) {
    case 'uz-Cyrl': return r.uz_cyrl ?? r.viloyat ?? '—';
    case 'ru':      return r.ru      ?? r.viloyat ?? '—';
    case 'en':      return r.en      ?? r.viloyat ?? '—';
    default:        return r.viloyat ?? '—'; // uz-Latn
  }
};

const SortIcon = ({ dir }: { dir: SortDir | null }) => (
  <span className="mth-sort-icon" aria-hidden="true">
    {dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ' ⇅'}
  </span>
);


const MethaneTablePanel = ({
  viewRef,
  lockEmitRaster,
  externalActiveId,
  onActiveChange,
  lockedRegionSoato,
}: MethaneTablePanelProps) => {
  const { t, locale } = useLocale();

  const [rows, setRows]         = useState<MethaneRasterRecord[]>([]);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [zooming, setZooming]   = useState(false);
  const [sortKey, setSortKey]   = useState<SortKey>('date');
  const [sortDir, setSortDir]   = useState<SortDir>('desc');
  const abortRef = useRef<AbortController | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);

  // Колонки зависят от locale (viloyat показывает разное поле)
  const cols = useMemo((): ColDef[] => [
    {
      key: 'viloyat',
      labelKey: 'methane.colViloyat',
      render: r => getViloyatValue(r, locale),
      sortValue: r => getViloyatValue(r, locale),
      optional: true,
    },
    {
      key: 'tuman',
      labelKey: 'methane.colTuman',
      render: r => r.tuman ?? '—',
      sortValue: r => r.tuman ?? '',
      optional: true,
    },
    {
      key: 'year',
      labelKey: 'methane.colYear',
      render: r => r.year || '—',
      sortValue: r => r.year,
    },
    {
      key: 'date',
      labelKey: 'methane.colTime',
      render: r => r.date,
      sortValue: r => r.date,
    },
    {
      key: 'time',
      labelKey: 'methane.colHour',
      render: r => r.time,
      sortValue: r => r.time,
    },
    {
      key: 'area',
      labelKey: 'methane.colAreaM2',
      titleKey: 'methane.colAreaM2Title',
      render: r => fmtKm2(r.area),
      sortValue: r => r.area ?? -Infinity,
      optional: true,
    },
    {
      key: 'max_enh',
      labelKey: 'methane.colEnhTif',
      titleKey: 'methane.colEnhTifTitle',
      render: r => fmt(r.max_enh),
      sortValue: r => r.max_enh ?? -Infinity,
      optional: true,
    },
    {
      key: 'mean_ch',
      labelKey: 'methane.colMeanCh',
      titleKey: 'methane.colMeanChTitle',
      render: r => fmt(r.mean_ch),
      sortValue: r => r.mean_ch ?? -Infinity,
      optional: true,
    },
  ], [locale]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    fetchMethaneRasters(ctrl.signal)
      .then(data => {
        if (!ctrl.signal.aborted) setRows(data);
      })
      .catch(err => {
        if (!ctrl.signal.aborted) {
          clearMethaneCache();
          setError(err?.message ?? t('methane.noData'));
        }
      })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, []);

  // ── Синхронизация: карта → таблица ──────────────────────────────────────
  const prevExternalRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (prevExternalRef.current === externalActiveId) return;
    prevExternalRef.current = externalActiveId;

    if (externalActiveId == null) {
      setActiveId(null);
      lockEmitRaster?.(null).catch(() => {}); // снимаем lock-raster при сбросе
      return;
    }
    setActiveId(externalActiveId);
    lockEmitRaster?.(externalActiveId).catch(() => {});
    requestAnimationFrame(() => {
      const row = tbodyRef.current?.querySelector(
        `tr[data-oid="${externalActiveId}"]`
      ) as HTMLElement | null;
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, [externalActiveId, lockEmitRaster]);

  const handleSort = useCallback((key: SortKey) => {
    setSortKey(prev => {
      if (prev === key) { setSortDir(d => d === 'asc' ? 'desc' : 'asc'); return key; }
      setSortDir('asc');
      return key;
    });
  }, []);

  // Показываем optional колонки только если хотя бы одна строка имеет значение
  const visibleCols = useMemo(() => {
    if (rows.length === 0) return cols.filter(c => !c.optional);
    return cols.filter(c => {
      if (!c.optional) return true;
      return rows.some(r => r[c.key] != null);
    });
  }, [rows, cols]);

  const sortedRows = useMemo(() => {
    const col = cols.find(c => c.key === sortKey);
    if (!col) return rows;
    return [...rows].sort((a, b) => {
      const av = col.sortValue(a);
      const bv = col.sortValue(b);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, cols, sortKey, sortDir]);

  // Filter rows to locked region when access control is active
  const lockedRegionNames = useMemo((): Set<string> | null => {
    if (!lockedRegionSoato) return null;
    const found = (regionsData as any[]).find((r: any) => r.region_soato === lockedRegionSoato);
    if (!found) return null;
    return new Set(
      [found.ru, found.en, found['uz-Latn'], found['uz-Cyrl']].filter(Boolean) as string[]
    );
  }, [lockedRegionSoato]);

  const displayRows = useMemo(() => {
    if (!lockedRegionNames) return sortedRows;
    return sortedRows.filter(r =>
      (r.ru && lockedRegionNames.has(r.ru)) ||
      (r.en && lockedRegionNames.has(r.en)) ||
      (r.viloyat && lockedRegionNames.has(r.viloyat)) ||
      (r.uz_cyrl && lockedRegionNames.has(r.uz_cyrl))
    );
  }, [sortedRows, lockedRegionNames]);

  const handleRowClick = useCallback(async (row: MethaneRasterRecord) => {
    if (zooming) return;
    const view = viewRef?.current;
    if (!view) return;

    const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];

    setZooming(true);

    // Повторный клик → zoom out на всю карту Узбекистана
    if (activeId === row.objectId) {
      setActiveId(null);
      onActiveChange?.(null);
      try {
        const wrapper = view.container?.closest('.map-container-wrapper') as HTMLElement | null;
        await ensureCountryEntryView(view, 'uz', wrapper, { animate: true, duration: 700 });
      } catch { /* ignore */ }
      finally { setZooming(false); }
      return;
    }

    // Клик на новую строку → zoom in
    setActiveId(row.objectId);
    onActiveChange?.(row.objectId);

    try {
      await lockEmitRaster?.(row.objectId);

      const w = row.xmax - row.xmin;
      const h = row.ymax - row.ymin;
      const pad = Math.max(Math.max(w, h) * 0.2, 0.0005);

      const extent = new Extent({
        xmin: row.xmin - pad,
        ymin: row.ymin - pad,
        xmax: row.xmax + pad,
        ymax: row.ymax + pad,
        spatialReference: { wkid: 4326 },
      });

      await view.goTo(extent, { duration: 1000, easing: 'ease-in-out' } as any);
    } catch { /* ignore */ }
    finally { setZooming(false); }
  }, [viewRef, lockEmitRaster, zooming, activeId]);

  if (loading) {
    return (
      <div className="methane-table-state methane-table-state--loading">
        <CardLoader size="sm" color="rgba(255, 165, 80, 0.85)" />
        {t('methane.loading')}
      </div>
    );
  }
  if (error) return <div className="methane-table-state methane-table-error">⚠ {error}</div>;
  if (rows.length === 0) return <div className="methane-table-state">{t('methane.noData')}</div>;

  const countLabel = t('methane.countBadge').replace('{n}', String(rows.length));

  return (
    <div className="methane-table-content">
      <div className="methane-table-subheader">
        <span className="methane-table-count-badge">{countLabel}</span>
        <span className="methane-table-hint-text">{t('methane.hint')}</span>
      </div>

      <div className="methane-table-scroll">
        <table className="methane-table">
          <thead>
            <tr>
              {visibleCols.map(c => (
                <th
                  key={c.key}
                  title={c.titleKey ? t(c.titleKey) : undefined}
                  className={`methane-table-th-sortable${sortKey === c.key ? ` sort-${sortDir}` : ''}`}
                  onClick={() => handleSort(c.key)}
                >
                  {t(c.labelKey)}
                  <SortIcon dir={sortKey === c.key ? sortDir : null} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {displayRows.map(row => (
              <tr
                key={row.objectId}
                data-oid={row.objectId}
                className={`methane-table-row${activeId === row.objectId ? ' active' : ''}${zooming && activeId === row.objectId ? ' zooming' : ''}`}
                onClick={() => handleRowClick(row)}
              >
                {visibleCols.map(c => (
                  <td key={c.key}>{c.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default MethaneTablePanel;
