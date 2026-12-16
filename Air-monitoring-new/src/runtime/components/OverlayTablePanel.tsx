/** @jsx jsx */
import { jsx } from 'jimu-core';
import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import type { OverlayLayerKey } from '../constants';
import { OVERLAY_ACCENTS } from '../constants';
import type { OverlayFeatureRecord } from '../types/overlayFeature';
import {
  overlayRowMatchesSelectedRegion,
  overlayAreaToKm2,
  formatOverlayArea,
  formatOverlayAreaSumKm2,
} from '../types/overlayFeature';
import { useLocale } from '../hooks/useLocale';
import { CardLoader } from './CardLoadingOverlay';
import './MethaneTablePanel.css';
import './OverlayTablePanel.css';

interface OverlayTablePanelProps {
  rows: OverlayFeatureRecord[];
  /** Слои, включённые на карте — вкладки таблицы */
  activeLayerKeys?: OverlayLayerKey[];
  /** Регион из верхнего дропдауна (soato) — фильтр строк */
  selectedRegion?: string;
  loading?: boolean;
  error?: string | null;
  viewRef?: React.RefObject<__esri.MapView | null>;
  zoomToOverlayFeature?: (
    objectId: number | null,
    opts?: {
      duration?: number;
      intermediate?: boolean;
      prefetchOnly?: boolean;
      layerKey?: OverlayLayerKey;
    },
  ) => Promise<void>;
  externalActiveId?: number | null;
  onActiveChange?: (objectId: number | null) => void;
}

type SortDir = 'asc' | 'desc';
type SortKey =
  | 'date' | 'year' | 'viloyat' | 'oblast' | 'rayon' | 'tur'
  | 'nomi' | 'vazifasi' | 'area' | 'latitude' | 'longitude';

interface ColDef {
  key: SortKey;
  labelKey: string;
  render: (r: OverlayFeatureRecord) => React.ReactNode;
  sortValue: (r: OverlayFeatureRecord) => string | number;
  optional?: true;
}

const LAYER_ACCENT = OVERLAY_ACCENTS;

const fmtCoord = (v: number | null | undefined) =>
  v == null ? '—' : v.toFixed(5);

const SortIcon = ({ dir }: { dir: SortDir | null }) => (
  <span className="mth-sort-icon" aria-hidden="true">
    {dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ' ⇅'}
  </span>
);

const OverlayTablePanel = ({
  rows,
  activeLayerKeys = [],
  selectedRegion = 'all',
  loading = false,
  error = null,
  zoomToOverlayFeature,
  externalActiveId,
  onActiveChange,
}: OverlayTablePanelProps) => {
  const { t } = useLocale();
  const [tableLayerKey, setTableLayerKey] = useState<OverlayLayerKey | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [zooming, setZooming] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);

  // вкладка = один из включённых слоёв
  useEffect(() => {
    if (!activeLayerKeys.length) {
      setTableLayerKey(null);
      return;
    }
    setTableLayerKey((prev) =>
      prev && activeLayerKeys.includes(prev) ? prev : activeLayerKeys[0]
    );
  }, [activeLayerKeys]);

  // сначала фильтр по региону сверху, потом по вкладке слоя
  const regionRows = useMemo(
    () => rows.filter((r) => overlayRowMatchesSelectedRegion(r, selectedRegion)),
    [rows, selectedRegion],
  );

  const layerRows = useMemo(() => {
    if (!tableLayerKey) return [];
    return regionRows.filter((r) => r.layerKey === tableLayerKey);
  }, [regionRows, tableLayerKey]);

  /** Выбранный чип — первым; остальные в исходном порядке activeLayerKeys */
  const orderedTabKeys = useMemo(() => {
    if (!activeLayerKeys.length) return [];
    if (!tableLayerKey || !activeLayerKeys.includes(tableLayerKey)) {
      return activeLayerKeys;
    }
    return [
      tableLayerKey,
      ...activeLayerKeys.filter((k) => k !== tableLayerKey),
    ];
  }, [activeLayerKeys, tableLayerKey]);

  // смена региона сверху — снять подсветку, если строка уже не в фильтре
  useEffect(() => {
    if (activeId == null || !tableLayerKey) return;
    const row = rows.find((r) => r.objectId === activeId && r.layerKey === tableLayerKey);
    if (!row || !overlayRowMatchesSelectedRegion(row, selectedRegion)) {
      setActiveId(null);
    }
  }, [selectedRegion, activeId, rows, tableLayerKey]);

  const cols = useMemo((): ColDef[] => [
    {
      key: 'date',
      labelKey: 'overlays.colDate',
      render: (r) => r.date ?? '—',
      sortValue: (r) => r.date ?? '',
      optional: true,
    },
    {
      key: 'year',
      labelKey: 'overlays.colYear',
      render: (r) => r.year ?? '—',
      sortValue: (r) => Number(r.year) || String(r.year ?? ''),
      optional: true,
    },
    {
      key: 'nomi',
      labelKey: 'overlays.colNomi',
      render: (r) => r.nomi ?? '—',
      sortValue: (r) => r.nomi ?? '',
      optional: true,
    },
    {
      key: 'vazifasi',
      labelKey: 'overlays.colVazifasi',
      render: (r) => r.vazifasi ?? '—',
      sortValue: (r) => r.vazifasi ?? '',
      optional: true,
    },
    {
      key: 'viloyat',
      labelKey: 'overlays.colViloyat',
      render: (r) => r.viloyat ?? '—',
      sortValue: (r) => r.viloyat ?? '',
      optional: true,
    },
    {
      key: 'oblast',
      labelKey: 'overlays.colOblast',
      render: (r) => r.oblast ?? '—',
      sortValue: (r) => r.oblast ?? '',
      optional: true,
    },
    {
      key: 'rayon',
      labelKey: 'overlays.colRayon',
      render: (r) => r.rayon ?? '—',
      sortValue: (r) => r.rayon ?? '',
      optional: true,
    },
    {
      key: 'tur',
      labelKey: 'overlays.colTur',
      render: (r) => r.tur ?? '—',
      sortValue: (r) => r.tur ?? '',
      optional: true,
    },
    {
      key: 'area',
      labelKey: 'overlays.colArea',
      render: (r) => formatOverlayArea(r.area),
      sortValue: (r) => overlayAreaToKm2(r.area),
      optional: true,
    },
    {
      key: 'latitude',
      labelKey: 'overlays.colLat',
      render: (r) => fmtCoord(r.latitude),
      sortValue: (r) => r.latitude ?? -Infinity,
      optional: true,
    },
    {
      key: 'longitude',
      labelKey: 'overlays.colLon',
      render: (r) => fmtCoord(r.longitude),
      sortValue: (r) => r.longitude ?? -Infinity,
      optional: true,
    },
  ], []);

  // При смене вкладки IES → сортировка по nomi, если есть данные
  useEffect(() => {
    if (tableLayerKey === 'ies') {
      setSortKey('nomi');
      setSortDir('asc');
    }
  }, [tableLayerKey]);

  // карта → таблица: подсветка + переключение вкладки на слой объекта
  const prevExternalRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (prevExternalRef.current === externalActiveId) return;
    prevExternalRef.current = externalActiveId;

    if (externalActiveId == null) {
      setActiveId(null);
      return;
    }

    const hit = rows.find((r) => r.objectId === externalActiveId);
    if (hit && activeLayerKeys.includes(hit.layerKey)) {
      setTableLayerKey(hit.layerKey);
    }
    setActiveId(externalActiveId);
    requestAnimationFrame(() => {
      const row = tbodyRef.current?.querySelector(
        `tr[data-oid="${externalActiveId}"]`
      ) as HTMLElement | null;
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, [externalActiveId, rows, activeLayerKeys]);

  const handleSort = useCallback((key: SortKey) => {
    setSortKey((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
        return key;
      }
      setSortDir('asc');
      return key;
    });
  }, []);

  const visibleCols = useMemo(() => {
    if (layerRows.length === 0) return cols.filter((c) => !c.optional);
    return cols.filter((c) => {
      if (!c.optional) return true;
      return layerRows.some((r) => {
        const v = r[c.key];
        return v != null && String(v).trim() !== '';
      });
    });
  }, [layerRows, cols]);

  const sortedRows = useMemo(() => {
    const col = cols.find((c) => c.key === sortKey);
    if (!col) return layerRows;
    return [...layerRows].sort((a, b) => {
      const av = col.sortValue(a);
      const bv = col.sortValue(b);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [layerRows, cols, sortKey, sortDir]);

  const tabCounts = useMemo(() => {
    const counts: Partial<Record<OverlayLayerKey, number>> = {};
    for (const r of regionRows) {
      counts[r.layerKey] = (counts[r.layerKey] || 0) + 1;
    }
    return counts;
  }, [regionRows]);

  const tabAreaSums = useMemo(() => {
    const sums: Partial<Record<OverlayLayerKey, number>> = {};
    for (const r of regionRows) {
      sums[r.layerKey] = (sums[r.layerKey] || 0) + overlayAreaToKm2(r.area);
    }
    return sums;
  }, [regionRows]);

  // Не рендерим 2000+ DOM-строк сразу — карта уже показывает все объекты
  const TABLE_ROW_LIMIT = 2000;
  const displayRows = useMemo(
    () => (sortedRows.length > TABLE_ROW_LIMIT ? sortedRows.slice(0, TABLE_ROW_LIMIT) : sortedRows),
    [sortedRows],
  );

  const handleTabChange = useCallback((key: OverlayLayerKey) => {
    setTableLayerKey(key);
    setActiveId(null);
    onActiveChange?.(null);
    requestAnimationFrame(() => {
      const tabs = tabsRef.current;
      if (tabs) tabs.scrollTo({ left: 0, behavior: 'smooth' });
    });
  }, [onActiveChange]);

  const handleRowClick = useCallback(async (row: OverlayFeatureRecord) => {
    if (zooming) return;
    setZooming(true);

    try {
      // Повторный клик по той же строке → плавный zoom-out
      if (activeId === row.objectId) {
        setActiveId(null);
        onActiveChange?.(null);
        await zoomToOverlayFeature?.(null, { layerKey: row.layerKey });
        return;
      }

      const switching = activeId != null;
      setActiveId(row.objectId);
      onActiveChange?.(row.objectId);

      // layerKey обязателен: OBJECTID пересекаются между Teplitsa / Gisht / …
      const zoomOpts = { layerKey: row.layerKey as OverlayLayerKey };
      if (switching) {
        await zoomToOverlayFeature?.(row.objectId, { ...zoomOpts, prefetchOnly: true });
        await zoomToOverlayFeature?.(row.objectId, zoomOpts);
      } else {
        await zoomToOverlayFeature?.(row.objectId, zoomOpts);
      }
    } catch { /* ignore */ }
    finally {
      setZooming(false);
    }
  }, [zooming, activeId, onActiveChange, zoomToOverlayFeature]);

  const tabsRef = useRef<HTMLDivElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tableScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tabsScrolling, setTabsScrolling] = useState(false);
  const [tableScrolling, setTableScrolling] = useState(false);

  const flashScrollBar = useCallback((
    kind: 'tabs' | 'table',
  ) => {
    if (kind === 'tabs') {
      setTabsScrolling(true);
      if (tabsScrollTimerRef.current) clearTimeout(tabsScrollTimerRef.current);
      tabsScrollTimerRef.current = setTimeout(() => setTabsScrolling(false), 700);
    } else {
      setTableScrolling(true);
      if (tableScrollTimerRef.current) clearTimeout(tableScrollTimerRef.current);
      tableScrollTimerRef.current = setTimeout(() => setTableScrolling(false), 700);
    }
  }, []);

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const onScroll = () => {
      flashScrollBar('tabs');
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (tabsScrollTimerRef.current) clearTimeout(tabsScrollTimerRef.current);
    };
  }, [activeLayerKeys, flashScrollBar, loading, error]);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const onScroll = () => flashScrollBar('table');
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (tableScrollTimerRef.current) clearTimeout(tableScrollTimerRef.current);
    };
  }, [displayRows, visibleCols, flashScrollBar, loading, error]);

  if (loading) {
    return (
      <div className="methane-table-state methane-table-state--loading">
        <CardLoader size="sm" />
        {t('overlays.tableLoading')}
      </div>
    );
  }
  if (error) return <div className="methane-table-state methane-table-error">⚠ {error}</div>;
  if (!activeLayerKeys.length) {
    return (
      <div className="methane-table-content overlay-table-panel">
        <div className="methane-table-state overlay-table-pick-layer">
          <div className="overlay-table-pick-layer-title">{t('overlays.selectCategory')}</div>
          <div className="overlay-table-pick-layer-hint">{t('overlays.selectCategoryHint')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="methane-table-content overlay-table-panel">
      {activeLayerKeys.length > 0 && (
        <div className="overlay-table-tabs-wrap">
          <div
            ref={tabsRef}
            className={`overlay-table-tabs${tabsScrolling ? ' is-scrolling' : ''}`}
            role="tablist"
            aria-label={t('overlays.title')}
          >
            {orderedTabKeys.map((key) => {
              const selected = key === tableLayerKey;
              const accent = LAYER_ACCENT[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={t(`overlays.${key}`)}
                  className={`overlay-table-tab${selected ? ' is-active' : ''}`}
                  style={selected ? { ['--overlay-tab-accent' as string]: accent } : undefined}
                  onClick={() => handleTabChange(key)}
                >
                  <span
                    className="overlay-table-tab-dot"
                    style={{ background: accent }}
                    aria-hidden="true"
                  />
                  <span className="overlay-table-tab-label">{t(`overlays.${key}`)}</span>
                </button>
              );
            })}
          </div>
          {tableLayerKey && (
            <div
              className="overlay-table-tabs-summary"
              style={{ ['--overlay-tab-accent' as string]: LAYER_ACCENT[tableLayerKey] }}
            >
              <span className="overlay-table-tabs-summary-count">
                {t('overlays.countShort').replace(
                  '{n}',
                  String(tabCounts[tableLayerKey] || layerRows.length || 0),
                )}
              </span>
              <span className="overlay-table-tabs-summary-sep" aria-hidden="true">·</span>
              <span className="overlay-table-tabs-summary-area">
                {formatOverlayAreaSumKm2(tabAreaSums[tableLayerKey] || 0)}
              </span>
            </div>
          )}
        </div>
      )}

      {layerRows.length === 0 ? (
        <div className="methane-table-state">{t('overlays.tableNoData')}</div>
      ) : (
        <div className="overlay-table-scroll-wrap">
          <div
            className={`methane-table-scroll${tableScrolling ? ' is-scrolling' : ''}`}
            ref={tableScrollRef}
          >
            <table className="methane-table">
              <thead>
                <tr>
                  {visibleCols.map((c) => (
                    <th
                      key={c.key}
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
                {displayRows.map((row) => (
                  <tr
                    key={`${row.layerKey}-${row.objectId}`}
                    data-oid={row.objectId}
                    className={`methane-table-row${activeId === row.objectId ? ' active' : ''}${zooming && activeId === row.objectId ? ' zooming' : ''}`}
                    onClick={() => handleRowClick(row)}
                  >
                    {visibleCols.map((c) => (
                      <td key={c.key}>{c.render(row)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {sortedRows.length > displayRows.length && (
              <div className="methane-table-state" style={{ padding: '8px 12px', fontSize: 12, opacity: 0.7 }}>
                {displayRows.length} / {sortedRows.length}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default OverlayTablePanel;
