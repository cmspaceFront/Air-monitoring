import { fetchImageServer } from '../utils/imageServerSessionAuth';
import { useEffect, useRef, useState, useCallback } from 'react';
import { loadArcGISJSAPIModules } from 'jimu-arcgis';
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM, ACTIVE_OVERLAY_LAYERS, OVERLAY_LAYER_BY_KEY, OVERLAY_TABLE_ENABLED, type OverlayLayerKey } from '../constants';
import { MapInfo } from '../types';
import regionsData from '../regions.json';
import { loadAdminBoundaries, peekAdminBoundaries, type AdminBoundaries } from '../utils/adminBoundaries';
import { identifyTemperatureDebounced, preloadRasterIdCache } from '../utils/imageServerTemperatureLoader';
import { identifyWindSpeed, getWindRasterPair, WindHeight } from '../utils/imageServerWindLoader';
import { getRasterInfo as getGasRasterInfo, peekRasterInfo, didRasterLookupFail, identifyGasDebounced, cancelPendingGasRequest } from '../utils/imageServerGasLoader';
import { generateBlueYellowRedGradient } from '../utils/colorUtils';
import {
  getFixedStretchRange,
  GAS_COLOR_PALETTE,
} from '../utils/gasColorScale';
import {
  measureMapUiPadding,
  measureRegionFitPadding,
  getMapPaddingContainer,
  ensureCountryEntryView,
  scheduleEnsureCountryView,
  playCountryEntranceZoom,
  flyToCountryOverviewFast,
  cancelPendingCountryView,
  cancelPendingRegionView,
} from '../utils/mapViewUtils';
import { queryMethanePolygonFeatures, fetchMethaneRasters } from '../services/methaneMosaicService';
import {
  resolveOverlayAccessToken,
  overlaysNeedGisProxy,
  fetchOverlayPortalItem,
  queryOverlayFeatures,
  queryOverlayAttributesOnly,
  suppressEsriSignInDialog,
  installGisRequestInterceptor,
  toGisProxyUrl,
  type OverlayGisAuth,
} from '../utils/overlayPortalAuth';
import {
  buildOverlayFeatureRecord,
  getOverlayObjectId,
  isTashkentOverlayFeature,
  TASHKENT_OVERLAY_EXTENT,
  getTashkentZoomExtent,
  hasValidOverlayExtent,
  overlayExtentWkid,
  type OverlayFeatureRecord,
} from '../types/overlayFeature';
import localesData from '../locales.json';
import { getCurrentLocale } from './useLocale';
import { EMIT_CH4_IMAGE_SERVER_URL, MAXAR_IMAGE_SERVER_URL, TEMPERATURE_IMAGE_SERVER_URL, WIND_IMAGE_SERVER_URL } from '../serviceUrls';

let overlayModulesPromise: Promise<any> | null = null;
function loadOverlayModules() {
  if (!overlayModulesPromise) {
    overlayModulesPromise = loadArcGISJSAPIModules([
      'esri/layers/GraphicsLayer',
      'esri/Graphic',
      'esri/geometry/Polygon',
      'esri/geometry/Polyline',
      'esri/geometry/Point',
      'esri/symbols/SimpleFillSymbol',
      'esri/symbols/SimpleLineSymbol',
      'esri/symbols/SimpleMarkerSymbol',
      'esri/geometry/support/webMercatorUtils',
    ]);
  }
  return overlayModulesPromise;
}

type OverlayBuildResult = {
  layer: any;
  /** Точки-центроиды (дальний зум) — только если полигонов мало */
  markersLayer?: any;
  records: OverlayFeatureRecord[];
  graphicByOid: Map<number, any>;
};

/** Точки на виде региона/города; полигоны — только при приближении */
const OVERLAY_DOT_MAX_FEATURES = 500;
/**
 * Ширина экрана (долгота, °).
 * Вилоят ~1.8°, город ~0.4° → только точки.
 * Квартал ~0.08° и ближе → полигоны.
 */
const OVERLAY_DOTS_ONLY_SPAN_DEG = 0.38;
const OVERLAY_POLY_ONLY_SPAN_DEG = 0.09;

const centroidFromGeometry = (geometry: any): { x: number; y: number } | null => {
  if (!geometry) return null;
  if (geometry.x != null && geometry.y != null) return { x: geometry.x, y: geometry.y };
  if (geometry.centroid?.x != null) return { x: geometry.centroid.x, y: geometry.centroid.y };
  const rings = geometry.rings;
  if (!Array.isArray(rings) || !rings.length) return null;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const ring of rings) {
    for (const pt of ring) {
      if (!pt || pt.length < 2) continue;
      sumX += pt[0];
      sumY += pt[1];
      count++;
    }
  }
  if (!count) return null;
  return { x: sumX / count, y: sumY / count };
};

/** Минимальный span для goTo (~800 м) — иначе Point только панорамирует без zoom. */
const OVERLAY_GO_MIN_SPAN_DEG = 0.008;
/** Для полигонов (теплицы ~20 м) — кадр ~150–200 м, объект крупно на экране */
const OVERLAY_GO_MIN_POLY_SPAN_DEG = 0.0015;

const isGeographicCoords = (x: number, y: number): boolean =>
  Math.abs(x) <= 180 && Math.abs(y) <= 90;

/**
 * Любую геометрию (Point/Polygon/Extent) → Extent с запасом.
 * Point без этого не приближает карту.
 */
const geometryToGoExtent = (
  geometry: any,
  ExtentCtor: any,
  minSpanDeg = OVERLAY_GO_MIN_SPAN_DEG,
): any | null => {
  if (!geometry || !ExtentCtor) return null;
  try {
    const sr = geometry.spatialReference || { wkid: 4326 };
    const wkid = Number(sr.wkid || 4326);
    const isPoint =
      geometry.type === 'point'
      || String(geometry.declaredClass || '').includes('Point')
      || (
        geometry.x != null && geometry.y != null
        && !geometry.rings && !geometry.paths
        && geometry.xmin == null
      );

    if (isPoint) {
      const x = Number(geometry.x);
      const y = Number(geometry.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (isGeographicCoords(x, y) || wkid === 4326) {
        const halfW = minSpanDeg / 2;
        const halfH = (minSpanDeg * 0.75) / 2;
        return new ExtentCtor({
          xmin: x - halfW,
          ymin: y - halfH,
          xmax: x + halfW,
          ymax: y + halfH,
          spatialReference: { wkid: 4326 },
        });
      }
      const halfM = (minSpanDeg * 111320) / 2;
      return new ExtentCtor({
        xmin: x - halfM,
        ymin: y - halfM,
        xmax: x + halfM,
        ymax: y + halfM,
        spatialReference: sr,
      });
    }

    let xmin: number;
    let ymin: number;
    let xmax: number;
    let ymax: number;
    const ext = geometry.extent;
    if (ext && Number.isFinite(ext.xmin) && Number.isFinite(ext.xmax)) {
      xmin = ext.xmin; ymin = ext.ymin; xmax = ext.xmax; ymax = ext.ymax;
    } else if (geometry.xmin != null && geometry.xmax != null) {
      xmin = Number(geometry.xmin); ymin = Number(geometry.ymin);
      xmax = Number(geometry.xmax); ymax = Number(geometry.ymax);
    } else {
      const c = centroidFromGeometry(geometry);
      if (!c) return null;
      return geometryToGoExtent(
        { x: c.x, y: c.y, spatialReference: sr, type: 'point' },
        ExtentCtor,
        minSpanDeg,
      );
    }
    if (![xmin, ymin, xmax, ymax].every(Number.isFinite)) return null;

    const w = Math.abs(xmax - xmin);
    const h = Math.abs(ymax - ymin);
    const geo = isGeographicCoords(xmin, ymin) && isGeographicCoords(xmax, ymax);
    if (geo || wkid === 4326) {
      const pad = Math.max(Math.max(w, h) * 0.45, OVERLAY_GO_MIN_POLY_SPAN_DEG * 0.55);
      return new ExtentCtor({
        xmin: xmin - pad,
        ymin: ymin - pad,
        xmax: xmax + pad,
        ymax: ymax + pad,
        spatialReference: { wkid: 4326 },
      });
    }
    const padM = Math.max(Math.max(w, h) * 0.45, OVERLAY_GO_MIN_POLY_SPAN_DEG * 111320 * 0.55);
    return new ExtentCtor({
      xmin: xmin - padM,
      ymin: ymin - padM,
      xmax: xmax + padM,
      ymax: ymax + padM,
      spatialReference: sr.wkid ? sr : { wkid: 3857 },
    });
  } catch {
    return null;
  }
};

const goToOverlayGeometry = async (
  view: __esri.MapView,
  geometry: any,
  opts: { duration?: number; padding?: { top: number; right: number; bottom: number; left: number } },
) => {
  const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];
  const target = geometryToGoExtent(geometry, Extent) || geometry;
  try { (view as any).animation?.stop?.(); } catch { /* ignore */ }
  await view.goTo(
    { target, padding: opts.padding || { top: 48, right: 48, bottom: 100, left: 56 } },
    {
      duration: opts.duration ?? overlayGoDurationMs(view, target),
      easing: 'in-out-cubic',
    } as any,
  );
};

/** Обзор страны (WGS84) — для расчёта длительности отдаления на «Все регионы» */
const UZ_OVERVIEW_EXTENT_4326 = {
  xmin: 55.9, ymin: 37.1, xmax: 73.2, ymax: 45.6, spatialReference: { wkid: 4326 },
};

/**
 * Отдаление после снятия выбора объекта (повторный клик / сброс в таблице):
 * на регион из шапки или на всю страну — той же скоростью и плавностью, что и приближение.
 */
const goToOverlayOverview = async (
  view: __esri.MapView,
  region: string | null | undefined,
  durationOverride?: number,
) => {
  try { (view as any).animation?.stop?.(); } catch { /* ignore */ }
  const isCountry = !region || region === 'all' || region === '0' || region === '';
  if (isCountry) {
    const wrapper = view.container?.closest('.map-container-wrapper') as HTMLElement | null;
    await ensureCountryEntryView(view, 'uz', wrapper, {
      animate: true,
      duration: durationOverride ?? overlayGoDurationMs(view, UZ_OVERVIEW_EXTENT_4326),
      easing: 'in-out-cubic',
    });
    return;
  }
  const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];
  const target = new Extent({ ...getTashkentZoomExtent(region), spatialReference: { wkid: 4326 } });
  await view.goTo(target, {
    duration: durationOverride ?? overlayGoDurationMs(view, target),
    easing: 'in-out-cubic',
  } as any);
};

/** Длительность полёта по числу уровней зума: короткий шаг — быстро, с области на объект — дольше */
const overlayGoDurationMs = (view: __esri.MapView, target: any): number => {
  try {
    const from = getViewLonSpanDeg(view);
    const to = getViewLonSpanDeg({ extent: target?.extent || target });
    const levels = Math.abs(Math.log2(Math.max(from, 1e-6) / Math.max(to, 1e-6)));
    return Math.round(Math.min(1800, Math.max(700, 550 + levels * 120)));
  } catch {
    return 1100;
  }
};

/** Ширина текущего view в градусах долготы (WGS84). */
const getViewLonSpanDeg = (view: any): number => {
  try {
    const ext = view?.extent;
    if (!ext) return 2;
    const sr = ext.spatialReference;
    if (sr?.wkid === 4326 || sr?.isGeographic) {
      return Math.abs(ext.xmax - ext.xmin) || 2;
    }
    // Web Mercator (метры) → градусы на средней широте
    const midY = (ext.ymin + ext.ymax) / 2;
    const latRad = Math.atan(Math.sinh(midY / 6378137));
    const cosLat = Math.max(0.25, Math.cos(latRad));
    return Math.abs(ext.xmax - ext.xmin) / (111320 * cosLat);
  } catch {
    return 2;
  }
};

/**
 * 0 = только точки (регион / город),
 * 1 = только полигоны (близкий зум).
 */
const overlayDotFadeTFromSpan = (spanDeg: number): number => {
  if (spanDeg >= OVERLAY_DOTS_ONLY_SPAN_DEG) return 0;
  if (spanDeg <= OVERLAY_POLY_ONLY_SPAN_DEG) return 1;
  return 1 - (spanDeg - OVERLAY_POLY_ONLY_SPAN_DEG)
    / (OVERLAY_DOTS_ONLY_SPAN_DEG - OVERLAY_POLY_ONLY_SPAN_DEG);
};

const syncOverlayDotsPolygonsFade = (
  view: __esri.MapView | null | undefined,
  layers: Partial<Record<OverlayLayerKey, any>>,
  markers: Partial<Record<OverlayLayerKey, any>>,
  visibility: Partial<Record<OverlayLayerKey, boolean>> | null | undefined,
) => {
  if (!view) return;
  const span = getViewLonSpanDeg(view);
  const t = overlayDotFadeTFromSpan(span);

  (Object.keys(layers) as OverlayLayerKey[]).forEach((key) => {
    const poly = layers[key] as any;
    const dots = markers[key] as any;
    if (!poly || !dots) return;
    if (poly.__overlayDetailMode !== 'dots-polygons') return;
    if (!visibility?.[key]) {
      poly.visible = false;
      dots.visible = false;
      return;
    }
    // Регион/город: только точки. Полигоны «включаются» при приближении.
    const showPoly = t > 0.04;
    const showDots = t < 0.96;
    poly.visible = showPoly;
    dots.visible = showDots;
    poly.opacity = showPoly ? Math.max(0, Math.min(1, t)) : 0;
    dots.opacity = showDots ? Math.max(0, Math.min(1, 1 - t)) : 0;
  });
};

type Extent4326 = { xmin: number; ymin: number; xmax: number; ymax: number };

const intersectExtent4326 = (a: Extent4326, b: Extent4326): Extent4326 | null => {
  const xmin = Math.max(a.xmin, b.xmin);
  const ymin = Math.max(a.ymin, b.ymin);
  const xmax = Math.min(a.xmax, b.xmax);
  const ymax = Math.min(a.ymax, b.ymax);
  if (xmax <= xmin || ymax <= ymin) return null;
  return { xmin, ymin, xmax, ymax };
};

const padExtent4326 = (e: Extent4326, ratio = 0.08): Extent4326 => {
  const w = e.xmax - e.xmin;
  const h = e.ymax - e.ymin;
  return {
    xmin: e.xmin - w * ratio,
    ymin: e.ymin - h * ratio,
    xmax: e.xmax + w * ratio,
    ymax: e.ymax + h * ratio,
  };
};

/** Чем шире экран — тем сильнее упрощение (быстрее, без треугольников на близком зуме). */
const viewportQueryParams = (extent: Extent4326, maxRecordsCap: number) => {
  const width = extent.xmax - extent.xmin;
  if (width > 0.6) return { maxAllowableOffset: 0.00025, maxRecords: Math.min(800, maxRecordsCap) };
  if (width > 0.25) return { maxAllowableOffset: 0.00008, maxRecords: Math.min(1500, maxRecordsCap) };
  if (width > 0.1) return { maxAllowableOffset: 0.00003, maxRecords: Math.min(2000, maxRecordsCap) };
  return { maxAllowableOffset: 0.00001, maxRecords: maxRecordsCap };
};

const createOverlaySymbols = (mods: any[], key: OverlayLayerKey) => {
  const [, , , , , SimpleFillSymbol, SimpleLineSymbol, SimpleMarkerSymbol] = mods;
  const def = OVERLAY_LAYER_BY_KEY[key];
  const colors = def || { fill: [200, 200, 200, 0.35], line: [180, 180, 180, 0.9], marker: [200, 200, 200, 0.9] };
  return {
    fillSymbol: new SimpleFillSymbol({
      color: colors.fill,
      outline: new SimpleLineSymbol({ color: colors.line, width: 1.5 }),
    }),
    lineSymbol: new SimpleLineSymbol({ color: colors.line, width: 2.5 }),
    markerSymbol: new SimpleMarkerSymbol({
      color: colors.marker,
      size: 11,
      outline: { color: [255, 255, 255, 0.95], width: 1.5 },
    }),
  };
};

const featuresToOverlayGraphics = (
  mods: any[],
  features: any[],
  key: OverlayLayerKey,
  symbols: { fillSymbol: any; lineSymbol: any; markerSymbol: any },
) => {
  const [, Graphic, Polygon, Polyline, Point] = mods;
  const graphics: any[] = [];
  const records: OverlayFeatureRecord[] = [];
  const graphicByOid = new Map<number, any>();
  let idx = 0;
  for (const f of features) {
    const g = f.geometry;
    if (!g) continue;
    const attrs = f.attributes || {};
    if (!isTashkentOverlayFeature(attrs, g)) continue;

    const objectId = getOverlayObjectId(attrs, idx);
    const outAttrs = { ...attrs, OBJECTID: objectId };
    const sr = g.spatialReference || { wkid: 4326 };
    let geometry;
    let symbol;
    if (g.rings) {
      geometry = new Polygon({ rings: g.rings, spatialReference: sr });
      symbol = symbols.fillSymbol;
    } else if (g.paths) {
      geometry = new Polyline({ paths: g.paths, spatialReference: sr });
      symbol = symbols.lineSymbol;
    } else if (g.x != null && g.y != null) {
      geometry = new Point({ x: g.x, y: g.y, spatialReference: sr });
      symbol = symbols.markerSymbol;
    } else continue;

    const rec = buildOverlayFeatureRecord(outAttrs, g, key, idx);
    if (rec) records.push(rec);
    const graphic = new Graphic({ geometry, attributes: outAttrs, symbol });
    graphics.push(graphic);
    graphicByOid.set(objectId, graphic);
    idx += 1;
  }
  return { graphics, records, graphicByOid };
};

const addGraphicsChunked = async (layer: any, graphics: any[]) => {
  const CHUNK = 400;
  for (let i = 0; i < graphics.length; i += CHUNK) {
    layer.addMany(graphics.slice(i, i + CHUNK));
    if (i + CHUNK < graphics.length) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
};

const createOverlayLayerFromService = async (
  item: { title: string; type?: string; url?: string; serviceUrl?: string },
  token: string,
  key: OverlayLayerKey,
): Promise<OverlayBuildResult> => {
  const mods = await loadOverlayModules();
  const [GraphicsLayer] = mods;

  const serviceUrl = item.serviceUrl || item.url || '';
  const layerUrl = /\/(Feature|Map)Server\/\d+$/i.test(serviceUrl)
    ? serviceUrl
    : `${serviceUrl.replace(/\/$/, '')}/0`;

  const def = OVERLAY_LAYER_BY_KEY[key];
  const layerTitle = def?.titleFallback || item.title || key;
  const maxRecords = def?.maxRecords ?? 2000;

  let features = await queryOverlayFeatures(layerUrl, token, {
    maxRecords,
    pageSize: 500,
    outSR: 4326,
    extent: TASHKENT_OVERLAY_EXTENT,
  });
  if (!features.length) {
    features = await queryOverlayFeatures(layerUrl, token, {
      maxRecords,
      pageSize: 500,
      outSR: 4326,
      extent: null,
    });
  }

  const symbols = createOverlaySymbols(mods, key);
  const { graphics, records, graphicByOid } = featuresToOverlayGraphics(mods, features, key, symbols);
  if (!graphics.length) throw new Error('Нет объектов для Ташкента / Ташкентской области');

  const layer = new GraphicsLayer({ title: layerTitle, listMode: 'hide', opacity: 0 });
  (layer as any).__overlayKey = key;
  (layer as any).__overlayLoadMode = def?.loadMode || 'full';
  (layer as any).__overlayServiceUrl = layerUrl;
  (layer as any).__overlaySymbols = symbols;
  await addGraphicsChunked(layer, graphics);

  // Полигоны → точки на регионе/городе; полигоны рисуем при приближении
  let markersLayer: any = null;
  const polyGraphics = graphics.filter((g: any) => g?.geometry?.rings || g?.geometry?.type === 'polygon');
  if (polyGraphics.length > 0 && polyGraphics.length <= OVERLAY_DOT_MAX_FEATURES) {
    const [, Graphic, , , Point] = mods;
    markersLayer = new GraphicsLayer({
      title: `${layerTitle} · dots`,
      listMode: 'hide',
      opacity: 1,
      visible: true,
    });
    (markersLayer as any).__overlayKey = key;
    (markersLayer as any).__overlayLoadMode = 'markers';
    (markersLayer as any).__overlayParentKey = key;

    // Чуть крупнее точки — читаются на виде вилоята/города
    const SimpleMarkerSymbol = mods[7];
    const regionDotSymbol = new SimpleMarkerSymbol({
      color: OVERLAY_LAYER_BY_KEY[key]?.marker || [255, 80, 80, 1],
      size: 14,
      outline: { color: [255, 255, 255, 0.95], width: 2 },
    });

    const markerGraphics: any[] = [];
    for (const g of polyGraphics) {
      const c = centroidFromGeometry(g.geometry);
      if (!c) continue;
      markerGraphics.push(new Graphic({
        geometry: new Point({
          x: c.x,
          y: c.y,
          spatialReference: g.geometry.spatialReference || { wkid: 4326 },
        }),
        symbol: regionDotSymbol,
        attributes: g.attributes,
      }));
    }
    if (markerGraphics.length) {
      await addGraphicsChunked(markersLayer, markerGraphics);
      (layer as any).__overlayDetailMode = 'dots-polygons';
      (markersLayer as any).__overlayDetailMode = 'dots-polygons';
      // по умолчанию ждём sync по extent — на регионе полигоны скрыты
      layer.visible = false;
      layer.opacity = 0;
    } else {
      markersLayer = null;
      layer.opacity = 1;
      layer.visible = true;
    }
  } else {
    layer.opacity = 1;
    layer.visible = true;
  }

  return { layer, markersLayer: markersLayer || undefined, records, graphicByOid };
};

/** Пустой слой для viewport-режима — данные подгрузятся по текущему экрану. */
const createViewportOverlayShell = async (
  item: { title: string; type?: string; url?: string; serviceUrl?: string },
  key: OverlayLayerKey,
): Promise<{ layer: any; layerUrl: string }> => {
  const mods = await loadOverlayModules();
  const [GraphicsLayer] = mods;
  const def = OVERLAY_LAYER_BY_KEY[key];
  const serviceUrl = item.serviceUrl || item.url || '';
  const layerUrl = /\/(Feature|Map)Server\/\d+$/i.test(serviceUrl)
    ? serviceUrl
    : `${serviceUrl.replace(/\/$/, '')}/0`;
  const layer = new GraphicsLayer({
    title: def?.titleFallback || item.title || key,
    listMode: 'hide',
    opacity: 1,
  });
  (layer as any).__overlayKey = key;
  (layer as any).__overlayLoadMode = 'viewport';
  (layer as any).__overlayServiceUrl = layerUrl;
  (layer as any).__overlaySymbols = createOverlaySymbols(mods, key);
  return { layer, layerUrl };
};

/**
 * FeatureLayer — как в Map Viewer: все объекты, сервер сам режет по экрану.
 * Не await load() — иначе зависает; add на карту сразу.
 */
const createFeatureOverlayLayer = async (
  item: { title: string; type?: string; url?: string; serviceUrl?: string },
  token: string,
  key: OverlayLayerKey,
): Promise<{ layer: any; recordsPromise: Promise<OverlayFeatureRecord[]>; layerUrl: string }> => {
  const def = OVERLAY_LAYER_BY_KEY[key];
  const serviceUrl = item.serviceUrl || item.url || '';
  const layerUrl = /\/(Feature|Map)Server\/\d+$/i.test(serviceUrl)
    ? serviceUrl
    : `${serviceUrl.replace(/\/$/, '')}/0`;
  const proxyUrl = toGisProxyUrl(layerUrl);

  const [FeatureLayer, SimpleRenderer, SimpleFillSymbol, SimpleLineSymbol, SimpleMarkerSymbol] =
    await loadArcGISJSAPIModules([
      'esri/layers/FeatureLayer',
      'esri/renderers/SimpleRenderer',
      'esri/symbols/SimpleFillSymbol',
      'esri/symbols/SimpleLineSymbol',
      'esri/symbols/SimpleMarkerSymbol',
    ]) as any[];

  const fill = new SimpleFillSymbol({
    color: def.fill,
    outline: new SimpleLineSymbol({ color: def.line, width: 1.25 }),
  });
  const marker = new SimpleMarkerSymbol({
    color: def.marker,
    size: 8,
    outline: { color: [255, 255, 255, 0.95], width: 1.25 },
  });

  const layer = new FeatureLayer({
    url: proxyUrl,
    title: def.titleFallback || item.title || key,
    listMode: 'hide',
    opacity: 1,
    outFields: ['*'],
    popupEnabled: false,
    labelsVisible: false,
    labelingInfo: [],
    customParameters: token ? { token } : undefined,
    minScale: 0,
    maxScale: 0,
    renderer: new SimpleRenderer({
      symbol: fill,
    }),
  });
  (layer as any).__overlayKey = key;
  (layer as any).__overlayLoadMode = 'featureLayer';
  (layer as any).__overlayServiceUrl = layerUrl;

  // Сразу грузим метаданные — к моменту клика слой уже «прогрет»
  const loadPromise = layer.load().then(() => {
    try {
      const gt = String(layer.geometryType || '');
      if (gt.includes('point')) {
        layer.renderer = new SimpleRenderer({ symbol: marker });
      }
      layer.minScale = 0;
      layer.maxScale = 0;
    } catch { /* ignore */ }
  }).catch(() => { /* ignore */ });
  (layer as any).__overlayLoadPromise = loadPromise;

  const recordsPromise = queryOverlayAttributesOnly(layerUrl, token, {
    maxRecords: def.maxRecords ?? 25000,
    pageSize: 2000,
    extent: TASHKENT_OVERLAY_EXTENT,
  })
    .then((feats) =>
      feats
        .map((f, idx) => buildOverlayFeatureRecord(f.attributes || {}, null, key, idx))
        .filter(Boolean) as OverlayFeatureRecord[],
    )
    .catch(() => [] as OverlayFeatureRecord[]);

  return { layer, recordsPromise, layerUrl };
};

/**
 * MapImageLayer — как Map Viewer портала: сервер рисует одну картинку на экран,
 * поэтому ~25k полигонов появляются за ~1 с (FeatureLayer тянул бы их запросами по 2000).
 * Клик / зум / подсветка — запросы к FeatureLayer того же подслоя (на карту не добавляется).
 */
const createMapImageOverlayLayer = async (
  item: { title: string; url?: string; serviceUrl?: string },
  token: string,
  key: OverlayLayerKey,
): Promise<{ layer: any; layerUrl: string }> => {
  const def = OVERLAY_LAYER_BY_KEY[key];
  const layerUrl = item.serviceUrl || item.url || '';
  const match = /^(.*\/MapServer)\/(\d+)$/i.exec(layerUrl);
  if (!match) throw new Error(`mapImage: нужен URL вида …/MapServer/<id>, получен ${layerUrl}`);
  const serviceUrl = match[1];
  const sublayerId = Number(match[2]);

  const [MapImageLayer, FeatureLayer, SimpleRenderer, SimpleFillSymbol, SimpleLineSymbol] =
    await loadArcGISJSAPIModules([
      'esri/layers/MapImageLayer',
      'esri/layers/FeatureLayer',
      'esri/renderers/SimpleRenderer',
      'esri/symbols/SimpleFillSymbol',
      'esri/symbols/SimpleLineSymbol',
    ]) as any[];

  const customParameters = token ? { token } : undefined;
  const layer = new MapImageLayer({
    url: serviceUrl,
    title: def?.titleFallback || item.title || key,
    listMode: 'hide',
    imageFormat: 'png32',
    customParameters,
    // только этот подслой (остальные слои air_database не рисуем)
    sublayers: [{ id: sublayerId, visible: true, popupEnabled: false }],
  });
  (layer as any).__overlayKey = key;
  (layer as any).__overlayLoadMode = 'mapImage';
  (layer as any).__overlayServiceUrl = layerUrl;

  const queryLayer = new FeatureLayer({ url: layerUrl, customParameters, outFields: ['*'] });
  (layer as any).__overlayQueryLayer = queryLayer;

  (layer as any).__overlayLoadPromise = layer.load().then(() => {
    // Свой стиль — только если сервис умеет dynamic layers; иначе его сплошная заливка → полупрозрачно
    if (layer.capabilities?.exportMap?.supportsDynamicLayers) {
      const sub = layer.findSublayerById?.(sublayerId);
      if (sub && def) {
        sub.renderer = new SimpleRenderer({
          symbol: new SimpleFillSymbol({
            color: def.fill,
            outline: new SimpleLineSymbol({ color: def.line, width: 1.25 }),
          }),
        });
      }
    } else {
      layer.opacity = 0.6;
    }
  }).catch(() => { /* ignore */ });
  void queryLayer.load().catch(() => { /* ignore */ });

  return { layer, layerUrl };
};

/** Подождать первую отрисовку слоя (не грузить таблицу параллельно с картинкой) */
const waitForLayerFirstDraw = async (view: __esri.MapView | null, layer: any, timeoutMs = 5000) => {
  if (!view || !layer) return;
  const timeout = new Promise<void>((r) => setTimeout(r, timeoutMs));
  const drawn = (async () => {
    try {
      const layerView: any = await view.whenLayerView(layer);
      const [reactiveUtils] = await loadArcGISJSAPIModules(['esri/core/reactiveUtils']) as [any];
      // дать слою начать запрос картинки, иначе updating ещё false
      await new Promise((r) => setTimeout(r, 150));
      await reactiveUtils.whenOnce(() => !layerView.updating);
    } catch { /* ignore */ }
  })();
  await Promise.race([drawn, timeout]);
};

const getViewExtent4326 = async (view: any): Promise<Extent4326 | null> => {
  if (!view?.extent) return null;
  try {
    const mods = await loadOverlayModules();
    const webMercatorUtils = mods[8];
    const ext = view.extent;
    if (ext.spatialReference?.wkid === 4326 || ext.spatialReference?.isGeographic) {
      return { xmin: ext.xmin, ymin: ext.ymin, xmax: ext.xmax, ymax: ext.ymax };
    }
    const geo = webMercatorUtils.webMercatorToGeographic(ext);
    return { xmin: geo.xmin, ymin: geo.ymin, xmax: geo.xmax, ymax: geo.ymax };
  } catch {
    return null;
  }
};

/** Переводит ключ locales.json на текущий язык (для использования вне React) */
const tMap = (key: string): string => {
  const locale = getCurrentLocale();
  try {
    const keys = key.split('.');
    let val: any = localesData;
    for (const k of keys) { val = val[k]; if (val === undefined) return key; }
    if (typeof val === 'object' && val !== null) return val[locale] || val['ru'] || key;
    return String(val);
  } catch { return key; }
};

// Расширяем Window для поддержки Palettes
declare global {
  interface Window {
    Palettes?: {
      map: (norm: number, paletteName?: string) => number[];
    };
  }
}

const MAX_MAP_ZOOM = 20;
// At zoom z Web Mercator spans 256 * 2^z CSS pixels. Leave room east
// of Central Asia and north of the map center, even on wide screens.
function viewportFloor(el?: HTMLElement | null) {
  const span = Math.max(el?.clientWidth || 0, el?.clientHeight || 0, 1);
  return Math.min(MAX_MAP_ZOOM, Math.max(2, Math.ceil(Math.log2(span / 128))));
}

interface UseMapProps {
  allowed: boolean;
  imageServerUrl?: string;
  selectedRegion: string;
  selectedCountry?: string;
  locale?: string;
  onMapClick?: (info: MapInfo) => void;
  onRegionSelect?: (region: string) => void;
  baseColor?: string;
  opacity?: number;
  minValue?: number | null;
  maxValue?: number | null;
  paletteName?: string;
  selectedDate?: string;
  selectedParameter?: string;
  temperatureDate?: string;
  temperatureHour?: number;
  windEnabled?: boolean;
  /** Высота ветра для identify: '10m' или '100m' */
  windHeight?: WindHeight;
  windDate?: string;
  windHour?: number;
  satelliteType?: 'all' | 'type2';
  maxarVisible?: boolean;
  maxarOpacity?: number;
  /** Режим "Потенциальные источники метана": показывает EMIT CH₄ imagery layer */
  methaneMode?: boolean;
  /** Вызывается при клике на EMIT raster — передаёт OBJECTID выбранного растра (null = клик мимо) */
  onEmitRasterSelected?: (objectId: number | null) => void;
  /** SOATO региона, к которому заблокирован пользователь. Карта не даёт выйти за пределы этого региона. */
  lockedRegion?: string | null;
  /** Независимые справочные оверлеи (Portal items). Не влияют на газ/метан/Maxar. */
  overlayVisibility?: Record<OverlayLayerKey, boolean>;
  onOverlayLoadingChange?: (key: OverlayLayerKey, loading: boolean) => void;
  onOverlayErrorChange?: (key: OverlayLayerKey, error: string | null) => void;
  /** Строки таблицы оверлея (как EMIT rasters) */
  onOverlayFeaturesChange?: (rows: OverlayFeatureRecord[]) => void;
  /** Клик по объекту оверлея на карте → синхронизация таблицы */
  onOverlayFeatureSelected?: (objectId: number | null) => void;
  /** Учётка gis.uzspace.uz — item'ы живут там, а не на sgm-сессии EXB */
  overlayGisAuth?: OverlayGisAuth | null;
  /** Полноэкранный режим — для расчёта padding карты под overlay UI */
  isFullscreen?: boolean;
  /** Фоновый прогрев ImageryLayer в пуле (быстрое переключение AERAI/O3 и др.) */
  warmGasUrls?: Array<{ url: string; parameter: string }>;
}

// ============ КОНСТАНТЫ ДЛЯ DEBOUNCE ============
const DEBOUNCE_DELAY = 100; // Запрос после 100мс остановки курсора
const MIN_DISTANCE_DEG = 0.005; // ~500м

// ============ EMIT (CH4) LAYER КОНСТАНТЫ ============
const EMIT_IMAGE_URL =
  EMIT_CH4_IMAGE_SERVER_URL;

/**
 * Инициализирует слой EMIT CH4 и зумит к экстенту всего Узбекистана.
 * Возвращает созданный ImageryLayer или null при ошибке.
 */
// ── Shared EMIT popup helpers (used in ImageryLayer template, polygon click, marker click) ──

/**
 * Значения атрибутов приходят с сервиса и вставляются в innerHTML —
 * экранируем, иначе HTML/скрипт в данных выполнится у пользователя (XSS).
 */
const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildPopupRow = (localeKey: string, value: string) =>
  `<tr>
    <td data-locale-key="${localeKey}"
        style="color:#a78bca;padding:4px 12px 4px 0;font-size:11px;white-space:nowrap;">
      ${escapeHtml(tMap(localeKey))}
    </td>
    <td style="color:#f0e6ff;font-weight:500;padding:4px 0;font-size:12px;">${escapeHtml(value)}</td>
  </tr>`;

function buildEmitPopupContent(a: any, view: __esri.MapView): HTMLElement {
  const locale = getCurrentLocale();
  const viloyat =
    locale === 'uz-Cyrl' ? (a.uz_cyrl ?? a.viloyat ?? '—') :
      locale === 'ru' ? (a.ru ?? a.viloyat ?? '—') :
        locale === 'en' ? (a.en ?? a.viloyat ?? '—') :
          (a.viloyat ?? '—');
  const tuman = a.tuman ?? '—';
  const year = a.year != null ? String(Math.round(Number(a.year))) : '—';
  // Поддерживаем два формата:
  // 1. Сырые attrs сервиса:  time="2026-01-30" (дата),  hour="07:35" (время-строка)
  // 2. MethaneRasterRecord:  date="2026-01-30" (дата),  time="07:35" (время-строка), hour=7 (число)
  const timeFieldVal = a.time != null ? String(a.time).trim() : null;
  const isTimeStr = timeFieldVal != null && /^\d{1,2}:\d{2}/.test(timeFieldVal);
  const sana = a.date ?? (!isTimeStr ? timeFieldVal : null) ?? '—';
  const rawHour = a.hour != null ? String(a.hour).trim() : null;
  const suratvaqti = isTimeStr
    ? timeFieldVal!.slice(0, 5) + ' UTC'
    : (rawHour != null ? rawHour.slice(0, 5) + ' UTC' : '—');
  const mean = a.mean_ch != null ? `${Number(a.mean_ch).toFixed(2)} PPM×M` : '—';

  const el = document.createElement('div');
  el.style.cssText = 'padding:14px 18px;min-width:240px;font-family:sans-serif;border-radius:8px;overflow:hidden;';
  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;
                margin-bottom:10px;border-bottom:1px solid rgba(138,43,226,0.3);
                padding-bottom:8px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="display:inline-block;width:10px;height:10px;border-radius:50%;
                     background:#ff3333;box-shadow:0 0 6px #ff3333;flex-shrink:0;"></span>
        <span data-popup-title style="color:#c084fc;font-weight:700;font-size:13px;letter-spacing:0.5px;">
          CH₄ &nbsp;·&nbsp; ${escapeHtml(viloyat !== '—' ? viloyat : tMap('methane.popupTitle'))}
        </span>
      </div>
      <button id="emit-popup-close"
        style="background:transparent;border:none;cursor:pointer;color:#a78bca;
               font-size:16px;line-height:1;padding:2px 4px;border-radius:4px;
               transition:background 0.2s;"
        onmouseover="this.style.background='rgba(138,43,226,0.3)'"
        onmouseout="this.style.background='transparent'"
      >✕</button>
    </div>
    <div data-locale-title style="display:none;">${escapeHtml(viloyat !== '—' ? viloyat : '')}</div>
    <table style="width:100%;border-collapse:collapse;">
      ${buildPopupRow('methane.colViloyat', viloyat)}
      ${buildPopupRow('methane.colTuman', tuman)}
      ${buildPopupRow('methane.colYear', year)}
      ${buildPopupRow('methane.colTime', sana)}
      ${buildPopupRow('methane.colHour', suratvaqti)}
      ${buildPopupRow('methane.colMeanCh', mean)}
    </table>
  `;

  setTimeout(() => {
    const btn = el.querySelector('#emit-popup-close');
    if (btn && view) btn.addEventListener('click', () => (view as any).closePopup?.());
  }, 0);

  const updatePopupLabels = () => {
    el.querySelectorAll<HTMLElement>('[data-locale-key]').forEach(td => {
      const key = td.getAttribute('data-locale-key');
      if (key) td.textContent = tMap(key);
    });
    const storedViloyat = (el.querySelector('[data-locale-title]') as HTMLElement)?.textContent ?? '';
    const titleEl = el.querySelector<HTMLElement>('[data-popup-title]');
    if (titleEl) titleEl.textContent = `CH₄ · ${storedViloyat || tMap('methane.popupTitle')}`;
  };
  window.addEventListener('storage', updatePopupLabels);
  (el as any)._cleanup = () => window.removeEventListener('storage', updatePopupLabels);
  return el;
}

const OVERLAY_ATTR_LABELS: Record<string, string> = {
  date: 'Дата',
  sana: 'Дата',
  yil: 'Год',
  year: 'Год',
  viloyat: 'Вилоят',
  область: 'Область',
  район: 'Район',
  tuman: 'Туман',
  tur: 'Тип',
  type: 'Тип',
  latitude: 'Широта',
  longitude: 'Долгота',
  lat: 'Широта',
  lon: 'Долгота',
  area: 'Площадь',
  shape_area: 'Площадь',
  objectid: 'ID',
  last_edited_date: 'Изменено',
  created_date: 'Создано',
};

const formatOverlayAttrLabel = (key: string): string => {
  const k = String(key || '');
  return OVERLAY_ATTR_LABELS[k] || OVERLAY_ATTR_LABELS[k.toLowerCase()] || k;
};

const formatOverlayAttrValue = (value: unknown): string => {
  if (value == null) return '—';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? String(value) : value.toFixed(4);
  }
  const s = String(value).trim();
  if (!s) return '—';
  // epoch ms
  if (/^\d{12,13}$/.test(s)) {
    const d = new Date(Number(s));
    if (!Number.isNaN(d.getTime())) return d.toLocaleString();
  }
  return s;
};

/** Popup справочных оверлеев в стиле виджета (#302541) — свой DOM, без белого Esri chrome */
let overlayPopupHost: HTMLElement | null = null;
let overlayPopupViewWatch: { remove: () => void } | null = null;
let overlayPopupMapPoint: __esri.Point | null = null;

const closeCustomOverlayPopup = () => {
  try { overlayPopupViewWatch?.remove?.(); } catch { /* ignore */ }
  overlayPopupViewWatch = null;
  overlayPopupMapPoint = null;
  if (overlayPopupHost) {
    overlayPopupHost.remove();
    overlayPopupHost = null;
  }
};

/** Подсветка выбранного объекта оверлея — видно, какой полигон нажат */
let overlayHighlightHandle: { remove: () => void } | null = null;
let overlayHighlightGen = 0;

const clearOverlayHighlight = () => {
  overlayHighlightGen += 1;
  try { overlayHighlightHandle?.remove(); } catch { /* ignore */ }
  overlayHighlightHandle = null;
};

/** Слой подсветки для MapImageLayer (у картинки нет layerView.highlight) — один на карту */
const overlaySelectionLayers = new WeakMap<object, any>();

const getOverlaySelectionLayer = async (view: __esri.MapView): Promise<any> => {
  const map: any = view.map;
  let layer = overlaySelectionLayers.get(map);
  if (!layer) {
    const [GraphicsLayer] = await loadArcGISJSAPIModules(['esri/layers/GraphicsLayer']) as [any];
    layer = overlaySelectionLayers.get(map);
    if (!layer) {
      layer = new GraphicsLayer({ title: 'Overlay Selection', listMode: 'hide' });
      overlaySelectionLayers.set(map, layer);
      map.add(layer);
    }
  }
  return layer;
};

/** target: OID для FeatureLayer / MapImageLayer, Graphic (или {geometry}) для GraphicsLayer */
const highlightOverlayFeature = async (
  view: __esri.MapView | null | undefined,
  layer: any,
  target: number | __esri.Graphic | { geometry: any } | null | undefined,
) => {
  clearOverlayHighlight();
  const gen = overlayHighlightGen;
  if (!view || !layer || target == null) return;

  if (layer.__overlayLoadMode === 'mapImage') {
    try {
      let geometry = typeof target === 'number' ? null : (target as any).geometry;
      if (!geometry && typeof target === 'number') {
        geometry = await queryOverlayFeatureGeometry(layer.__overlayQueryLayer, target, view.spatialReference);
      }
      if (!geometry || gen !== overlayHighlightGen) return;
      const [Graphic] = await loadArcGISJSAPIModules(['esri/Graphic']) as [any];
      const selection = await getOverlaySelectionLayer(view);
      if (gen !== overlayHighlightGen) return;
      selection.removeAll();
      selection.add(new Graphic({
        geometry,
        symbol: {
          type: 'simple-fill',
          color: [255, 214, 10, 0.25],
          outline: { color: [255, 214, 10, 1], width: 2 },
        },
      }));
      overlayHighlightHandle = { remove: () => selection.removeAll() };
    } catch { /* ignore */ }
    return;
  }

  try {
    const layerView: any = await view.whenLayerView(layer);
    if (gen !== overlayHighlightGen) return;
    overlayHighlightHandle = layerView?.highlight?.(target) || null;
  } catch { /* ignore */ }
};

/**
 * Клик по MapImageLayer: hitTest картинку не видит — спрашиваем сервер, какой полигон под курсором.
 * Возвращает «псевдо-graphic» в форме, которую ждёт обработчик клика.
 */
const pickMapImageOverlay = async (
  view: __esri.MapView,
  mapPoint: __esri.Point,
  layers: any[],
): Promise<{ attributes: any; geometry: any; layer: any } | null> => {
  for (const layer of layers) {
    if (layer?.__overlayLoadMode !== 'mapImage' || !layer.visible) continue;
    const queryLayer = layer.__overlayQueryLayer;
    if (!queryLayer?.queryFeatures) continue;
    try {
      const res = await queryLayer.queryFeatures({
        geometry: mapPoint,
        spatialRelationship: 'intersects',
        // допуск ~4 px — по мелкой теплице легко попасть
        distance: Math.max(1, (view.resolution || 1) * 4),
        units: 'meters',
        returnGeometry: true,
        outFields: ['*'],
        outSpatialReference: view.spatialReference,
        num: 1,
      });
      const feature = res?.features?.[0];
      if (feature) return { attributes: feature.attributes || {}, geometry: feature.geometry, layer };
    } catch { /* ignore */ }
  }
  return null;
};

/** Точная геометрия по OID (hitTest у FeatureLayer отдаёт упрощённую под масштаб) */
const queryOverlayFeatureGeometry = async (
  layer: any,
  oid: number,
  outSpatialReference: any,
): Promise<any | null> => {
  if (!layer?.queryFeatures || !Number.isFinite(oid)) return null;
  try {
    const oidField = String(layer.objectIdField || 'objectid');
    const res = await layer.queryFeatures({
      where: `${oidField} = ${oid}`,
      returnGeometry: true,
      outFields: [oidField],
      outSpatialReference,
    });
    return res?.features?.[0]?.geometry || null;
  } catch {
    return null;
  }
};

const positionOverlayPopup = (view: __esri.MapView) => {
  if (!overlayPopupHost || !overlayPopupMapPoint) return;
  try {
    const screen = (view as any).toScreen?.(overlayPopupMapPoint);
    if (!screen || screen.x == null || screen.y == null) return;
    overlayPopupHost.style.left = `${Math.round(screen.x)}px`;
    overlayPopupHost.style.top = `${Math.round(screen.y)}px`;
  } catch { /* ignore */ }
};

const openCustomOverlayPopup = (
  view: __esri.MapView,
  mapPoint: __esri.Point,
  contentEl: HTMLElement,
) => {
  closeCustomOverlayPopup();
  // глушим стандартный Esri popup, чтобы не всплывал белый
  try {
    const popup = (view as any).popup;
    if (popup) {
      popup.autoOpenEnabled = false;
      popup.close?.();
    }
    (view as any).closePopup?.();
  } catch { /* ignore */ }

  const container = (view as any).container as HTMLElement | null;
  if (!container) return;
  if (getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
  }

  const host = document.createElement('div');
  host.className = 'atmosphere-overlay-popup-host';
  host.style.cssText = [
    'position:absolute',
    'z-index:1200',
    'transform:translate(-50%, calc(-100% - 14px))',
    'pointer-events:auto',
    'filter:drop-shadow(0 12px 28px rgba(0,0,0,0.45))',
  ].join(';');

  const card = document.createElement('div');
  card.style.cssText = [
    'background:#302541',
    'border:1px solid rgba(255,255,255,0.12)',
    'border-radius:14px',
    'overflow:hidden',
    'min-width:240px',
    'max-width:320px',
  ].join(';');
  card.appendChild(contentEl);

  const tip = document.createElement('div');
  tip.style.cssText = [
    'position:absolute',
    'left:50%',
    'bottom:-8px',
    'width:16px',
    'height:16px',
    'background:#302541',
    'border-right:1px solid rgba(255,255,255,0.12)',
    'border-bottom:1px solid rgba(255,255,255,0.12)',
    'transform:translateX(-50%) rotate(45deg)',
  ].join(';');

  host.appendChild(card);
  host.appendChild(tip);
  container.appendChild(host);
  overlayPopupHost = host;
  overlayPopupMapPoint = mapPoint;
  positionOverlayPopup(view);

  try {
    overlayPopupViewWatch = (view as any).watch?.('extent', () => positionOverlayPopup(view)) || null;
  } catch { /* ignore */ }

  const onDocClick = (ev: MouseEvent) => {
    if (!overlayPopupHost) {
      document.removeEventListener('mousedown', onDocClick, true);
      return;
    }
    if (overlayPopupHost.contains(ev.target as Node)) return;
    closeCustomOverlayPopup();
    document.removeEventListener('mousedown', onDocClick, true);
  };
  setTimeout(() => document.addEventListener('mousedown', onDocClick, true), 0);
};

const buildOverlayPopupContent = (
  title: string,
  attrs: Record<string, any>,
  _view: __esri.MapView,
  accentColor = '#c084fc',
): HTMLElement => {
  const skip = /^(shape|globalid|gdb_|creationdate|creator|editor|editdate)/i;
  const rows = Object.entries(attrs || {})
    .filter(([k, v]) => v != null && String(v).trim() !== '' && !skip.test(k))
    .slice(0, 18)
    .map(([k, v]) => `
      <tr>
        <td style="color:#a78bca;padding:5px 12px 5px 0;font-size:11px;white-space:nowrap;vertical-align:top;">
          ${escapeHtml(formatOverlayAttrLabel(k))}
        </td>
        <td style="color:#f0e6ff;font-weight:500;padding:5px 0;font-size:12px;word-break:break-word;">
          ${escapeHtml(formatOverlayAttrValue(v))}
        </td>
      </tr>`)
    .join('');

  const el = document.createElement('div');
  el.className = 'atmosphere-overlay-popup';
  el.style.cssText = [
    'padding:14px 16px 12px',
    'min-width:240px',
    'max-width:320px',
    'font-family:sans-serif',
    'border-radius:12px',
    'overflow:hidden',
    'background:#302541',
    'color:#f5f0ff',
    'box-sizing:border-box',
  ].join(';');
  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;
                margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(138,43,226,0.28);
                background:#302541;">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span style="display:inline-block;width:9px;height:9px;border-radius:50%;
                     background:${accentColor};box-shadow:0 0 8px ${accentColor};flex-shrink:0;"></span>
        <span style="color:${accentColor};font-weight:700;font-size:13px;letter-spacing:0.3px;
                     white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escapeHtml(title)}
        </span>
      </div>
      <button type="button" class="atmosphere-overlay-popup-close" aria-label="Close"
        style="border:none;background:rgba(255,255,255,0.06);color:#d8c4f5;width:28px;height:28px;
               border-radius:50%;cursor:pointer;font-size:16px;line-height:1;flex-shrink:0;">×</button>
    </div>
    <div style="max-height:240px;overflow:auto;background:#302541;">
      <table style="border-collapse:collapse;width:100%;background:#302541;">
        ${rows || '<tr><td style="color:#b7a8d4;font-size:12px;">Нет атрибутов</td></tr>'}
      </table>
    </div>
  `;

  setTimeout(() => {
    const btn = el.querySelector('.atmosphere-overlay-popup-close');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCustomOverlayPopup();
      });
    }
  }, 0);

  return el;
};

const injectOverlayPopupStyles = () => {
  const id = 'atmosphere-overlay-popup-styles';
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    .atmosphere-overlay-popup-close:hover {
      background: rgba(138, 43, 226, 0.28) !important;
      color: #fff !important;
    }
  `;
  document.head.appendChild(style);
};


/** Инжектирует CSS для кастомного дизайна ArcGIS popup в methane mode */
const injectEmitPopupStyles = () => {
  const id = 'emit-popup-styles';
  document.getElementById(id)?.remove(); // обновляем при каждом вызове
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    /* Весь popup — тёмный фон */
    .esri-popup__main-container,
    .esri-popup__main-container *,
    .esri-feature,
    .esri-feature__content-element,
    .esri-feature-fields,
    .esri-feature-fields__field-header,
    .esri-popup__content,
    .esri-popup__content-container,
    .esri-popup__header,
    .esri-popup__header-container,
    .esri-popup__navigation,
    .esri-popup__footer,
    .esri-popup__footer-content,
    .esri-popup__inline-actions-container,
    .esri-popup__action-toggle {
      background: #302541 !important;
      color: #ecf0f1 !important;
    }

    /* Тень и скругление */
    .esri-popup__main-container {
      box-shadow: 0 6px 20px rgba(0,0,0,0.4), 0 0 0 1px rgba(138,43,226,0.2) !important;
      border-radius: 8px !important;
      border: none !important;
      overflow: hidden !important;
    }

    /* Скрываем header и action bar полностью */
    .esri-popup__header,
    .esri-popup__header-container,
    .esri-popup__navigation,
    .esri-popup__footer,
    .esri-popup__inline-actions-container {
      display: none !important;
    }

    /* Контент без отступов */
    .esri-popup__content,
    .esri-popup__content-container {
      padding: 0 !important;
      margin: 0 !important;
      background: transparent !important;
    }

    /* Убираем белую шапку/рамку любых вложенных секций */
    .esri-popup__main-container,
    .esri-popup__header,
    .esri-popup__header-container,
    .esri-popup__title,
    .esri-popup__header-title,
    .esri-popup__inline-actions-container,
    .esri-popup__action-toggle,
    .esri-popup__footer,
    .esri-popup__content,
    .esri-popup__content-container {
      background: #302541 !important;
      color: #fff !important;
    }

    .esri-popup__pointer-direction {
      background: #302541 !important;
    }

    /* Кнопка закрытия */
    .esri-popup__button--close {
      color: #c084fc !important;
      background: transparent !important;
      position: absolute !important;
      top: 8px !important;
      right: 8px !important;
      z-index: 10 !important;
    }
    .esri-popup__button--close:hover {
      background: rgba(138,43,226,0.3) !important;
      border-radius: 50% !important;
    }

    /* Ядерный вариант — все [class*=esri-popup] */
    [class*="esri-popup"] {
      background: #302541 !important;
      color: #fff !important;
    }

    .esri-popup .esri-popup__header,
    .esri-popup .esri-popup__header-container,
    .esri-popup .esri-popup__navigation,
    .esri-popup .esri-popup__footer,
    .esri-popup .esri-popup__action-toggle,
    .esri-popup .esri-popup__pointer-direction,
    .esri-popup .esri-popup__close-button,
    .esri-popup .esri-popup__main-container,
    .esri-popup .esri-popup__content,
    .esri-popup .esri-popup__content-container {
      background: #302541 !important;
      color: #fff !important;
      border: none !important;
      box-shadow: none !important;
    }

    .esri-popup__main-container,
    .esri-popup__header,
    .esri-popup__header-container,
    .esri-popup__title,
    .esri-popup__title-container,
    .esri-popup__navigation,
    .esri-popup__footer,
    .esri-popup__footer-content,
    .esri-popup__inline-actions-container,
    .esri-popup__action-toggle,
    .esri-popup__close-button,
    .esri-popup__content,
    .esri-popup__content-container {
      background: #302541 !important;
      color: #fff !important;
      border: none !important;
      box-shadow: none !important;
      border-radius: 8px !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    .esri-popup__header,
    .esri-popup__header-container,
    .esri-popup__title,
    .esri-popup__title-container,
    .esri-popup__navigation,
    .esri-popup__footer,
    .esri-popup__inline-actions-container,
    .esri-popup__action-toggle {
      display: none !important;
      opacity: 0 !important;
      height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    .esri-popup__pointer-direction {
      background: #302541 !important;
      border: none !important;
    }
  `;
  document.head.appendChild(style);
};

const initEmitLayerAndZoom = async (
  view: __esri.MapView,
  map: __esri.Map
): Promise<__esri.ImageryLayer | null> => {
  try {
    injectEmitPopupStyles();
    const [ImageryLayer, PopupTemplate, Extent] = await loadArcGISJSAPIModules([
      'esri/layers/ImageryLayer',
      'esri/PopupTemplate',
      'esri/geometry/Extent',
    ]);

    const popupTemplate = new PopupTemplate({
      title: null,
      outFields: ['*'],
      content: (feature: any) => {
        const a = feature?.graphic?.attributes ?? {};
        const oid: number = a.OBJECTID ?? a.objectid ?? a.objectId;
        const el = document.createElement('div');
        // Async: подгружаем нормализованный row из кэша и обновляем попап
        if (oid != null) {
          fetchMethaneRasters().then(rows => {
            const row = rows.find(r => r.objectId === oid);
            if (row) {
              const built = buildEmitPopupContent(row, view);
              el.innerHTML = '';
              el.appendChild(built);
            }
          }).catch(() => { });
        }
        // Показываем placeholder пока грузится (обычно мгновенно из кэша)
        const name: string = a.Name ?? '';
        const m = name.match(/_(\d{8})T(\d{6})_/);
        const merged = { ...a };
        if (merged.year == null && m) merged.year = parseInt(m[1].slice(0, 4));
        if (merged.time == null && m) merged.time = `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`;
        if (merged.hour == null && m) merged.hour = `${m[2].slice(0, 2)}:${m[2].slice(2, 4)}`;
        const built = buildEmitPopupContent(merged, view);
        el.appendChild(built);
        return el;
      },
    });

    const emitLayer = new ImageryLayer({
      url: EMIT_IMAGE_URL,
      format: 'lerc',
      opacity: 1.0,
      visible: true,
      title: 'EMIT CH4 (sources)',
      popupEnabled: true,
      popupTemplate,
    }) as __esri.ImageryLayer;

    (emitLayer as any).pixelFilter = (pixelData: any) => {
      const pb = pixelData?.pixelBlock;
      if (!pb?.pixels || pb.pixels.length < 4) return;
      const [r, g, b, a] = pb.pixels;
      const size = pb.width * pb.height;
      const mask = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        mask[i] = a[i] > 0 ? 1 : 0;
      }
      pb.pixels = [r, g, b];
      pb.mask = mask;
      pb.pixelType = 'u8';
      pb.statistics = null;
    };

    // Добавляем слой поверх Maxar, но под маской региона
    const insertIndex =
      map.layers.length > 0 ? map.layers.length - 1 : map.layers.length;
    map.add(emitLayer, Math.max(0, insertIndex));

    await emitLayer.load();
    await view.when();
    await view.whenLayerView(emitLayer);

    return emitLayer;
  } catch (e) {
    console.error('[EMIT] Failed to init EMIT layer:', e);
    return null;
  }
};

/**
 * Инициализирует два слоя для отображения источников CH4:
 * 1. FeatureLayer — красный контур полигона (виден при близком зуме)
 * 2. GraphicsLayer — красные точки-маркеры на центроидах (видны на любом зуме)
 * Возвращает { polygonLayer, markersLayer }
 */
const initEmitPolygonLayer = async (
  map: __esri.Map,
  view: __esri.MapView
): Promise<{ polygonLayer: any; markersLayer: any } | null> => {
  try {
    injectEmitPopupStyles();

    const [
      GraphicsLayer, Graphic, Polygon, Point,
      SimpleFillSymbol, SimpleLineSymbol, SimpleMarkerSymbol,
    ] = await loadArcGISJSAPIModules([
      'esri/layers/GraphicsLayer',
      'esri/Graphic',
      'esri/geometry/Polygon',
      'esri/geometry/Point',
      'esri/symbols/SimpleFillSymbol',
      'esri/symbols/SimpleLineSymbol',
      'esri/symbols/SimpleMarkerSymbol',
    ]);

    // Popup content is generated by the shared module-level buildEmitPopupContent helper

    // ── GraphicsLayer — полигоны: прозрачная заливка, красный контур ────
    const polygonLayer = new GraphicsLayer({ visible: false, title: 'EMIT CH4 Polygons' });
    // ── GraphicsLayer — маркеры-точки (видны при любом зуме) ─────────────
    const markersLayer = new GraphicsLayer({ visible: false, title: 'EMIT CH4 Markers' });

    map.add(polygonLayer);
    map.add(markersLayer);

    const fillSymbol = new SimpleFillSymbol({
      color: [0, 0, 0, 0],
      outline: new SimpleLineSymbol({ color: [255, 0, 0, 255], width: 2 }),
    });
    const markerSymbol = new SimpleMarkerSymbol({
      color: [220, 30, 30, 220],
      size: 12,
      outline: { color: [255, 255, 255, 180], width: 1.5 },
    });

    // Загружаем те же polygon features, что и таблица источников,
    // чтобы таблица и карта всегда работали от одного набора данных.
    try {
      const features = await queryMethanePolygonFeatures();

      features.forEach((f: any) => {
        const rings = f.geometry?.rings;
        if (!rings) return;
        const attrs = f.attributes ?? {};

        polygonLayer.add(new Graphic({
          geometry: new Polygon({ rings, spatialReference: { wkid: 4326 } }),
          symbol: fillSymbol,
          attributes: attrs,
        }));

        let sumX = 0, sumY = 0, count = 0;
        for (const ring of rings) {
          for (const [x, y] of ring) { sumX += x; sumY += y; count++; }
        }
        if (count > 0) {
          markersLayer.add(new Graphic({
            geometry: new Point({ x: sumX / count, y: sumY / count, spatialReference: { wkid: 4326 } }),
            symbol: markerSymbol,
            attributes: attrs,
          }));
        }
      });
    } catch (dataErr: any) {
      console.error('[EMIT] Polygon data load failed:', dataErr?.message ?? dataErr);
    }

    return { polygonLayer, markersLayer };
  } catch (e) {
    console.error('[EMIT] Failed to init polygon layer:', e);
    return null;
  }
};


function pointInRings(x: number, y: number, rings: number[][][]): boolean {
  let inside = false;
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * MosaicRule для газа.
 * Attribute+where по Name. sortField Sana НЕ используем — поля нет в каталоге.
 * Имя берём из кеша getRasterInfo (уже прогрет ensureGasDate).
 */
const gasMosaicNameCache = new Map<string, string>();

function mosaicCacheKey(
  imageServerUrl: string,
  selectedParameter: string,
  selectedDate: string,
) {
  return `${imageServerUrl}|${selectedParameter}|${selectedDate}`;
}

const normalizeImageServerUrl = (url?: string) => (url || '').replace(/\/$/, '');

const findPooledGasLayer = (
  pool: Map<string, __esri.ImageryLayer>,
  url: string,
): __esri.ImageryLayer | null => {
  const norm = normalizeImageServerUrl(url);
  for (const [key, layer] of pool.entries()) {
    if (normalizeImageServerUrl(key) === norm) return layer;
  }
  return null;
};

const takePooledGasLayer = (
  pool: Map<string, __esri.ImageryLayer>,
  url: string,
): __esri.ImageryLayer | null => {
  const norm = normalizeImageServerUrl(url);
  for (const [key, layer] of pool.entries()) {
    if (normalizeImageServerUrl(key) === norm) {
      pool.delete(key);
      return layer;
    }
  }
  return null;
};

const putPooledGasLayer = (
  pool: Map<string, __esri.ImageryLayer>,
  url: string,
  layer: __esri.ImageryLayer,
) => {
  pool.set(normalizeImageServerUrl(url), layer);
};

function createGasMosaicRule(MosaicRule: any, rasterName: string) {
  return new MosaicRule({
    mosaicMethod: 'esriMosaicAttribute',
    where: `Name = '${rasterName}'`,
  });
}

/** Синхронно из кеша — без await при смене даты в календаре */
function tryBuildGasMosaicRuleSync(
  MosaicRule: any,
  imageServerUrl: string,
  selectedParameter: string,
  selectedDate: string,
): any | null {
  if (!selectedParameter || !selectedDate) return null;

  const key = mosaicCacheKey(imageServerUrl, selectedParameter, selectedDate);
  const peek = peekRasterInfo(imageServerUrl, selectedParameter, selectedDate);
  if (peek === undefined) {
    const cachedName = gasMosaicNameCache.get(key);
    if (cachedName === undefined) return null;
    if (!cachedName) return null;
    return createGasMosaicRule(MosaicRule, cachedName);
  }

  const rasterName = peek?.name ?? null;
  if (!rasterName) return null;
  gasMosaicNameCache.set(key, rasterName);
  return createGasMosaicRule(MosaicRule, rasterName);
}

async function buildGasMosaicRule(
  MosaicRule: any,
  imageServerUrl: string,
  selectedParameter: string,
  selectedDate: string
): Promise<any> {
  if (!selectedParameter || !selectedDate) return null;

  const key = mosaicCacheKey(imageServerUrl, selectedParameter, selectedDate);
  let rasterName = gasMosaicNameCache.get(key);

  if (rasterName === undefined) {
    const peek = peekRasterInfo(imageServerUrl, selectedParameter, selectedDate);
    if (peek !== undefined) {
      rasterName = peek?.name ?? undefined;
      if (rasterName) gasMosaicNameCache.set(key, rasterName);
    }
  }

  if (rasterName === undefined) {
    let info = await getGasRasterInfo(imageServerUrl, selectedParameter, selectedDate);
    if (!info && didRasterLookupFail(imageServerUrl, selectedParameter, selectedDate)) {
      // Only on transient failures: one extra recovery attempt for the visible layer.
      await new Promise<void>(resolve => setTimeout(resolve, 200));
      info = await getGasRasterInfo(imageServerUrl, selectedParameter, selectedDate);
    }
    rasterName = info?.name ?? undefined;
    if (rasterName) gasMosaicNameCache.set(key, rasterName);
  }

  if (!rasterName) return null;
  return createGasMosaicRule(MosaicRule, rasterName);
}

/**
 * Определяет имя растра температуры с приоритетом ERA над GFS
 */
async function getTemperatureRasterName(
  imageServerUrl: string,
  date: string,
  hour: number
): Promise<{ rasterName: string; source: 'ERA' | 'GFS' }> {
  const dateStr = date.replace(/-/g, ''); // YYYYMMDD
  const hourStr = hour.toString().padStart(2, '0'); // HH

  const eraRasterName = `${dateStr}_${hourStr}_ERA_temp`;
  const gfsRasterName = `${dateStr}_${hourStr}_GFS_temp`;

  // ERA first
  try {
    const eraParams = new URLSearchParams({
      where: `Name = '${eraRasterName}'`,
      returnCountOnly: 'true',
      f: 'json'
    });
    const eraUrl = `${imageServerUrl}/query?${eraParams.toString()}`;
    const eraResp = await fetchImageServer(eraUrl);
    if (eraResp.ok) {
      const eraData = await eraResp.json();
      const eraCount = eraData.count ?? eraData.featureCount ?? 0;
      if (eraCount > 0) return { rasterName: eraRasterName, source: 'ERA' };
    }
  } catch {
    // ignore
  }

  // GFS fallback
  try {
    const gfsParams = new URLSearchParams({
      where: `Name = '${gfsRasterName}'`,
      returnCountOnly: 'true',
      f: 'json'
    });
    const gfsUrl = `${imageServerUrl}/query?${gfsParams.toString()}`;
    const gfsResp = await fetchImageServer(gfsUrl);
    if (gfsResp.ok) {
      const gfsData = await gfsResp.json();
      const gfsCount = gfsData.count ?? gfsData.featureCount ?? 0;
      if (gfsCount > 0) return { rasterName: gfsRasterName, source: 'GFS' };
    }
  } catch {
    // ignore
  }

  return { rasterName: eraRasterName, source: 'ERA' };
}

const COUNTRY_SHAPE_GROUP: Record<string, string> = {
  uz: 'UZB',
  ae: 'United Arab Emirates',
  om: 'Oman'
};

const getGeoFeatureProps = (f: any) => f.properties || f.attributes || {};

function findRegionGeoFeature(
  dataForCountry: any,
  regionSoato: string,
  countryCode = 'uz',
): any | null {
  if (!dataForCountry?.features || !regionSoato || regionSoato === 'all') return null;

  const countryFilterValue = COUNTRY_SHAPE_GROUP[countryCode];
  let filteredFeatures = dataForCountry.features;
  if (countryFilterValue) {
    filteredFeatures = filteredFeatures.filter(
      (f: any) => getGeoFeatureProps(f).shapeGroup === countryFilterValue,
    );
  }

  let feature: any = null;
  if (regionSoato === '1726' || regionSoato === '1727') {
    const regionData = regionsData.find((r) => r.region_soato === regionSoato);
    if (regionData?.amcharts_id) {
      feature = filteredFeatures.find(
        (f: any) => getGeoFeatureProps(f).shapeISO === regionData.amcharts_id,
      );
    }
  }
  if (!feature) {
    feature = filteredFeatures.find(
      (f: any) => getGeoFeatureProps(f).region_soato === regionSoato,
    );
  }
  if (!feature) {
    const regionData = regionsData.find((r) => r.region_soato === regionSoato);
    if (regionData?.amcharts_id) {
      const matchingFeatures = dataForCountry.features.filter(
        (f: any) => getGeoFeatureProps(f).shapeISO === regionData.amcharts_id,
      );
      if (matchingFeatures.length > 0) {
        feature =
          matchingFeatures.find((f: any) => getGeoFeatureProps(f).region_soato)
          || matchingFeatures[0];
      }
    }
  }
  if (!feature) {
    const regionData = regionsData.find((r) => r.region_soato === regionSoato);
    if (regionData) {
      const ruName = regionData.ru;
      feature = dataForCountry.features.find((f: any) => {
        const props = getGeoFeatureProps(f);
        return props.shapeName === ruName || props.shapeName?.includes(ruName.split(' ')[0]);
      });
    }
  }
  return feature;
}

function bboxFromFeatureGeometry(feature: any): {
  xmin: number; ymin: number; xmax: number; ymax: number;
} | null {
  if (!feature?.geometry) return null;
  let rings: number[][][] = [];
  if (feature.geometry.rings) {
    rings = feature.geometry.rings;
  } else {
    const coordinates = feature.geometry.coordinates;
    if (feature.geometry.type === 'Polygon') rings = coordinates;
    else if (feature.geometry.type === 'MultiPolygon') rings = (coordinates || []).flat();
  }
  if (!rings.length) return null;

  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  for (const ring of rings) {
    for (const pt of ring) {
      if (pt[0] < xmin) xmin = pt[0];
      if (pt[1] < ymin) ymin = pt[1];
      if (pt[0] > xmax) xmax = pt[0];
      if (pt[1] > ymax) ymax = pt[1];
    }
  }
  return Number.isFinite(xmin) ? { xmin, ymin, xmax, ymax } : null;
}

function expandGeoBbox(
  box: { xmin: number; ymin: number; xmax: number; ymax: number },
  ratio = 0.15,
) {
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  return {
    xmin: box.xmin - w * ratio,
    ymin: box.ymin - h * ratio,
    xmax: box.xmax + w * ratio,
    ymax: box.ymax + h * ratio,
  };
}

const regionPolygonCache = new Map<string, any>();
/** Кэш маски (world − region) по ключу country|soato */
const regionMaskGeomCache = new Map<string, any>();
let polygonCtor: any = null;
let polygonCtorPromise: Promise<any> | null = null;
let maskModulesCache: { Polygon: any; Graphic: any } | null = null;
let maskModulesPromise: Promise<typeof maskModulesCache> | null = null;

let imageryLayerModsCache: { ImageryLayer: any; MosaicRule: any } | null = null;
let imageryLayerModsPromise: Promise<typeof imageryLayerModsCache> | null = null;

async function ensureImageryLayerModules() {
  if (imageryLayerModsCache) return imageryLayerModsCache;
  if (!imageryLayerModsPromise) {
    imageryLayerModsPromise = loadArcGISJSAPIModules([
      'esri/layers/ImageryLayer',
      'esri/layers/support/MosaicRule',
    ]).then(([ImageryLayer, MosaicRule]) => {
      imageryLayerModsCache = { ImageryLayer, MosaicRule };
      return imageryLayerModsCache;
    });
  }
  return imageryLayerModsPromise;
}

async function ensurePolygonCtor() {
  if (polygonCtor) return polygonCtor;
  if (!polygonCtorPromise) {
    polygonCtorPromise = loadArcGISJSAPIModules(['esri/geometry/Polygon']).then(([P]) => {
      polygonCtor = P;
      return P;
    });
  }
  return polygonCtorPromise;
}

/**
 * Маска «мир минус регион» без geometryEngine.difference:
 * внешнее кольцо — весь мир, кольца региона с обратным обходом — дырки
 * (анклав внутри региона, напр. г. Ташкент в области, остаётся затемнённым).
 * Мгновенно и край совпадает с обводкой — можно рисовать до полёта камеры.
 */
function buildRegionMaskGeometry(Polygon: any, polygon: __esri.Polygon): __esri.Polygon | null {
  const rings = (polygon as any)?.rings as number[][][] | undefined;
  if (!rings?.length) return null;
  const sr = polygon.spatialReference;
  const isMercator = sr?.wkid === 102100 || sr?.wkid === 3857;
  const W = isMercator ? 20037508.34 : 180;
  const H = isMercator ? 20037508.34 : 90;
  // по часовой — внешнее кольцо в Esri JSON
  const world = [[-W, -H], [-W, H], [W, H], [W, -H], [-W, -H]];
  // Направление колец с сервиса не гарантировано — определяем роль кольца по вложенности:
  // внешнее кольцо региона (чётная глубина) → дырка маски (против часовой),
  // дырка/анклав региона (нечётная) → снова затемнено (по часовой).
  const maskRings = rings.map((ring, i) => {
    const [px, py] = ring[0];
    const depth = rings.reduce((n, other, j) => (j !== i && pointInRing(px, py, other) ? n + 1 : n), 0);
    const wantClockwise = depth % 2 === 1;
    return isRingClockwise(ring) === wantClockwise ? ring : ring.slice().reverse();
  });
  return new Polygon({ rings: [world, ...maskRings], spatialReference: sr });
}

/** По часовой стрелке при оси Y вверх (как в Esri JSON) */
function isRingClockwise(ring: number[][]): boolean {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return sum > 0;
}

/** Точка внутри кольца (луч вправо, чётность пересечений) */
function pointInRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

async function ensureMaskModules() {
  if (maskModulesCache) return maskModulesCache;
  if (!maskModulesPromise) {
    maskModulesPromise = loadArcGISJSAPIModules([
      'esri/geometry/Polygon',
      'esri/Graphic',
    ]).then(([Polygon, Graphic]) => {
      maskModulesCache = { Polygon, Graphic };
      return maskModulesCache;
    });
  }
  return maskModulesPromise;
}

async function buildRegionPolygon(
  feature: any,
  dataForCountry: any,
): Promise<any | null> {
  if (!feature?.geometry) return null;
  const Polygon = await ensurePolygonCtor();
  let rings: number[][][] = [];
  if (feature.geometry.rings) {
    rings = feature.geometry.rings;
  } else {
    const coordinates = feature.geometry.coordinates;
    if (feature.geometry.type === 'Polygon') rings = coordinates;
    else if (feature.geometry.type === 'MultiPolygon') rings = (coordinates || []).flat();
  }
  if (!rings.length) return null;
  const wkid =
    dataForCountry?.spatialReference?.wkid
    || dataForCountry?.spatialReference?.latestWkid
    || 4326;
  return new Polygon({ rings, spatialReference: { wkid } });
}

async function getCachedRegionPolygon(
  countryCode: string,
  regionSoato: string,
  dataForCountry: AdminBoundaries | null,
): Promise<any | null> {
  const key = `${countryCode}|${regionSoato}`;
  const cached = regionPolygonCache.get(key);
  if (cached) return cached;
  const feature = findRegionGeoFeature(dataForCountry, regionSoato, countryCode);
  if (!feature) return null;
  const polygon = await buildRegionPolygon(feature, dataForCountry);
  if (polygon) regionPolygonCache.set(key, polygon);
  return polygon;
}

type BorderGraphicCache = { soato: string; geometry: any };

/** Контуры вилоятов по группе страны (UZB / Oman) — строим один раз */
const borderGeomCache = new Map<string, BorderGraphicCache[]>();

const getFeatureProps = (f: any) => f.properties || f.attributes || {};

/** Геометрии уже упрощены на сервере (maxAllowableOffset) — без generalize */
const getBorderGeometries = async (
  geoData: AdminBoundaries,
  shapeGroup: string,
): Promise<BorderGraphicCache[]> => {
  const cached = borderGeomCache.get(shapeGroup);
  if (cached) return cached;

  const Polygon = await ensurePolygonCtor();
  const wkid = geoData.spatialReference?.wkid || 4326;
  const out: BorderGraphicCache[] = geoData.features
    .filter((f) => f.attributes.shapeGroup === shapeGroup && f.geometry?.rings?.length)
    .map((f) => ({
      soato: f.attributes.region_soato,
      geometry: new Polygon({ rings: f.geometry.rings, spatialReference: { wkid } }),
    }));
  borderGeomCache.set(shapeGroup, out);
  return out;
};

const makeOutlineSymbol = (width: number, alpha = 0.95) => ({
  type: 'simple-fill' as const,
  color: [0, 0, 0, 0],
  outline: {
    type: 'simple-line' as const,
    color: [255, 255, 255, alpha],
    width,
    style: 'solid' as const,
  },
});

export const useMap = ({
  allowed,
  imageServerUrl,
  selectedRegion,
  selectedCountry = 'uz',
  onMapClick,
  onRegionSelect,
  baseColor,
  opacity = 1.0,
  minValue,
  maxValue,
  paletteName,
  selectedDate,
  selectedParameter,
  temperatureDate,
  temperatureHour,
  windEnabled = false,
  windHeight = '10m',
  windDate,
  windHour,
  satelliteType = 'all',
  maxarVisible = false,
  maxarOpacity = 85,
  methaneMode = false,
  onEmitRasterSelected,
  lockedRegion = null,
  overlayVisibility,
  onOverlayLoadingChange,
  onOverlayErrorChange,
  onOverlayFeaturesChange,
  onOverlayFeatureSelected,
  overlayGisAuth = null,
  isFullscreen = true,
  warmGasUrls,
}: UseMapProps) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<__esri.MapView | null>(null);
  const mapRef_internal = useRef<__esri.Map | null>(null);
  const maskLayerRef = useRef<__esri.GraphicsLayer | null>(null);
  /** Обводки вилоятов из Uzbekistan_and_Oman_contour */
  const adminBordersLayerRef = useRef<__esri.GraphicsLayer | null>(null);
  const imageryLayerRef = useRef<__esri.ImageryLayer | null>(null);
  /** Пул слоёв по URL газа — повторное переключение без create/destroy */
  const gasLayerPoolRef = useRef<Map<string, __esri.ImageryLayer>>(new Map());
  const temperatureLayerRef = useRef<__esri.ImageryLayer | null>(null);
  const emitLayerRef = useRef<__esri.ImageryLayer | null>(null);
  const maxarBasemapLayerRef = useRef<any>(null);
  const emitPolygonLayerRef = useRef<any>(null);   // FeatureLayer — контуры (близкий зум)
  const emitMarkersLayerRef = useRef<any>(null);   // GraphicsLayer — точки (дальний зум)
  const overlayLayersRef = useRef<Partial<Record<OverlayLayerKey, __esri.Layer>>>({});
  const overlayMarkersRef = useRef<Partial<Record<OverlayLayerKey, any>>>({});
  const overlayRecordsRef = useRef<Partial<Record<OverlayLayerKey, OverlayFeatureRecord[]>>>({});
  const overlayGraphicByOidRef = useRef<Partial<Record<OverlayLayerKey, Map<number, any>>>>({});
  const overlayViewportGenRef = useRef<Partial<Record<OverlayLayerKey, number>>>({});
  const overlayViewportWatchRef = useRef<__esri.WatchHandle | null>(null);
  const overlayDetailWatchRef = useRef<__esri.WatchHandle | null>(null);
  const overlayViewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOverlayFeatureSelectedRef = useRef(onOverlayFeatureSelected);
  /** OID в фокусе после клика по кругу/полигону — повторный клик = zoom-out */
  const overlayMapFocusOidRef = useRef<number | null>(null);
  const onOverlayFeaturesChangeRef = useRef(onOverlayFeaturesChange);
  const overlayLoadingRef = useRef<Partial<Record<OverlayLayerKey, boolean>>>({});
  const overlayVisibilityRef = useRef(overlayVisibility);
  overlayVisibilityRef.current = overlayVisibility;
  const layerViewWatchHandleRef = useRef<__esri.WatchHandle | null>(null);
  /** RF cache keyed by gas parameter (fixed breaks differ per gas). */
  const gasRasterFunctionByParamRef = useRef<Map<string, any>>(new Map());
  const outgoingGasLayerRef = useRef<__esri.ImageryLayer | null>(null);
  const gasSwitchGenRef = useRef(0);
  const imageryLoadingDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regionPolygonRef = useRef<__esri.Polygon | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onRegionSelectRef = useRef(onRegionSelect);
  onRegionSelectRef.current = onRegionSelect;
  const onEmitRasterSelectedRef = useRef(onEmitRasterSelected);
  const isInitializedRef = useRef(false);
  const prevSelectedRegionRef = useRef<string | null>(null);
  const prevSelectedCountryRef = useRef<string | null>(null);
  const emitInitializedRef = useRef(false);
  const methaneModeRef = useRef(methaneMode);
  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;
  const selectedRegionRef = useRef(selectedRegion);
  selectedRegionRef.current = selectedRegion;
  const selectedCountryRef = useRef(selectedCountry);
  selectedCountryRef.current = selectedCountry;
  const prevImageServerUrlRef = useRef<string | undefined>(undefined);
  const selectedParameterRef = useRef<string | undefined>(selectedParameter);
  const selectedDateRef = useRef<string | undefined>(selectedDate);
  const imageServerUrlRef = useRef<string | undefined>(imageServerUrl);
  const prevBaseColorRef = useRef<string | undefined>(undefined);
  const prevSelectedDateRef = useRef<string | undefined>(undefined);
  const prevSelectedParameterRef = useRef<string | undefined>(undefined);
  const prevSatelliteTypeRef = useRef<'all' | 'type2' | undefined>(undefined);
  const isPointerInsideMapRef = useRef(false);
  const lockedRegionRef = useRef(lockedRegion);
  lockedRegionRef.current = lockedRegion;

  /** Зафиксированный кадр после zoom-in на регион — не меняем при смене газа */
  type RegionViewLock = {
    center: [number, number];
    zoom: number;
    scale: number;
    padding: { top: number; right: number; bottom: number; left: number };
  };
  /** Эталонный кадр региона (padding + extent) — как на экране «Выберите газ» */
  type RegionFrame = {
    padding: { top: number; right: number; bottom: number; left: number };
    margin: number;
  };
  const regionFrameRef = useRef<RegionFrame | null>(null);
  const regionViewLockRef = useRef<RegionViewLock | null>(null);
  const regionMinZoomRef = useRef<number | null>(null);
  const regionViewEnforceTimerRef = useRef<number | null>(null);
  const regionViewEnforceTimersRef = useRef<number[]>([]);
  const applyingRegionViewRef = useRef(false);
  const regionTransitionInProgressRef = useRef(false);
  const applyRegionViewpointRef = useRef<(view: __esri.MapView) => void>(() => { });

  const shouldPreserveRegionViewOnGas = () =>
    Boolean(selectedParameterRef.current)
    && !methaneModeRef.current
    && !regionTransitionInProgressRef.current
    && Boolean(regionViewLockRef.current)
    && Boolean(selectedRegionRef.current)
    && selectedRegionRef.current !== 'all';

  const clearRegionViewEnforceTimers = () => {
    regionViewEnforceTimersRef.current.forEach((id) => window.clearTimeout(id));
    regionViewEnforceTimersRef.current = [];
    if (regionViewEnforceTimerRef.current != null) {
      window.clearTimeout(regionViewEnforceTimerRef.current);
      regionViewEnforceTimerRef.current = null;
    }
  };

  const captureRegionViewLock = (view: __esri.MapView) => {
    const c = view.center;
    if (!c) return;
    const p = view.padding;
    regionViewLockRef.current = {
      center: [c.longitude, c.latitude],
      zoom: view.zoom ?? 7,
      scale: view.scale ?? 0,
      padding: {
        top: p?.top ?? 0,
        right: p?.right ?? 0,
        bottom: p?.bottom ?? 0,
        left: p?.left ?? 0,
      },
    };
    regionMinZoomRef.current = Math.max(5, Math.floor((view.zoom ?? 7)) - 1);
    applyRegionZoomFloor(view);
  };

  /**
   * Газ + регион: отдаление ограничено (зум региона − 1) через constraints —
   * карта плавно упирается в предел. Раньше она отдалялась и рывком прыгала обратно.
   * lockedRegion задаёт свои constraints (с geometry) — его не трогаем.
   */
  const regionZoomFloorAppliedRef = useRef<number | null>(null);
  const applyRegionZoomFloor = (
    view: __esri.MapView,
    current?: { parameter?: string | null; methane?: boolean },
  ) => {
    if (lockedRegionRef.current) return;
    const region = selectedRegionRef.current;
    const floor = regionMinZoomRef.current;
    const parameter = current ? current.parameter : selectedParameterRef.current;
    const methane = current ? current.methane : methaneModeRef.current;
    const active =
      Boolean(parameter)
      && !methane
      && Boolean(region) && region !== 'all'
      && floor != null;
    try {
      if (active) {
        (view.constraints as any).minZoom = Math.max(floor, viewportFloor(mapRef.current));
        regionZoomFloorAppliedRef.current = floor;
      } else if (regionZoomFloorAppliedRef.current != null) {
        (view.constraints as any).minZoom = viewportFloor(mapRef.current);
        regionZoomFloorAppliedRef.current = null;
      }
    } catch { /* ignore */ }
  };

  /** Вернуть кадр региона — только при активном газе, после выбора региона */
  const applyRegionViewpoint = (view: __esri.MapView) => {
    if (!shouldPreserveRegionViewOnGas()) return;
    const lock = regionViewLockRef.current;
    if (!lock || applyingRegionViewRef.current) return;

    applyingRegionViewRef.current = true;
    void view.goTo(
      { center: lock.center, zoom: lock.zoom },
      { duration: 0, animate: false, padding: lock.padding } as any,
    ).catch(() => { }).finally(() => {
      applyingRegionViewRef.current = false;
    });
  };
  applyRegionViewpointRef.current = applyRegionViewpoint;

  const restoreRegionViewLock = (view: __esri.MapView) => {
    applyRegionViewpoint(view);
  };

  /** @deprecated — используй applyRegionViewpoint */
  const refitRegionFrameInstant = (view: __esri.MapView) => {
    applyRegionViewpoint(view);
  };

  /** Удерживает кадр региона после появления легенды/загрузки растра */
  const enforceRegionFrame = (view: __esri.MapView) => {
    if (regionTransitionInProgressRef.current || !regionViewLockRef.current) return;

    clearRegionViewEnforceTimers();

    applyRegionViewpoint(view);
    // Меньше goTo-снапшотов — раньше было 5+ и ломало плавность смены региона
    [120, 400].forEach((ms) => {
      const id = window.setTimeout(() => {
        if (!regionTransitionInProgressRef.current) applyRegionViewpoint(view);
      }, ms);
      regionViewEnforceTimersRef.current.push(id);
    });
  };

  /** @deprecated — используй enforceRegionFrame */
  const enforceRegionViewLock = (view: __esri.MapView, _ms = 900) => {
    enforceRegionFrame(view);
  };

  // ============ REFS ДЛЯ DEBOUNCE ТЕМПЕРАТУРЫ ============
  const temperatureDebounceTimerRef = useRef<number | null>(null);
  const temperatureAbortControllerRef = useRef<AbortController | null>(null);
  const hoverReqSeqRef = useRef(0);
  const lastTemperatureCoordRef = useRef<{ lon: number; lat: number } | null>(null);
  const temperatureDateRef = useRef<string | undefined>(temperatureDate);
  const temperatureHourRef = useRef<number | undefined>(temperatureHour);
  const windEnabledRef = useRef<boolean>(windEnabled);
  const windDateRef = useRef<string | undefined>(windDate);
  const windHourRef = useRef<number | undefined>(windHour);
  const windHeightRef = useRef<WindHeight>(windHeight);

  const [imageryLoading, setImageryLoading] = useState(false);
  /** Первый вход: карта ещё в «подлёте» */
  const [mapEntrance, setMapEntrance] = useState(true);
  const entrancePlayedRef = useRef(false);
  /** После входа не давать ResizeObserver сразу пересчитывать кадр */
  const entranceLockUntilRef = useRef(0);
  const [entranceComplete, setEntranceComplete] = useState(false);
  /** Отмена устаревших переходов при быстрой смене региона */
  const regionTransitionGenRef = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retryStartup = () => setAttempt(n => n + 1);

  // -------------------------------------------------------
  // Helper: MultipartColorRamp from palette (smooth)
  // -------------------------------------------------------
  const buildPaletteMultipartRamp = async (
    palette: ReadonlyArray<readonly [number, number, number]> = GAS_COLOR_PALETTE
  ) => {
    const [MultipartColorRamp, AlgorithmicColorRamp] = await loadArcGISJSAPIModules([
      'esri/rest/support/MultipartColorRamp',
      'esri/rest/support/AlgorithmicColorRamp'
    ]);

    const toRgba = (rgb: readonly [number, number, number]): string => {
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      return `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}ff`;
    };

    const colorRamps: any[] = [];
    for (let i = 0; i < palette.length - 1; i++) {
      colorRamps.push(
        new AlgorithmicColorRamp({
          fromColor: toRgba(palette[i]),
          toColor: toRgba(palette[i + 1]),
          algorithm: 'lab-lch'
        })
      );
    }

    return new MultipartColorRamp({ colorRamps });
  };

  const buildBlueYellowRedMultipartRamp = async () => {
    const [MultipartColorRamp, AlgorithmicColorRamp] = await loadArcGISJSAPIModules([
      'esri/rest/support/MultipartColorRamp',
      'esri/rest/support/AlgorithmicColorRamp'
    ]);

    const gradientSteps = generateBlueYellowRedGradient(0, 1, 16);

    const hexToRgbaString = (hex: string): string => {
      const r = parseInt(hex.substring(1, 3), 16);
      const g = parseInt(hex.substring(3, 5), 16);
      const b = parseInt(hex.substring(5, 7), 16);
      return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}ff`;
    };

    const colorRamps: any[] = [];
    for (let i = 0; i < gradientSteps.length - 1; i++) {
      colorRamps.push(
        new AlgorithmicColorRamp({
          fromColor: hexToRgbaString(gradientSteps[i].color),
          toColor: hexToRgbaString(gradientSteps[i + 1].color),
          algorithm: 'lab-lch'
        })
      );
    }

    return new MultipartColorRamp({ colorRamps });
  };

  // -------------------------------------------------------
  // Fixed scale: Resample → Stretch MinMax(5) with locked Statistics → Colormap
  // NOTE: StretchType 6 = PercentClip (ignores our min/max → map≠legend). Use 5.
  // -------------------------------------------------------
  const createRasterFunctionFixedScale = async (min: number, max: number): Promise<any> => {
    const [RasterFunction] = await loadArcGISJSAPIModules([
      'esri/layers/support/RasterFunction'
    ]);

    const ramp = await buildPaletteMultipartRamp();

    const rfResample = new RasterFunction({
      functionName: 'Resample',
      functionArguments: { ResamplingType: 1 }
    });

    const mean = (min + max) / 2;
    const std = Math.max(Math.abs(max - min) / 4, 1e-30);

    const rfStretch = new RasterFunction({
      functionName: 'Stretch',
      functionArguments: {
        Raster: rfResample,
        StretchType: 5, // MinMax — locks to Statistics below
        DRA: false,
        Statistics: [[min, max, mean, std]],
        UseGamma: false,
        Gamma: [1]
      },
      outputPixelType: 'U8'
    });

    return new RasterFunction({
      functionName: 'Colormap',
      functionArguments: {
        Raster: rfStretch,
        colorRamp: ramp
      }
    });
  };

  const createRasterFunctionMinMaxColormap = async (): Promise<any> => {
    const [RasterFunction] = await loadArcGISJSAPIModules([
      'esri/layers/support/RasterFunction'
    ]);

    const ramp = await buildBlueYellowRedMultipartRamp();

    const rfResample = new RasterFunction({
      functionName: 'Resample',
      functionArguments: { ResamplingType: 1 }
    });

    const rfStretch = new RasterFunction({
      functionName: 'Stretch',
      functionArguments: {
        Raster: rfResample,
        StretchType: 6,
        DRA: false
      },
      outputPixelType: 'U8'
    });

    return new RasterFunction({
      functionName: 'Colormap',
      functionArguments: {
        Raster: rfStretch,
        colorRamp: ramp
      }
    });
  };

  const createRasterFunctionForParameter = async (parameter?: string | null): Promise<any> => {
    const range = getFixedStretchRange(parameter);
    if (range) return createRasterFunctionFixedScale(range.min, range.max);
    return createRasterFunctionMinMaxColormap();
  };

  const getCachedRasterFunction = async (parameter?: string | null): Promise<any> => {
    // bump key so old Remap-class RF caches are not reused after hot reload
    const key = parameter ? `smooth-v2:${parameter}` : '_minmax';
    const cached = gasRasterFunctionByParamRef.current.get(key);
    if (cached) return cached;
    const rf = await createRasterFunctionForParameter(parameter);
    gasRasterFunctionByParamRef.current.set(key, rf);
    return rf;
  };

  const createRasterFunctionForADS = async (parameter?: string | null): Promise<any> => {
    return getCachedRasterFunction(parameter ?? selectedParameterRef.current);
  };

  const createRasterFunctionForS5 = async (parameter?: string | null): Promise<any> => {
    return getCachedRasterFunction(parameter ?? selectedParameterRef.current);
  };

  // Функция для генерации colormap с градиентом синий → желтый → красный (оставил как было; может использоваться в других местах)
  const createColormapFromPalette = (min: number, max: number, steps: number = 256, paletteName?: string): any[] => {
    const colormap: any[] = [];
    const range = max - min;

    const blue = [0, 0, 255];
    const yellow = [255, 255, 0];
    const red = [255, 0, 0];

    for (let i = 0; i < steps; i++) {
      const val = min + (range * i) / (steps - 1);
      const norm = (val - min) / (range || 1);
      const clamped = Math.max(0, Math.min(1, norm));

      let color: number[];

      if (clamped <= 0.5) {
        const t = clamped * 2;
        color = [
          Math.round(blue[0] + (yellow[0] - blue[0]) * t),
          Math.round(blue[1] + (yellow[1] - blue[1]) * t),
          Math.round(blue[2] + (yellow[2] - blue[2]) * t),
          255
        ];
      } else {
        const t = (clamped - 0.5) * 2;
        color = [
          Math.round(yellow[0] + (red[0] - yellow[0]) * t),
          Math.round(yellow[1] + (red[1] - yellow[1]) * t),
          Math.round(yellow[2] + (red[2] - yellow[2]) * t),
          255
        ];
      }

      colormap.push({ value: val, color });
    }

    return colormap;
  };

  /** Границы вилоятов с сервера (null — ещё грузятся / сервис недоступен) */
  const [adminGeo, setAdminGeo] = useState<AdminBoundaries | null>(() => peekAdminBoundaries());
  /** «страна|регион», для которого переход (полёт + маска) реально завершён */
  const appliedRegionKeyRef = useRef<string | null>(null);

  const clearLayerViewWatch = () => {
    if (layerViewWatchHandleRef.current) {
      layerViewWatchHandleRef.current.remove();
      layerViewWatchHandleRef.current = null;
    }
  };

  const setImageryLoadingSmooth = (loading: boolean) => {
    if (imageryLoadingDelayRef.current) {
      clearTimeout(imageryLoadingDelayRef.current);
      imageryLoadingDelayRef.current = null;
    }
    if (!loading) {
      setImageryLoading(false);
      return;
    }
    // Не мигаем оверлеем на быстрых ответах — плавнее UX
    imageryLoadingDelayRef.current = setTimeout(() => {
      setImageryLoading(true);
      imageryLoadingDelayRef.current = null;
    }, 80);
  };

  const isGasImageryLayer = (layer: any): layer is __esri.ImageryLayer => {
    const title = String(layer?.title || '');
    return layer?.type === 'imagery' && title.includes('Atmosphere Gas Layer');
  };

  /** На карте виден только один газовый ImageryLayer */
  const hideAllGasLayersExcept = (active: __esri.ImageryLayer | null) => {
    gasLayerPoolRef.current.forEach((layer) => {
      if (layer !== active) {
        layer.visible = false;
        layer.opacity = 0;
      }
    });
    const map = mapRef_internal.current;
    if (!map) return;
    map.layers.forEach((layer: any) => {
      if (!isGasImageryLayer(layer)) return;
      if (layer !== active) {
        layer.visible = false;
        layer.opacity = 0;
      }
    });
    if (active && !methaneModeRef.current) {
      active.opacity = opacityRef.current ?? opacity ?? 1.0;
    }
  };

  const activateGasLayer = (layer: __esri.ImageryLayer, layerOpacity: number) => {
    hideAllGasLayersExcept(null);
    layer.opacity = layerOpacity;
    layer.visible = !methaneModeRef.current;
    hideAllGasLayersExcept(layer);
    imageryLayerRef.current = layer;
    try {
      mapRef_internal.current?.reorder(layer, maxarBasemapLayerRef.current ? 1 : 0);
    } catch {
      // ignore
    }
    const view = viewRef.current;
    if (view && shouldPreserveRegionViewOnGas()) {
      enforceRegionFrame(view);
    }
  };

  const attachImageryLayerInitialLoad = async (
    layer: __esri.ImageryLayer | null,
    onReady?: () => void,
    opts?: { silent?: boolean }
  ) => {
    if (!layer) {
      if (!opts?.silent) setImageryLoadingSmooth(false);
      onReady?.();
      return;
    }

    // View ещё не готов — подождём, иначе loading зависает навсегда
    if (!viewRef.current) {
      const started = Date.now();
      while (!viewRef.current && Date.now() - started < 8000) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (!viewRef.current) {
        if (!opts?.silent) setImageryLoadingSmooth(false);
        onReady?.();
        return;
      }
    }

    clearLayerViewWatch();

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(safetyTimer);
      // Всегда снимаем лоадер — silent не должен оставлять старый overlay
      setImageryLoadingSmooth(false);
      clearLayerViewWatch();
      onReady?.();
    };

    // Страховка: оверлей не должен висеть бесконечно
    const safetyTimer = setTimeout(() => {
      finish();
    }, opts?.silent ? 4500 : 9000);

    try {
      const layerView = await viewRef.current.whenLayerView(layer);
      if (!opts?.silent) setImageryLoadingSmooth(true);

      if (!layerView.updating) {
        const v = viewRef.current;
        if (v && shouldPreserveRegionViewOnGas()) {
          applyRegionViewpointRef.current(v);
        }
        finish();
        return;
      }

      layerViewWatchHandleRef.current = layerView.watch('updating', (val: boolean) => {
        if (!val) {
          const v = viewRef.current;
          if (v && shouldPreserveRegionViewOnGas()) {
            applyRegionViewpointRef.current(v);
          }
          finish();
        }
      });
    } catch {
      finish();
    }
  };

  /** Только тёмная маска снаружи региона — обводки рисует syncAdminBorders */
  const renderRegionMask = async (
    polygon: __esri.Polygon | null,
    alpha = 0.3,
    transitionGen?: number,
    cacheKey?: string,
  ) => {
    if (!maskLayerRef.current) return;

    const mods = await ensureMaskModules();
    if (!mods) return;
    if (transitionGen != null && transitionGen !== regionTransitionGenRef.current) return;

    const { Polygon, Graphic } = mods;

    if (!polygon) {
      if (transitionGen != null && transitionGen !== regionTransitionGenRef.current) return;
      maskLayerRef.current.removeAll();
      return;
    }

    let maskGeometry = cacheKey ? regionMaskGeomCache.get(cacheKey) : null;
    if (!maskGeometry) {
      maskGeometry = buildRegionMaskGeometry(Polygon, polygon);
      if (cacheKey && maskGeometry) regionMaskGeomCache.set(cacheKey, maskGeometry);
    }

    if (!maskGeometry) return;
    // clear только перед add — иначе устаревший переход сотрёт маску нового региона
    if (transitionGen != null && transitionGen !== regionTransitionGenRef.current) return;

    maskLayerRef.current.removeAll();
    if (transitionGen != null && transitionGen !== regionTransitionGenRef.current) return;

    maskLayerRef.current.add(new Graphic({
      geometry: maskGeometry,
      symbol: {
        type: 'simple-fill',
        color: [0, 0, 0, alpha],
        outline: { color: [0, 0, 0, 0], width: 0 }
      }
    }));

    try {
      const map = mapRef_internal.current;
      if (map) {
        const mask = maskLayerRef.current;
        const borders = adminBordersLayerRef.current;
        if (mask) map.reorder(mask, map.layers.length - 1);
        if (borders) map.reorder(borders, map.layers.length - 1);
      }
    } catch {
      // ignore
    }
  };

  /**
   * Обводки вилоятов текущей страны (Uzbekistan_and_Oman_contour):
   * все вилояты тонко, выбранный — толще поверх.
   */
  const syncAdminBorders = async (
    region: string | null | undefined,
    transitionGen?: number,
  ) => {
    const layer = adminBordersLayerRef.current;
    if (!layer) return;
    const isStale = () => transitionGen != null && transitionGen !== regionTransitionGenRef.current;
    if (isStale()) return;

    const geo = peekAdminBoundaries();
    const shapeGroup = COUNTRY_SHAPE_GROUP[selectedCountryRef.current || 'uz'] || 'UZB';
    const soato = String(region || '').trim() || 'all';
    const showAll = soato === 'all';

    const [Graphic] = await loadArcGISJSAPIModules(['esri/Graphic']) as [any];
    const geoms = geo ? await getBorderGeometries(geo, shapeGroup) : [];
    if (isStale()) return;

    const pending: any[] = [];
    let selected: BorderGraphicCache | null = null;
    for (const item of geoms) {
      if (!showAll && item.soato === soato) selected = item;
      pending.push(new Graphic({
        geometry: item.geometry,
        symbol: makeOutlineSymbol(1.5, showAll ? 0.9 : 0.55),
        attributes: { region_soato: item.soato },
      }));
    }
    if (selected) {
      pending.push(new Graphic({
        geometry: selected.geometry,
        symbol: makeOutlineSymbol(2.5, 1),
        attributes: { region_soato: selected.soato },
      }));
    }

    layer.removeAll();
    layer.visible = true;
    if (pending.length) layer.addMany(pending);

    try {
      const map = mapRef_internal.current;
      if (map) map.reorder(layer, map.layers.length - 1);
    } catch {
      // ignore
    }
  };

  const syncAllAdminBorders = (
    region: string | null | undefined,
    transitionGen?: number,
  ) => {
    void syncAdminBorders(region, transitionGen);
  };

  const cancelPendingTemperatureRequest = () => {
    hoverReqSeqRef.current += 1;

    if (temperatureDebounceTimerRef.current) {
      clearTimeout(temperatureDebounceTimerRef.current);
      temperatureDebounceTimerRef.current = null;
    }

    if (temperatureAbortControllerRef.current) {
      temperatureAbortControllerRef.current.abort();
      temperatureAbortControllerRef.current = null;
    }
  };

  const clearMapHoverState = () => {
    cancelPendingTemperatureRequest();
    cancelPendingGasRequest();
    lastTemperatureCoordRef.current = null;
    onMapClickRef.current?.({
      temperature: undefined,
      windSpeed: undefined,
      gasValue: undefined,
      gasParameter: undefined,
    } as MapInfo);
  };

  const cancelOverlayViewportWork = () => {
    if (overlayViewportTimerRef.current) {
      clearTimeout(overlayViewportTimerRef.current);
      overlayViewportTimerRef.current = null;
    }
    (Object.keys(overlayViewportGenRef.current) as OverlayLayerKey[]).forEach((key) => {
      overlayViewportGenRef.current[key] = (overlayViewportGenRef.current[key] || 0) + 1;
    });
  };

  const requestTemperatureDebounced = (longitude: number, latitude: number) => {
    cancelPendingTemperatureRequest();

    const mySeq = hoverReqSeqRef.current;
    const isStale = () => mySeq !== hoverReqSeqRef.current;

    const lastCoord = lastTemperatureCoordRef.current;
    if (lastCoord) {
      const distance = Math.hypot(longitude - lastCoord.lon, latitude - lastCoord.lat);
      if (distance < MIN_DISTANCE_DEG) return;
    }

    temperatureDebounceTimerRef.current = window.setTimeout(async () => {
      temperatureDebounceTimerRef.current = null;

      const abortController = new AbortController();
      temperatureAbortControllerRef.current = abortController;

      try {
        const temperatureImageServerUrl =
          TEMPERATURE_IMAGE_SERVER_URL;

        const currentDate = temperatureDateRef.current;
        const currentHour = temperatureHourRef.current;

        if (abortController.signal.aborted || isStale()) return;

        const temperatureSourcePromise = (async () => {
          if (currentDate && currentHour !== undefined) {
            try {
              const { source } = await getTemperatureRasterName(
                temperatureImageServerUrl,
                currentDate,
                currentHour
              );
              return source;
            } catch {
              return undefined;
            }
          }
          return undefined;
        })();

        const temperature = await identifyTemperatureDebounced(
          temperatureImageServerUrl,
          { longitude, latitude },
          currentDate,
          currentHour
        );

        const temperatureSource = await temperatureSourcePromise;

        if (abortController.signal.aborted || isStale()) return;

        lastTemperatureCoordRef.current = { lon: longitude, lat: latitude };

        // ветер
        let windSpeed: number | null = null;
        let windSource: 'old' | 'GFS' | undefined = undefined;

        const currentWindDate = windDateRef.current;
        const currentWindHour = windHourRef.current;
        const currentWindHeight = windHeightRef.current;

        if (currentWindDate && currentWindHour !== undefined) {
          try {
            const windImageServerUrl =
              WIND_IMAGE_SERVER_URL;

            const windSourcePromise = (async () => {
              try {
                const windRasterPair = await getWindRasterPair(
                  windImageServerUrl,
                  currentWindDate,
                  currentWindHour,
                  currentWindHeight
                );
                return windRasterPair ? windRasterPair.format : undefined;
              } catch {
                return undefined;
              }
            })();

            windSpeed = await identifyWindSpeed(
              windImageServerUrl,
              { longitude, latitude },
              currentWindDate,
              currentWindHour,
              abortController.signal,
              currentWindHeight
            );

            windSource = await windSourcePromise;
          } catch {
            // ignore
          }
        }

        if (abortController.signal.aborted || isStale()) return;

        // газ
        let gasValue: number | null = null;
        const currentGasImageServerUrl = imageServerUrlRef.current;
        const currentGasParameter = selectedParameterRef.current;
        const currentGasDate = selectedDateRef.current;

        if (currentGasImageServerUrl && currentGasParameter && currentGasDate) {
          try {
            gasValue = await identifyGasDebounced(
              currentGasImageServerUrl,
              currentGasParameter,
              { longitude, latitude },
              currentGasDate
            );
          } catch {
            // ignore
          }
        }

        if (abortController.signal.aborted || isStale()) return;

        if (onMapClickRef.current) {
          const upd: Partial<MapInfo> = {};

          if (temperature !== null && temperature !== undefined) upd.temperature = temperature;
          if (windSpeed !== null && !isNaN(windSpeed) && windSpeed >= 0) upd.windSpeed = windSpeed;

          if (gasValue !== null && gasValue !== undefined && !isNaN(gasValue) && isFinite(gasValue)) {
            upd.gasValue = gasValue;
            upd.gasParameter = currentGasParameter || undefined;
          }

          if (temperatureSource !== undefined) upd.temperatureSource = temperatureSource;
          if (windSource !== undefined) upd.windSource = windSource;

          onMapClickRef.current(upd as MapInfo);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
      } finally {
        if (temperatureAbortControllerRef.current === abortController) {
          temperatureAbortControllerRef.current = null;
        }
      }
    }, DEBOUNCE_DELAY);
  };

  /** Границы вилоятов: токен EXB-сессии может появиться не сразу — несколько попыток */
  useEffect(() => {
    if (!allowed || adminGeo) return;
    let alive = true;
    const timers: number[] = [];
    const RETRY_DELAYS_MS = [0, 2000, 5000, 10000, 20000];

    const attempt = (i: number) => {
      void loadAdminBoundaries().then((geo) => {
        if (!alive) return;
        if (geo) {
          setAdminGeo(geo);
          return;
        }
        if (i + 1 < RETRY_DELAYS_MS.length) {
          timers.push(window.setTimeout(() => attempt(i + 1), RETRY_DELAYS_MS[i + 1]));
        }
      });
    };
    attempt(0);

    return () => {
      alive = false;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [allowed,adminGeo]);

  /** Данные границ пришли после старта карты — дорисовать обводки */
  useEffect(() => {
    if (!adminGeo || !mapReady) return;
    syncAllAdminBorders(selectedRegionRef.current);
  }, [adminGeo, mapReady]);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onEmitRasterSelectedRef.current = onEmitRasterSelected;
    onOverlayFeatureSelectedRef.current = onOverlayFeatureSelected;
    onOverlayFeaturesChangeRef.current = onOverlayFeaturesChange;
  }, [onEmitRasterSelected, onOverlayFeatureSelected, onOverlayFeaturesChange]);

  const resetViewConstraints = (view: __esri.MapView) => {
    const maxZoom = MAX_MAP_ZOOM;
    view.constraints = { lods: view.constraints.lods, minZoom: viewportFloor(mapRef.current), maxZoom, snapToZoom: false } as any;
    regionZoomFloorAppliedRef.current = null;
  };

  /** Снять маску/lock предыдущего региона до старта нового перехода */
  const detachPreviousRegion = (view: __esri.MapView, nextRegion: string) => {
    regionPolygonRef.current = null;
    const toAll = !nextRegion || nextRegion === 'all';
    // регион → регион: старую маску заменит новая (renderRegionMask), без «пустого» кадра
    if (toAll) maskLayerRef.current?.removeAll();
    resetViewConstraints(view);
    syncAllAdminBorders(toAll ? 'all' : nextRegion);
  };

  const flyToRegionExtent = async (
    view: __esri.MapView,
    polygon: __esri.Polygon,
    opts?: { duration?: number; isStale?: () => boolean },
  ) => {
    if (opts?.isStale?.()) return;

    const wrapper = getMapPaddingContainer(view);
    const padding = measureRegionFitPadding(wrapper);
    const margin = 1.12;

    regionFrameRef.current = {
      padding: { ...padding },
      margin,
    };

    view.padding = padding;
    const gasActive = Boolean(selectedParameterRef.current) && !methaneModeRef.current;
    // Чуть медленнее и плавнее, без старых 900ms+лаги
    const duration = opts?.duration ?? (gasActive ? 580 : 680);

    try {
      (view as any).animation?.stop?.();
    } catch {
      // ignore
    }

    await view.goTo(polygon.extent.expand(margin), {
      duration,
      easing: 'cubic-in-out',
      animate: duration > 0,
      animationMode: duration > 0 ? 'always' : undefined,
      padding,
    } as any);

    if (!opts?.isStale?.()) captureRegionViewLock(view);
  };

  useEffect(() => {
    if (!viewRef.current || !isInitializedRef.current || !entranceComplete) return;

    const isFirstLoad = prevSelectedRegionRef.current === null;
    const isRegionChanged = prevSelectedRegionRef.current !== selectedRegion && !isFirstLoad;
    const isCountryChanged = prevSelectedCountryRef.current !== selectedCountry;
    // Переход к текущему региону не завершён: прервался перезапуском эффекта
    // или границы ещё не пришли с сервера — повторить
    const notApplied = !isFirstLoad
      && appliedRegionKeyRef.current !== `${selectedCountry}|${selectedRegion}`;

    if (!isFirstLoad && !isRegionChanged && !isCountryChanged && !notApplied) return;

    const currentRegion = selectedRegion;
    const currentCountry = selectedCountry;

    prevSelectedRegionRef.current = currentRegion;
    prevSelectedCountryRef.current = currentCountry;

    // Первый запуск только для «Все области» — entrance уже сделал zoom страны
    if (isFirstLoad && currentRegion === 'all') {
      appliedRegionKeyRef.current = `${currentCountry}|all`;
      return;
    }
    appliedRegionKeyRef.current = null;
    const markApplied = () => {
      if (!isStale()) appliedRegionKeyRef.current = `${currentCountry}|${currentRegion}`;
    };

    const gen = ++regionTransitionGenRef.current;
    const isStale = () => gen !== regionTransitionGenRef.current;

    const applyRegionTransition = async () => {
      const view = viewRef.current;
      if (!view || isStale()) return;

      clearMapHoverState();
      cancelOverlayViewportWork();
      cancelPendingCountryView();

      if (currentRegion !== 'all') {
        cancelPendingRegionView();
      }

      detachPreviousRegion(view, currentRegion);

      if (currentRegion === 'all') {
        regionViewLockRef.current = null;
        regionFrameRef.current = null;
        regionMinZoomRef.current = null;
        clearRegionViewEnforceTimers();
        regionTransitionInProgressRef.current = true;

        try {
          (view as any).animation?.stop?.();
        } catch {
          // ignore
        }

        const wrapper =
          getMapPaddingContainer(view)
          ?? (view.container?.closest('.map-container-wrapper') as HTMLElement | null);

        // Контуры всех вилоятов — как в оригинале, вместе с zoom-out
        void syncAllAdminBorders('all', gen);

        // Плавный zoom-out без waitForStableUiPadding (он давал рывок в конце)
        try {
          await flyToCountryOverviewFast(view, currentCountry, wrapper, {
            duration: 720,
            easing: 'cubic-in-out',
          });
        } catch {
          // ignore
        } finally {
          markApplied();
          if (!isStale()) regionTransitionInProgressRef.current = false;
        }

        if (isStale()) return;

        if (
          !emitInitializedRef.current &&
          mapRef_internal.current &&
          methaneModeRef.current
        ) {
          void (async () => {
            try {
              const emitLayer = await initEmitLayerAndZoom(view, mapRef_internal.current!);
              if (isStale()) return;
              emitLayerRef.current = emitLayer;
              emitInitializedRef.current = true;
            } catch {
              // ignore
            }
          })();
        }
        return;
      }

      clearRegionViewEnforceTimers();
      regionTransitionInProgressRef.current = true;
      regionViewLockRef.current = null;
      regionMinZoomRef.current = null;

      const cacheKey = `${currentCountry}|${currentRegion}`;
      let polygon = regionPolygonCache.get(cacheKey) ?? null;
      if (!polygon) {
        polygon = await getCachedRegionPolygon(currentCountry, currentRegion, adminGeo);
      }
      if (isStale() || !polygon?.extent) {
        // границ региона нет — не оставлять маску предыдущего
        if (!isStale()) maskLayerRef.current?.removeAll();
        regionTransitionInProgressRef.current = false;
        return;
      }

      regionPolygonRef.current = polygon;
      // Маска и обводка — сразу, до полёта камеры (маска строится мгновенно, без difference).
      // Сбой отрисовки не должен блокировать полёт к региону.
      try {
        await Promise.all([
          renderRegionMask(polygon, 0.3, gen, cacheKey),
          syncAdminBorders(currentRegion, gen),
        ]);
      } catch (err) {
        console.warn('[useMap] region mask/borders failed', currentRegion, err);
      }
      if (isStale()) {
        regionTransitionInProgressRef.current = false;
        return;
      }
      try {
        await flyToRegionExtent(view, polygon, { isStale });
        if (!isStale()) captureRegionViewLock(view);
      } catch {
        if (isStale()) {
          regionTransitionInProgressRef.current = false;
          return;
        }
        try {
          const wrapper = getMapPaddingContainer(view);
          const padding = measureRegionFitPadding(wrapper);
          const margin = 1.12;
          regionFrameRef.current = { padding: { ...padding }, margin };
          view.padding = padding;
          await view.goTo(polygon.extent.expand(margin), {
            duration: 500,
            easing: 'cubic-in-out',
            padding,
          } as any);
          captureRegionViewLock(view);
        } catch {
          // ignore
        }
      }

      if (isStale()) {
        regionTransitionInProgressRef.current = false;
        return;
      }

      regionTransitionInProgressRef.current = false;
      markApplied();

      if (isStale()) return;

      if (lockedRegionRef.current && polygon.extent) {
        const maxZoom = MAX_MAP_ZOOM;
        regionMinZoomRef.current = Math.max(5, Math.floor(view.zoom ?? 7) - 1);
        view.constraints = {
          lods: view.constraints.lods,
          minZoom: regionMinZoomRef.current,
          maxZoom,
          snapToZoom: false,
          geometry: polygon.extent.expand(1.3),
        } as any;
      }
    };

    void applyRegionTransition();

    return () => {
      regionTransitionGenRef.current += 1;
      regionTransitionInProgressRef.current = false;
    };
  }, [selectedRegion, selectedCountry, adminGeo, mapReady, entranceComplete]);

  /** Газ выбран / снят, режим метана — включить или снять предел отдаления региона */
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !mapReady) return;
    applyRegionZoomFloor(view, { parameter: selectedParameter, methane: methaneMode });
  }, [selectedParameter, methaneMode, mapReady, entranceComplete]);

  /** Смена газа/даты — кадр региона не меняем */
  useEffect(() => {
    if (!viewRef.current || !isInitializedRef.current || !entranceComplete) return;
    const region = selectedRegionRef.current;
    if (!region || region === 'all') return;
    if (!regionViewLockRef.current || methaneMode || !selectedParameter) return;

    const view = viewRef.current;
    enforceRegionFrame(view);

    return () => {
      clearRegionViewEnforceTimers();
    };
  }, [selectedParameter, imageServerUrl, satelliteType, selectedDate, methaneMode, entranceComplete, mapReady]);

  /** resize / iPad / поворот — debounced refit между шапкой и таймлайном */
  useEffect(() => {
    if (!mapReady || !viewRef.current) return;

    const schedule = () => {
      if (selectedRegionRef.current !== 'all') return;
      const view = viewRef.current;
      if (!view) return;
      const wrapper = view.container?.closest('.map-container-wrapper') as HTMLElement | null;
      scheduleEnsureCountryView(view, selectedCountryRef.current, wrapper, {
        animate: true,
        duration: 450,
        delayMs: 300,
      });
    };

    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    return () => {
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
    };
  }, [mapReady]);

  useEffect(() => {
    if (!allowed || !mapRef.current || isInitializedRef.current) return;
    let disposed = false;
    let layoutObserver: ResizeObserver | undefined;
    if (viewRef.current) return;
    setStartupFailed(false);
    const startupTimeout = window.setTimeout(() => {
      if (!disposed && !isInitializedRef.current) setStartupFailed(true);
    }, 30000);
    const failed = (error: unknown) => {
      if (disposed) return;
      console.error('[Air Monitoring] MapView', error);
      if (!isInitializedRef.current) setStartupFailed(true);
    };

    prevImageServerUrlRef.current = imageServerUrl;
    prevSelectedDateRef.current = selectedDate;
    prevSelectedParameterRef.current = selectedParameter;
    prevSatelliteTypeRef.current = satelliteType;

    imageServerUrlRef.current = imageServerUrl;
    selectedDateRef.current = selectedDate;
    selectedParameterRef.current = selectedParameter;

    let view: __esri.MapView | null = null;

    const initMap = async () => {
      try {
        const [Map, MapView, ImageryLayer, TileInfo] = await loadArcGISJSAPIModules([
          'esri/Map',
          'esri/views/MapView',
          'esri/layers/ImageryLayer',
          'esri/layers/support/TileInfo',
        ]);

        if (disposed) return;
        const map = new Map({ basemap: 'hybrid', ground: 'world-elevation' });
        mapRef_internal.current = map;

        // Hybrid тянет Esri reference (чужие админграницы) — они не совпадают с нашими.
        // Прячем reference: остаётся только контур из Uzbekistan_and_Oman_contour.
        void Promise.resolve(map.basemap?.when?.()).then(() => {
          try {
            const refs = (map.basemap as any)?.referenceLayers;
            if (refs?.forEach) {
              refs.forEach((layer: any) => { layer.visible = false; });
            } else if (refs?.toArray) {
              refs.toArray().forEach((layer: any) => { layer.visible = false; });
            }
          } catch {
            // ignore
          }
        });

        // Maxar — один рабочий ImageServer (кнопка MX)
        try {
          const maxarUrl =
            MAXAR_IMAGE_SERVER_URL;
          const maxarLayer = new ImageryLayer({
            url: maxarUrl,
            opacity: maxarOpacity / 100,
            title: 'Maxar Basemap',
            visible: false,
            blendMode: 'normal',
          });
          (maxarLayer as any)._cartoId = 'maxar';
          map.add(maxarLayer, 0);
          maxarBasemapLayerRef.current = [maxarLayer];
        } catch {
          // ignore
        }

        // Main ImageryLayer — только если уже есть валидная дата (иначе пустой mosaic)
        if (imageServerUrl && selectedParameter && selectedDate) {
          try {
            let imageryLayer: __esri.ImageryLayer;

            const [MosaicRule] = await loadArcGISJSAPIModules([
              'esri/layers/support/MosaicRule',
            ]);

            const mosaicRule = await buildGasMosaicRule(
              MosaicRule,
              imageServerUrl,
              selectedParameter,
              selectedDate
            );

            if (mosaicRule) {
            if (satelliteType === 'type2') {
              // ADS
              const rasterFunction = await createRasterFunctionForADS(selectedParameter);

              imageryLayer = new ImageryLayer({
                url: imageServerUrl,
                opacity: opacity ?? 1.0,
                title: 'Atmosphere Gas Layer (ADS)',
                visible: true,
                blendMode: 'normal',
                rasterFunction,
                mosaicRule,
                format: 'png32'
              });
            } else {
              // Fixed breaks Remap+Colormap (fallback Stretch min-max)
              const rasterFunction = await createRasterFunctionForS5(selectedParameter);

              imageryLayer = new ImageryLayer({
                url: imageServerUrl,
                opacity: opacity ?? 1.0,
                title: 'Atmosphere Gas Layer (S5)',
                visible: true,
                blendMode: 'normal',
                rasterFunction,
                mosaicRule,
                format: 'png32'
              });
            }

            const mainLayerIndex = maxarBasemapLayerRef.current ? 1 : 0;
            map.add(imageryLayer, mainLayerIndex);

            imageryLayerRef.current = imageryLayer;
            prevImageServerUrlRef.current = imageServerUrl;
            prevSelectedDateRef.current = selectedDate;
            prevSelectedParameterRef.current = selectedParameter;
            prevBaseColorRef.current = baseColor;

            setImageryLoadingSmooth(true);

            imageryLayer.when(() => {
              if (imageryLayer) {
                // Don't show gas layer if methane mode is currently active
                imageryLayer.visible = !methaneModeRef.current;
                imageryLayer.opacity = opacity ?? 1.0;
              }
              // Лоадер снимет attach (ждёт view) или safety-timeout
              if (viewRef.current) {
                attachImageryLayerInitialLoad(imageryLayerRef.current);
              }
            }).catch(() => {
              setImageryLoadingSmooth(false);
            });
            }
          } catch {
            setImageryLoadingSmooth(false);
          }
        }

        // Temperature layer (hidden)
        try {
          const temperatureImageServerUrl =
            TEMPERATURE_IMAGE_SERVER_URL;

          // Не блокируем первый рендер газа — кеш температуры греем чуть позже
          setTimeout(() => {
            preloadRasterIdCache(temperatureImageServerUrl).catch(() => { });
          }, 3000);

          // Resolve the hidden temperature mosaic after MapView is ready.
          const temperatureLayer = new ImageryLayer({
            url: temperatureImageServerUrl,
            opacity: 0,
            title: 'Temperature 2025',
            visible: false,
            blendMode: 'normal',
          });

          map.add(temperatureLayer);
          temperatureLayerRef.current = temperatureLayer;
        } catch {
          // ignore
        }

        // Mask layer
        const [GraphicsLayer] = await loadArcGISJSAPIModules([
          'esri/layers/GraphicsLayer',
        ]);

        const maskLayer = new GraphicsLayer({
          opacity: 1.0,
          visible: true,
          title: 'Region Mask'
        });

        map.add(maskLayer);
        maskLayerRef.current = maskLayer;

        // Обводки вилоятов (Uzbekistan_and_Oman_contour) — рисует syncAdminBorders
        const adminBorders = new GraphicsLayer({
          opacity: 1,
          visible: true,
          listMode: 'hide',
          title: 'Admin Borders',
        });
        map.add(adminBorders);
        adminBordersLayerRef.current = adminBorders;
        void syncAdminBorders(selectedRegion);

        const COUNTRY_CENTERS: Record<string, [number, number]> = {
          uz: [64.5, 41.5],
          ae: [54.0, 24.0],
          om: [56.0, 21.0]
        };

        const initialCenter = COUNTRY_CENTERS[selectedCountry] || COUNTRY_CENTERS.uz;
        const initialZoom = 3.35;

        if (disposed) { map.destroy(); return; }
        view = new MapView({
          container: mapRef.current!,
          map,
          center: initialCenter,
          zoom: initialZoom,
          // Keep Web Mercator zoom levels available while the basemap is loading.
          constraints: {
            lods: TileInfo.create({ size: 256, numLODs: 24 }).lods,
            minZoom: 2, maxZoom: MAX_MAP_ZOOM, snapToZoom: false,
          },
          ui: { components: [] },
          // контур выбранного объекта оверлея (теплицы и др.)
          highlightOptions: { color: [255, 214, 10, 1], haloOpacity: 1, fillOpacity: 0.25 },
        });

        view.when(async () => {
          if (disposed) return;
          window.clearTimeout(startupTimeout);
          setStartupFailed(false);
          viewRef.current = view;
          isInitializedRef.current = true;
          setMapReady(true);
          void ensureMaskModules();
          void ensureImageryLayerModules();
          void createRasterFunctionForS5(selectedParameterRef.current);

          if (imageryLayerRef.current) attachImageryLayerInitialLoad(imageryLayerRef.current);

          // snapToZoom: false — иначе зум «прыгает» по целым уровням
          view.constraints.minZoom = viewportFloor(mapRef.current);

          const applyMapPadding = () => {
            const region = selectedRegionRef.current;
            const lock = regionViewLockRef.current;
            if (region && region !== 'all' && region !== '' && region !== '0' && lock) {
              view.padding = lock.padding;
              return lock.padding;
            }
            const wrapper = mapRef.current?.closest('.map-container-wrapper') as HTMLElement | null;
            const padding = measureMapUiPadding(wrapper);
            view.padding = padding;
            return padding;
          };

          applyMapPadding();

          layoutObserver = new ResizeObserver(() => {
            if (disposed || !view || view.destroyed) return;
            if (!lockedRegionRef.current) {
              const min = Math.max(viewportFloor(mapRef.current), regionZoomFloorAppliedRef.current ?? 0);
              if (view.constraints.minZoom !== min) view.constraints.minZoom = min;
              if (view.zoom < min && !view.animation) view.zoom = min;
            }
            const region = selectedRegionRef.current;
            if (region && region !== 'all' && region !== '' && region !== '0') {
              if (shouldPreserveRegionViewOnGas()) {
                applyRegionViewpointRef.current(view);
              } else if (regionFrameRef.current) {
                view.padding = regionFrameRef.current.padding;
              }
              return;
            }
            applyMapPadding();
            // Не мешаем entrance и не дёргаем кадр сразу после посадки
            if (!entrancePlayedRef.current) return;
            if (Date.now() < entranceLockUntilRef.current) return;
            scheduleEnsureCountryView(view, selectedCountryRef.current,
              mapRef.current?.closest('.map-container-wrapper') as HTMLElement | null,
              { animate: true, duration: 450, delayMs: 400 },
            );
          });
          const wrapperEl = mapRef.current?.closest('.map-container-wrapper') as HTMLElement | null;
          if (wrapperEl) layoutObserver.observe(wrapperEl);

          // ── Плавный вход: zoom-in на страну ──
          if (!entrancePlayedRef.current) {
            try {
              setMapEntrance(true);
              const countryCode = selectedCountryRef.current || selectedCountry;
              if (selectedRegion === 'all') {
                maskLayerRef.current?.removeAll();
                syncAllAdminBorders('all');
                await playCountryEntranceZoom(view, countryCode, wrapperEl);
              } else {
                syncAllAdminBorders(selectedRegion);
              }
            } catch {
              try {
                await ensureCountryEntryView(view, selectedCountryRef.current || 'uz', wrapperEl, {
                  animate: false,
                  duration: 0,
                });
              } catch {
                // ignore
              }
            } finally {
              entrancePlayedRef.current = true;
              entranceLockUntilRef.current = Date.now() + 3500;
              setMapEntrance(false);
              setEntranceComplete(true);
            }
          } else {
            entrancePlayedRef.current = true;
            setMapEntrance(false);
            setEntranceComplete(true);
          }

          // Canvas smoothing
          view.when(() => {
            const setupCanvasSmoothing = () => {
              const canvasElements = view.container.querySelectorAll('canvas');
              canvasElements.forEach((canvas: HTMLCanvasElement) => {
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.imageSmoothingEnabled = true;
                  ctx.imageSmoothingQuality = 'high';
                }
              });
            };

            setupCanvasSmoothing();
            view.watch('updating', (updating: boolean) => {
              if (!updating) setTimeout(setupCanvasSmoothing, 100);
            });
          });

          let regionClickSeq = 0;
          view.on('click', async (event) => {
            const clickSeq = ++regionClickSeq;
            const clickCountry = selectedCountryRef.current || 'uz';
            const clickRegion = selectedRegionRef.current;

            // ── Справочные оверлеи: popup + zoom + sync таблицы (как EMIT) ──
            if (!methaneModeRef.current) {
              try {
                const markerSet = new Set(
                  Object.values(overlayMarkersRef.current).filter(Boolean),
                );
                const polySet = new Set(
                  Object.values(overlayLayersRef.current).filter(Boolean),
                );
                if (markerSet.size + polySet.size > 0) {
                  // Без узкого include — круги над полигонами надёжнее попадают в hit
                  const hit = await view.hitTest(event);
                  const hitGraphic: any = (hit?.results || [])
                    .map((r: any) => r?.graphic)
                    .find((g: any) => g && (markerSet.has(g.layer) || polySet.has(g.layer)))
                    || await pickMapImageOverlay(view, event.mapPoint, [...polySet]);
                  if (hitGraphic) {
                    const attrs = hitGraphic.attributes || {};
                    const oid = getOverlayObjectId(attrs, 0);
                    const layerKey = (
                      (hitGraphic.layer as any)?.__overlayKey
                      || (hitGraphic.layer as any)?.__overlayParentKey
                    ) as OverlayLayerKey | undefined;

                    // Повторный клик по тому же объекту → zoom-out на регион
                    if (overlayMapFocusOidRef.current === oid && oid) {
                      overlayMapFocusOidRef.current = null;
                      onOverlayFeatureSelectedRef.current?.(null);
                      closeCustomOverlayPopup();
                      clearOverlayHighlight();
                      try {
                        await goToOverlayOverview(view, selectedRegionRef.current ?? selectedRegion);
                      } catch { /* ignore */ }
                      return;
                    }

                    overlayMapFocusOidRef.current = oid;
                    onOverlayFeatureSelectedRef.current?.(oid);

                    // Для круга (Point) берём полигон того же OID — зум на реальный объект
                    let goGeom = hitGraphic.geometry;
                    const polyG = layerKey && oid
                      ? overlayGraphicByOidRef.current[layerKey]?.get(oid)
                      : null;
                    if (polyG?.geometry?.rings || polyG?.geometry?.extent) {
                      goGeom = polyG.geometry;
                    }

                    // Подсветка сразу — до полёта видно, какой объект нажат
                    const hitLayer: any = hitGraphic.layer;
                    const isFeatureLayer = hitLayer?.type === 'feature';
                    if (isFeatureLayer) {
                      void highlightOverlayFeature(view, hitLayer, oid);
                      const exact = await queryOverlayFeatureGeometry(hitLayer, oid, view.spatialReference);
                      if (exact) goGeom = exact;
                    } else if (hitLayer?.__overlayLoadMode === 'mapImage') {
                      // геометрия уже точная — из запроса к серверу
                      void highlightOverlayFeature(view, hitLayer, hitGraphic);
                    } else if (polyG && layerKey) {
                      void highlightOverlayFeature(view, overlayLayersRef.current[layerKey], polyG);
                    } else {
                      void highlightOverlayFeature(view, hitLayer, hitGraphic);
                    }

                    let accent = '#6E7C87';
                    if (layerKey && OVERLAY_LAYER_BY_KEY[layerKey]) {
                      accent = OVERLAY_LAYER_BY_KEY[layerKey].accent || accent;
                    } else {
                      for (const [k, lyr] of Object.entries(overlayLayersRef.current)) {
                        if (lyr === hitGraphic.layer) {
                          accent = OVERLAY_LAYER_BY_KEY[k as OverlayLayerKey]?.accent || accent;
                          break;
                        }
                      }
                    }

                    const showPopup = !layerKey || OVERLAY_LAYER_BY_KEY[layerKey]?.popup !== false;
                    if (!showPopup) closeCustomOverlayPopup();

                    if (goGeom) {
                      try {
                        await goToOverlayGeometry(view, goGeom, {
                          padding: { top: 48, right: 48, bottom: 100, left: 56 },
                        });
                      } catch { /* ignore */ }
                    } else {
                      for (const rows of Object.values(overlayRecordsRef.current)) {
                        const row = rows?.find((r) => r.objectId === oid);
                        if (row && hasValidOverlayExtent(row.xmin, row.ymin, row.xmax, row.ymax)) {
                          const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];
                          const wkid = overlayExtentWkid(row.xmin, row.xmax);
                          const extent = new Extent({
                            xmin: row.xmin, ymin: row.ymin,
                            xmax: row.xmax, ymax: row.ymax,
                            spatialReference: { wkid },
                          });
                          await goToOverlayGeometry(view, extent, {
                            duration: 950,
                            padding: { top: 48, right: 48, bottom: 100, left: 56 },
                          });
                          break;
                        }
                      }
                    }

                    if (showPopup) {
                      injectOverlayPopupStyles();
                      const title = layerKey
                        ? (OVERLAY_LAYER_BY_KEY[layerKey]?.titleFallback || hitGraphic.layer?.title || 'Слой')
                        : (hitGraphic.layer?.title || 'Слой');
                      openCustomOverlayPopup(
                        view,
                        event.mapPoint,
                        buildOverlayPopupContent(title, attrs, view, accent),
                      );
                    }
                    return;
                  }
                }
                overlayMapFocusOidRef.current = null;
                closeCustomOverlayPopup();
                clearOverlayHighlight();
                onOverlayFeatureSelectedRef.current?.(null);
              } catch { /* ignore */ }
            }

            // ── EMIT: клик по карте в methane mode ──────────────────────────
            if (methaneModeRef.current) {
              let foundGraphic: any = null;

              // 1. hitTest — ищем клик точно по polygonLayer / markersLayer
              try {
                const polygonLayer = emitPolygonLayerRef.current;
                const markersLayer = emitMarkersLayerRef.current;
                const layersToTest = [polygonLayer, markersLayer].filter(Boolean);
                if (layersToTest.length > 0) {
                  const hit = await view.hitTest(event, { include: layersToTest });
                  const hitResult = hit?.results?.[0] as any;
                  if (hitResult?.graphic?.attributes) {
                    foundGraphic = hitResult.graphic;
                  }
                }
              } catch { /* ignore */ }

              // 2. Fallback: hitTest промахнулся — ищем ближайший маркер по экрану
              if (!foundGraphic) {
                const ml = emitMarkersLayerRef.current;
                if (ml) {
                  const clickScreen = view.toScreen(event.mapPoint);
                  let best: any = null;
                  let bestDist = Infinity;
                  (ml.graphics as any).forEach((g: any) => {
                    if (!g.geometry) return;
                    const s = view.toScreen(g.geometry);
                    const dx = s.x - clickScreen.x;
                    const dy = s.y - clickScreen.y;
                    const d = dx * dx + dy * dy;
                    if (d < bestDist) { bestDist = d; best = g; }
                  });
                  // Принимаем ближайший маркер если он в радиусе 20px на экране
                  if (best && Math.sqrt(bestDist) <= 20) foundGraphic = best;
                }
              }

              // 3 & 4. Lock-raster + zoom + popup + table sync
              // Helper: lock raster and zoom to its bbox
              const zoomToEmitRaster = async (oid: number, xmin: number, ymin: number, xmax: number, ymax: number) => {
                const emitLayer = emitLayerRef.current;
                if (!emitLayer) return;
                const [MosaicRule, Extent] = await loadArcGISJSAPIModules([
                  'esri/layers/support/MosaicRule',
                  'esri/geometry/Extent',
                ]);
                (emitLayer as any).mosaicRule = new MosaicRule({
                  method: 'lock-raster',
                  lockRasterIds: [oid],
                });
                (emitLayer as any).refresh?.();
                const w = xmax - xmin;
                const h = ymax - ymin;
                const pad = Math.max(Math.max(w, h) * 0.2, 0.0005);
                const extent = new Extent({
                  xmin: xmin - pad, ymin: ymin - pad,
                  xmax: xmax + pad, ymax: ymax + pad,
                  spatialReference: { wkid: 4326 },
                });
                await view.goTo(extent, { duration: 1000, easing: 'ease-in-out' });
              };

              if (foundGraphic?.attributes) {
                // Клик попал на graphic (marker/polygon) — OBJECTID уже есть в attributes,
                // bbox и нормализованные поля берём из кэша таблицы (работает при любом зуме)
                const oid: number = foundGraphic.attributes.OBJECTID ?? foundGraphic.attributes.objectid ?? foundGraphic.attributes.objectId;
                if (oid != null) {
                  const targetPt = (foundGraphic.geometry?.type === 'point')
                    ? foundGraphic.geometry
                    : event.mapPoint;
                  onEmitRasterSelectedRef.current?.(oid);
                  try {
                    const rows = await fetchMethaneRasters();
                    const row = rows.find(r => r.objectId === oid);
                    if (row) {
                      await zoomToEmitRaster(oid, row.xmin, row.ymin, row.xmax, row.ymax);
                    }
                    // Попап открываем ПОСЛЕ zoom — иначе view.goTo() закроет его автоматически
                    const el = buildEmitPopupContent(row ?? foundGraphic.attributes, view);
                    (view as any).popup?.open({ location: targetPt, content: el, title: null });
                  } catch { /* ignore */ }
                }
              } else {
                // Клик прямо по пикселям ImageryLayer — fallback через queryRasters
                const emitLayer = emitLayerRef.current;
                if (emitLayer) {
                  try {
                    const qr = await (emitLayer as any).queryRasters({
                      geometry: event.mapPoint,
                      outFields: ['OBJECTID'],
                      returnGeometry: true,
                      outSpatialReference: { wkid: 4326 },
                      spatialRelationship: 'intersects',
                    });
                    const feat = qr?.features?.[0];
                    const oid: number | null = feat
                      ? (feat.attributes.OBJECTID as number)
                      : null;
                    onEmitRasterSelectedRef.current?.(oid);
                    if (oid !== null) {
                      const rows = await fetchMethaneRasters();
                      const row = rows.find(r => r.objectId === oid);
                      if (row) {
                        await zoomToEmitRaster(oid, row.xmin, row.ymin, row.xmax, row.ymax);
                      } else {
                        const geomExt = feat?.geometry?.extent ?? feat?.geometry;
                        const xmin: number = geomExt?.xmin ?? event.mapPoint.longitude;
                        const ymin: number = geomExt?.ymin ?? event.mapPoint.latitude;
                        const xmax: number = geomExt?.xmax ?? event.mapPoint.longitude;
                        const ymax: number = geomExt?.ymax ?? event.mapPoint.latitude;
                        await zoomToEmitRaster(oid, xmin, ymin, xmax, ymax);
                      }
                      // Попап открываем ПОСЛЕ zoom — иначе view.goTo() закроет его автоматически
                      const popupAttrs = row ?? feat?.attributes ?? {};
                      const el = buildEmitPopupContent(popupAttrs, view);
                      (view as any).popup?.open({ location: event.mapPoint, content: el, title: null });
                    }
                  } catch { /* ignore */ }
                }
              }
              return;
            }
            // Like 3D: point-in-polygon on cached administrative boundaries.
            // Overlay / EMIT clicks retain priority; do not change existing symbols or mask.
            if (methaneModeRef.current || lockedRegionRef.current || !event.mapPoint) return;
            try {
              const geo = peekAdminBoundaries() || await loadAdminBoundaries();
              if (!geo) return;
              const group = COUNTRY_SHAPE_GROUP[clickCountry];
              if (!group) return;
              const rows = await getBorderGeometries(geo, group);
              if (clickSeq !== regionClickSeq || viewRef.current !== view ||
                  lockedRegionRef.current || methaneModeRef.current ||
                  clickCountry !== selectedCountryRef.current || clickRegion !== selectedRegionRef.current) return;
              const item = rows.find(row => row.geometry.extent?.contains(event.mapPoint) &&
                row.geometry.contains(event.mapPoint) && regionsData.some(r =>
                  r.countryId === clickCountry && r.region_soato === row.soato));
              if (item) onRegionSelectRef.current?.(item.soato);
            } catch { /* boundaries unavailable; keep current region */ }
          });

          const clearHoverState = () => {
            cancelPendingTemperatureRequest();
            cancelPendingGasRequest();

            if (onMapClickRef.current) {
              onMapClickRef.current({
                temperature: undefined,
                windSpeed: undefined,
                gasValue: undefined,
                gasParameter: undefined
              } as MapInfo);
            }
          };

          // pointer-move → debounced identify
          // Важно: ArcGIS view может продолжать слать pointer-move, даже когда курсор над DOM-оверлеями.
          // Фильтруем события по реальному top-element под курсором (elementFromPoint).
          const pointerMoveHandler = (event: __esri.ViewPointerMoveEvent) => {
            const mapEvent = event as any;

            try {
              const containerRect = view.container.getBoundingClientRect();
              const clientX = containerRect.left + (mapEvent.x ?? 0);
              const clientY = containerRect.top + (mapEvent.y ?? 0);
              const topEl = document.elementFromPoint(clientX, clientY);

              const surface = view.container.querySelector('.esri-view-surface') as HTMLElement | null;
              const isOverMapSurface =
                topEl instanceof Element &&
                (surface ? surface.contains(topEl) : view.container.contains(topEl));

              if (!isOverMapSurface) {
                clearHoverState();
                return;
              }
            } catch {
              // ignore and proceed
            }

            let longitude: number | null = null;
            let latitude: number | null = null;

            if (mapEvent.mapPoint) {
              longitude = mapEvent.mapPoint.longitude;
              latitude = mapEvent.mapPoint.latitude;
            } else if (mapEvent.x !== undefined && mapEvent.y !== undefined) {
              try {
                const screenPoint = { x: mapEvent.x, y: mapEvent.y };
                const mapPoint = view.toMap(screenPoint as any);
                if (mapPoint) {
                  longitude = mapPoint.longitude;
                  latitude = mapPoint.latitude;
                }
              } catch {
                return;
              }
            }

            if (longitude === null || latitude === null) return;

            requestTemperatureDebounced(longitude, latitude);
          };

          const pointerLeaveHandler = () => {
            clearHoverState();
          };

          view.on('pointer-move', pointerMoveHandler);
          view.on('pointer-leave', pointerLeaveHandler);

          // init mask — затемнение вне региона; границы — Uzbekistan_and_Oman_contour.
          // Если границы ещё не пришли — эффект региона повторит переход, когда появятся.
          const geoForCountry = peekAdminBoundaries();
          if (selectedRegion === 'all') {
            maskLayerRef.current?.removeAll();
            regionPolygonRef.current = null;
            syncAllAdminBorders('all');
          } else if (geoForCountry && maskLayerRef.current) {
            try {
              const feature = findRegionGeoFeature(geoForCountry, selectedRegion, selectedCountry);
              if (feature) {
                const polygon = await buildRegionPolygon(feature, geoForCountry);
                if (polygon) {
                  regionPolygonRef.current = polygon;
                  await renderRegionMask(polygon, 0.3);
                  syncAllAdminBorders(selectedRegion);
                }
              }
            } catch {
              // ignore
            }
          }
        }).catch(failed);
      } catch (error) {
        failed(error);
      }
    };

    initMap();

    return () => {
      disposed = true;
      window.clearTimeout(startupTimeout);
      layoutObserver?.disconnect();
      cancelPendingTemperatureRequest();
      cancelPendingGasRequest();
      clearLayerViewWatch();

      Object.values(overlayLayersRef.current).forEach((layer) => {
        try { layer?.destroy?.(); } catch { /* ignore */ }
      });
      overlayLayersRef.current = {};
      overlayRecordsRef.current = {};
      overlayGraphicByOidRef.current = {};
      try { overlayViewportWatchRef.current?.remove?.(); } catch { /* ignore */ }
      overlayViewportWatchRef.current = null;
      if (overlayViewportTimerRef.current) clearTimeout(overlayViewportTimerRef.current);
      closeCustomOverlayPopup();
      clearOverlayHighlight();

      if (view) {
        view.destroy();
        viewRef.current = null;
        isInitializedRef.current = false;
        setMapReady(false);
        setEntranceComplete(false);
        entrancePlayedRef.current = false;
        prevSelectedRegionRef.current = null;
        prevSelectedCountryRef.current = null;
        regionTransitionGenRef.current = 0;
      }
    };
  }, [allowed, attempt]);

  // refs for async usage
  useEffect(() => {
    imageServerUrlRef.current = imageServerUrl;
    selectedDateRef.current = selectedDate;
    selectedParameterRef.current = selectedParameter;
  }, [imageServerUrl, selectedDate, selectedParameter]);

  useEffect(() => {
    const layers = maxarBasemapLayerRef.current;
    if (!layers || !Array.isArray(layers)) return;
    layers.forEach((l: any) => {
      l.visible = !!maxarVisible;
      if (maxarVisible) {
        l.opacity = (maxarOpacity ?? 85) / 100;
        l.refresh?.();
      }
    });
  }, [maxarVisible, maxarOpacity, mapReady]);

  /** Фоновый прогрев ImageryLayer в пул — при смене даты только mosaic, без пересоздания */
  useEffect(() => {
    if (!mapReady || !selectedDate || !warmGasUrls?.length) return;
    if (!mapRef_internal.current || !isInitializedRef.current) return;

    let cancelled = false;

    const prewarm = async () => {
      const mods = await ensureImageryLayerModules();
      if (!mods || cancelled) return;

      const { ImageryLayer, MosaicRule } = mods;
      const activeUrl = normalizeImageServerUrl(imageryLayerRef.current?.url);

      // Смена даты: обновить mosaic у уже созданных слоёв (лёгкая операция)
      for (const { url, parameter } of warmGasUrls) {
        if (cancelled || !url || normalizeImageServerUrl(url) === activeUrl) continue;
        const layer = findPooledGasLayer(gasLayerPoolRef.current, url);
        if (!layer) continue;

        const syncRule = tryBuildGasMosaicRuleSync(
          MosaicRule,
          url,
          parameter,
          selectedDate,
        );
        if (syncRule) {
          layer.mosaicRule = syncRule;
          if (layer.visible && normalizeImageServerUrl(url) !== activeUrl) {
            (layer as any).refresh?.();
          }
          continue;
        }

        const mosaicRule = await buildGasMosaicRule(
          MosaicRule,
          url,
          parameter,
          selectedDate,
        );
        if (cancelled || !mosaicRule) continue;
        layer.mosaicRule = mosaicRule;
      }

      const gasLayerIndex = maxarBasemapLayerRef.current ? 1 : 0;

      const sorted = [...warmGasUrls].sort((a, b) => {
        const rank = (p: string) => (p === 'AERAI' ? 0 : p === 'O3' ? 1 : 2);
        return rank(a.parameter) - rank(b.parameter);
      });

      for (const { url, parameter } of sorted) {
        if (cancelled) return;
        if (!url || normalizeImageServerUrl(url) === activeUrl) continue;
        if (findPooledGasLayer(gasLayerPoolRef.current, url)) continue;

        const mosaicRule =
          tryBuildGasMosaicRuleSync(MosaicRule, url, parameter, selectedDate) ??
          (await buildGasMosaicRule(MosaicRule, url, parameter, selectedDate));
        if (cancelled || !mosaicRule) continue;

        const rasterFunction = await createRasterFunctionForS5(parameter);
        if (cancelled || !rasterFunction) continue;

        try {
          const layer = new ImageryLayer({
            url,
            opacity: opacityRef.current ?? opacity ?? 1.0,
            title: 'Atmosphere Gas Layer (S5)',
            visible: false,
            blendMode: 'normal',
            rasterFunction,
            mosaicRule,
            format: 'png32',
          });
          mapRef_internal.current!.add(layer, gasLayerIndex);
          putPooledGasLayer(gasLayerPoolRef.current, url, layer);

          void layer.load?.().catch(() => null);
        } catch {
          // ignore
        }
      }
    };

    const poolExists = gasLayerPoolRef.current.size > 0;
    const timer = setTimeout(() => { void prewarm(); }, poolExists ? 0 : 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mapReady, selectedDate, warmGasUrls, satelliteType]);

  // Update imagery layer when URL/date/parameter/satelliteType changes
  useEffect(() => {
    let isCancelled = false;

    // Газ снят — скрываем все слои
    if (!selectedParameter || !imageServerUrl) {
      hideAllGasLayersExcept(null);
      imageryLayerRef.current = null;
      prevSelectedParameterRef.current = selectedParameter;
      prevImageServerUrlRef.current = imageServerUrl;
      return () => { isCancelled = true; };
    }

    const urlChanged = prevImageServerUrlRef.current !== imageServerUrl;
    const dateChanged = prevSelectedDateRef.current !== selectedDate;
    const parameterChanged = prevSelectedParameterRef.current !== selectedParameter;
    const satelliteTypeChanged = prevSatelliteTypeRef.current !== satelliteType;

    if (!urlChanged && !dateChanged && !parameterChanged && !satelliteTypeChanged) return;

    // Ждём валидную дату (ensureGasDate) — иначе CH4 открывается пустым на «сегодня»
    if (!selectedDate) return;
    if (!mapRef_internal.current || !isInitializedRef.current) return;

    prevImageServerUrlRef.current = imageServerUrl;
    prevSelectedDateRef.current = selectedDate;
    prevSelectedParameterRef.current = selectedParameter;
    prevSatelliteTypeRef.current = satelliteType;

    imageServerUrlRef.current = imageServerUrl;
    selectedDateRef.current = selectedDate;
    selectedParameterRef.current = selectedParameter;

    const hideLayerKeepInPool = (layer: __esri.ImageryLayer | null) => {
      if (!layer?.url) return;
      layer.visible = false;
      layer.opacity = 0;
      const pool = gasLayerPoolRef.current;
      putPooledGasLayer(pool, layer.url, layer);
      // Не держим все 7 газов в памяти — вытесняем самые старые
      if (pool.size > 7) {
        const map = mapRef_internal.current;
        const oldestKey = pool.keys().next().value as string | undefined;
        if (oldestKey && oldestKey !== layer.url) {
          const old = pool.get(oldestKey);
          pool.delete(oldestKey);
          try {
            if (old && map) map.remove(old);
            old?.destroy?.();
          } catch {
            // ignore
          }
        }
      }
    };

    const clearGasPool = () => {
      const map = mapRef_internal.current;
      gasLayerPoolRef.current.forEach((layer) => {
        try {
          if (map) map.remove(layer);
          layer.destroy?.();
        } catch {
          // ignore
        }
      });
      gasLayerPoolRef.current.clear();
    };

    const updateImageryLayer = async () => {
      const switchGen = ++gasSwitchGenRef.current;
      const isStale = () => isCancelled || switchGen !== gasSwitchGenRef.current;

      const view = viewRef.current;
      if (view && shouldPreserveRegionViewOnGas()) {
        applyRegionViewpoint(view);
      }

      // Сразу гасим предыдущий газ — без наложения двух растров
      hideAllGasLayersExcept(null);

      try {
        const { ImageryLayer, MosaicRule } = await ensureImageryLayerModules();
        if (!ImageryLayer || !MosaicRule || isStale()) return;

        let existingLayer = imageryLayerRef.current;
        const targetOpacity = opacityRef.current ?? opacity ?? 1.0;
        const showBlockingLoader = !existingLayer && gasLayerPoolRef.current.size === 0;

        // if satelliteType changed -> recreate pool (RF / URL pattern меняется)
        if (satelliteTypeChanged) {
          if (existingLayer && mapRef_internal.current) {
            mapRef_internal.current.remove(existingLayer);
          }
          clearGasPool();
          imageryLayerRef.current = null;
          gasRasterFunctionByParamRef.current.clear();
          clearLayerViewWatch();
          existingLayer = null;
        }

        // Same URL: только дата — обновляем mosaic, слой не пересоздаём
        if (
          existingLayer &&
          normalizeImageServerUrl(existingLayer.url) === normalizeImageServerUrl(imageServerUrl) &&
          selectedParameter &&
          dateChanged &&
          !urlChanged &&
          !parameterChanged &&
          !satelliteTypeChanged
        ) {
          if (selectedDate && selectedParameter && imageServerUrl) {
            const applyDateMosaic = (mosaicRule: any) => {
              if (isStale() || !mosaicRule) return;
              existingLayer!.mosaicRule = mosaicRule;
              ;(existingLayer as any).refresh?.();
              activateGasLayer(existingLayer!, targetOpacity);
              void attachImageryLayerInitialLoad(existingLayer, undefined, { silent: true });
            };

            // Ensure smooth fixed-scale RF (not stale Remap classes from pool)
            void (async () => {
              const rf = satelliteType === 'type2'
                ? await createRasterFunctionForADS(selectedParameter)
                : await createRasterFunctionForS5(selectedParameter);
              if (isStale() || !rf || !existingLayer) return;
              existingLayer.rasterFunction = rf;
            })();

            const syncRule = tryBuildGasMosaicRuleSync(
              MosaicRule,
              imageServerUrl,
              selectedParameter,
              selectedDate,
            );
            if (syncRule) {
              applyDateMosaic(syncRule);
              return;
            }

            const mosaicRule = await buildGasMosaicRule(
              MosaicRule,
              imageServerUrl,
              selectedParameter,
              selectedDate,
            );
            applyDateMosaic(mosaicRule);
          }
          return;
        }

        if (!imageServerUrl || !mapRef_internal.current) {
          if (existingLayer) hideLayerKeepInPool(existingLayer);
          imageryLayerRef.current = null;
          hideAllGasLayersExcept(null);
          return;
        }

        const previousLayer = existingLayer;
        const pooled = takePooledGasLayer(gasLayerPoolRef.current, imageServerUrl);

        // ── Пул: показываем сразу, mosaic — в фоне ──
        if (pooled) {
          activateGasLayer(pooled, targetOpacity);
          prevBaseColorRef.current = baseColor;
          setImageryLoadingSmooth(false);

          if (previousLayer && previousLayer !== pooled) {
            hideLayerKeepInPool(previousLayer);
          }
          hideAllGasLayersExcept(pooled);

          void (async () => {
            const rasterFunction = satelliteType === 'type2'
              ? await createRasterFunctionForADS(selectedParameter)
              : await createRasterFunctionForS5(selectedParameter);
            if (isStale() || !rasterFunction) return;
            pooled.rasterFunction = rasterFunction;

            const mosaicRule = await buildGasMosaicRule(
              MosaicRule,
              imageServerUrl,
              selectedParameter!,
              selectedDate!,
            );
            if (isStale() || !mosaicRule) return;
            pooled.mosaicRule = mosaicRule;
            ;(pooled as any).refresh?.();
            if (switchGen !== gasSwitchGenRef.current) return;
            hideAllGasLayersExcept(pooled);
            const view = viewRef.current;
            if (view && shouldPreserveRegionViewOnGas()) enforceRegionFrame(view);
          })();
          return;
        }

        if (previousLayer && previousLayer.url !== imageServerUrl) {
          clearLayerViewWatch();
        }

        let mosaicRule = null;
        if (selectedParameter && selectedDate) {
          mosaicRule = await buildGasMosaicRule(
            MosaicRule,
            imageServerUrl,
            selectedParameter,
            selectedDate
          );
          if (isStale()) return;
          if (!mosaicRule) return;
        } else {
          return;
        }

        const rasterFunctionPromise = satelliteType === 'type2'
          ? createRasterFunctionForADS(selectedParameter)
          : createRasterFunctionForS5(selectedParameter);
        const rasterFunction = await rasterFunctionPromise;
        if (isStale()) return;

        const imageryLayer = new ImageryLayer({
          url: imageServerUrl,
          opacity: targetOpacity,
          title: satelliteType === 'type2' ? 'Atmosphere Gas Layer (ADS)' : 'Atmosphere Gas Layer (S5)',
          visible: false,
          blendMode: 'normal',
          rasterFunction,
          mosaicRule,
          format: 'png32'
        });

        if (isStale()) {
          imageryLayer.destroy?.();
          return;
        }

        const gasLayerIndex = maxarBasemapLayerRef.current ? 1 : 0;
        mapRef_internal.current.add(imageryLayer, gasLayerIndex);
        activateGasLayer(imageryLayer, targetOpacity);
        prevBaseColorRef.current = baseColor;

        if (previousLayer && previousLayer !== imageryLayer) {
          hideLayerKeepInPool(previousLayer);
        }
        hideAllGasLayersExcept(imageryLayer);

        if (showBlockingLoader) setImageryLoadingSmooth(true);
        else setImageryLoadingSmooth(false);

        void attachImageryLayerInitialLoad(
          imageryLayer,
          () => {
            if (isStale()) return;
            setImageryLoadingSmooth(false);
            hideAllGasLayersExcept(imageryLayerRef.current);
            const view = viewRef.current;
            if (view && shouldPreserveRegionViewOnGas()) enforceRegionFrame(view);
          },
          { silent: !showBlockingLoader },
        );
      } catch {
        // ignore
      }
    };

    const timeoutId = setTimeout(() => updateImageryLayer(), 0);
    return () => {
      isCancelled = true;
      clearTimeout(timeoutId);
    };
  }, [imageServerUrl, selectedDate, selectedParameter, satelliteType]);

  // Opacity updates — только газ / EMIT; справочные оверлеи всегда непрозрачны (видны поверх газа)
  useEffect(() => {
    const op = opacity ?? 1.0;
    const emitLayer = emitLayerRef.current;
    const gasLayer = imageryLayerRef.current;

    if (methaneModeRef.current) {
      if (emitLayer) emitLayer.opacity = op;
    } else if (gasLayer) {
      gasLayer.opacity = op;
    }

    Object.values(overlayLayersRef.current).forEach((layer) => {
      if (layer && (layer as any).visible && (layer as any).__overlayDetailMode !== 'dots-polygons') {
        (layer as any).opacity = 1;
      }
    });
    syncOverlayDotsPolygonsFade(
      viewRef.current,
      overlayLayersRef.current,
      overlayMarkersRef.current,
      overlayVisibilityRef.current,
    );
  }, [opacity]);

  // Update refs & force refresh identify when temp/wind time changes
  useEffect(() => {
    temperatureDateRef.current = temperatureDate;
    temperatureHourRef.current = temperatureHour;
    windEnabledRef.current = windEnabled;
    windDateRef.current = windDate;
    windHourRef.current = windHour;
    windHeightRef.current = windHeight;

    const lastCoord = lastTemperatureCoordRef.current;
    if (lastCoord) {
      const savedCoord = { ...lastCoord };
      lastTemperatureCoordRef.current = null;

      setTimeout(() => {
        requestTemperatureDebounced(savedCoord.lon, savedCoord.lat);
      }, 200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [temperatureDate, temperatureHour, windEnabled, windDate, windHour, windHeight]);

  // Update temperature layer mosaicRule
  useEffect(() => {
    const layer = temperatureLayerRef.current;
    if (!mapReady || !layer || !isInitializedRef.current) return;
    let active = true;

    const updateTemperatureLayer = async () => {
      try {
        const [MosaicRule] = await loadArcGISJSAPIModules([
          'esri/layers/support/MosaicRule',
        ]);

        let temperatureMosaicRule = null;
        if (temperatureDate && temperatureHour !== undefined) {
          const temperatureImageServerUrl = temperatureLayerRef.current?.url ||
            TEMPERATURE_IMAGE_SERVER_URL;

          const { rasterName } = await getTemperatureRasterName(
            temperatureImageServerUrl,
            temperatureDate,
            temperatureHour
          );

          temperatureMosaicRule = new MosaicRule({
            mosaicMethod: 'esriMosaicAttribute',
            where: `Name = '${rasterName}'`
          });
        }

        if (active && layer === temperatureLayerRef.current) layer.mosaicRule = temperatureMosaicRule;
      } catch {
        // ignore
      }
    };

    void updateTemperatureLayer();
    return () => { active = false; };
  }, [mapReady, temperatureDate, temperatureHour]);

  // Keep methaneModeRef in sync so async callbacks read the latest value
  methaneModeRef.current = methaneMode;

  // ── Methane mode: управление видимостью EMIT CH₄ layer и основного газового слоя ──
  useEffect(() => {
    const emitLayer = emitLayerRef.current;
    const gasLayer = imageryLayerRef.current;
    const view = viewRef.current;
    const map = mapRef_internal.current;

    if (!methaneMode) {
      // Выключаем EMIT и polygon layer, включаем основной газовый слой
      if (emitLayer) {
        emitLayer.visible = false;
        (emitLayer as any).popupEnabled = false;
      }
      if (emitPolygonLayerRef.current) emitPolygonLayerRef.current.visible = false;
      if (emitMarkersLayerRef.current) emitMarkersLayerRef.current.visible = false;
      if (gasLayer) gasLayer.visible = true;
      // Закрываем popup, чистим listeners, возвращаем дефолтное поведение
      (view as any)?.closePopup?.();
      if (view?.popup) view.popup.dockEnabled = true;
      // Чистим live-translate listener если есть
      const popupContent = document.querySelector('.esri-popup__content [data-locale-key]')?.closest('div');
      if (popupContent && (popupContent as any)._cleanup) (popupContent as any)._cleanup();
      return;
    }

    // Methane mode ON: скрываем газовый слой и все справочные оверлеи (пожары и т.д.)
    if (gasLayer) gasLayer.visible = false;
    Object.values(overlayLayersRef.current).forEach((layer) => {
      if (layer) (layer as any).visible = false;
    });
    closeCustomOverlayPopup();
    clearOverlayHighlight();

    // Popup появляется рядом с полигоном, без белой шапки и "Zoom to"
    const applyPopupSettings = () => {
      if (!view?.popup) return;
      view.popup.dockEnabled = false;
      (view.popup as any).dockOptions = { buttonEnabled: false, breakpoint: false };
      // Скрываем белую шапку (heading) и action bar ("Zoom to")
      (view.popup as any).visibleElements = {
        actionBar: false,
        featureNavigation: false,
        heading: false,
        closeButton: false,
      };
    };
    applyPopupSettings();
    // v4.27+: popup создаётся лениво — применяем после первого открытия
    const popupHandle = (view as any)?.popup?.watch?.('visible', () => {
      applyPopupSettings();
    });
    if (popupHandle) popupHandle;

    // Показываем оба слоя если уже инициализированы
    if (emitPolygonLayerRef.current) emitPolygonLayerRef.current.visible = true;
    if (emitMarkersLayerRef.current) emitMarkersLayerRef.current.visible = true;

    if (emitLayer) {
      emitLayer.visible = true;
      emitLayer.opacity = opacity ?? 1.0;
      (emitLayer as any).popupEnabled = true;
      // Снимаем lock-raster при каждом включении режима, чтобы показывались ВСЕ источники
      emitLayer.mosaicRule = null as any;
      (emitLayer as any).refresh?.();
      // Зумим на всю страну только если не выбран конкретный регион
      if (view && selectedRegionRef.current === 'all') {
        const wrapper = view.container?.closest('.map-container-wrapper') as HTMLElement | null;
        scheduleEnsureCountryView(view, selectedCountry, wrapper, {
          animate: true,
          duration: 700,
          delayMs: 200,
        });
      }
      return;
    }

    // EMIT layer ещё не инициализирован — инициализируем сейчас
    if (!map || !view || emitInitializedRef.current) return;

    emitInitializedRef.current = true;

    // Инициализируем растровый слой и polygon layer параллельно
    Promise.all([
      initEmitLayerAndZoom(view, map),
      initEmitPolygonLayer(map, view),
    ])
      .then(([newEmitLayer, result]) => {
        emitLayerRef.current = newEmitLayer;
        if (result) {
          emitPolygonLayerRef.current = result.polygonLayer;
          emitMarkersLayerRef.current = result.markersLayer;
          result.polygonLayer.visible = true;
          result.markersLayer.visible = true;
        }
      })
      .catch(() => {
        emitInitializedRef.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [methaneMode]);

  // Скрываем EMIT layer по умолчанию после первой инициализации
  // (initEmitLayerAndZoom создаёт layer видимым — мы прячем его если methane mode выключен)
  const prevEmitLayerRef = useRef<__esri.ImageryLayer | null>(null);
  useEffect(() => {
    const layer = emitLayerRef.current;
    if (!layer || layer === prevEmitLayerRef.current) return;
    prevEmitLayerRef.current = layer;
    if (!methaneMode) {
      layer.visible = false;
      (layer as any).popupEnabled = false;
    }
  });

  // All 2D layers share one zoom ceiling. Keep the SOATO extent and zoom floor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (lockedRegion || (selectedRegion && selectedRegion !== 'all' && selectedRegion !== '0')) {
      (view.constraints as any).maxZoom = MAX_MAP_ZOOM;
    } else {
      view.constraints = { lods: view.constraints.lods, minZoom: 6, maxZoom: MAX_MAP_ZOOM, snapToZoom: false } as any;
    }
  }, [methaneMode, overlayVisibility, selectedRegion, lockedRegion]);

  /**
   * Locks the EMIT CH₄ mosaic layer to a single raster by OBJECTID.
   * Called from MethaneTablePanel when the user clicks a row.
   */
  const lockEmitRaster = useCallback(async (objectId: number | null) => {
    const layer = emitLayerRef.current;
    if (!layer) return;
    try {
      if (objectId === null) {
        layer.mosaicRule = null as any;
        (layer as any).refresh?.();
        return;
      }
      const [MosaicRule] = await loadArcGISJSAPIModules([
        'esri/layers/support/MosaicRule',
      ]);
      layer.mosaicRule = new MosaicRule({
        method: 'lock-raster',
        lockRasterIds: [objectId],
      } as any) as any;
      (layer as any).refresh?.();
    } catch {
      // ignore
    }
  }, []);

  // ── Справочные оверлеи: auth + лёгкий прогрев query-кэша (без FL/25k до клика) ──
  useEffect(() => {
    if (!mapReady) return;
    let cancelled = false;

    const warmOverlays = async () => {
      try {
        const serviceUrls = ACTIVE_OVERLAY_LAYERS.map((d) => d.serviceUrl).filter(Boolean);
        if (overlaysNeedGisProxy(serviceUrls)) {
          await suppressEsriSignInDialog();
        }
        const token = await resolveOverlayAccessToken(overlayGisAuth, serviceUrls);
        if (cancelled) return;
        if (overlaysNeedGisProxy(serviceUrls) && token) {
          await installGisRequestInterceptor(token);
        }
        await loadOverlayModules();
        if (cancelled || !token) return;

        // mapImage-слои (теплицы) создаём заранее скрытыми: метаданные уже загружены,
        // включение в «Слоях» = только запрос одной картинки
        const map = mapRef_internal.current;
        for (const def of ACTIVE_OVERLAY_LAYERS.filter((d) => d.loadMode === 'mapImage')) {
          if (cancelled || !map || !def.serviceUrl) break;
          if (overlayLayersRef.current[def.key] || overlayLoadingRef.current[def.key]) continue;
          overlayLoadingRef.current[def.key] = true;
          try {
            const { layer } = await createMapImageOverlayLayer(
              { title: def.key, serviceUrl: def.serviceUrl },
              token,
              def.key,
            );
            if (cancelled || overlayLayersRef.current[def.key]) {
              layer.destroy?.();
              continue;
            }
            const wantVisible = Boolean(overlayVisibilityRef.current?.[def.key]);
            layer.visible = wantVisible;
            const mask = maskLayerRef.current;
            const maskIndex = mask ? map.layers.indexOf(mask) : -1;
            if (maskIndex >= 0) map.add(layer, maskIndex);
            else map.add(layer);
            overlayLayersRef.current[def.key] = layer;
            overlayRecordsRef.current[def.key] = overlayRecordsRef.current[def.key] || [];
            overlayGraphicByOidRef.current[def.key] = new Map();
            if (wantVisible) void ensureOverlayRecords(def.key, layer, token);
          } catch {
            // обычная загрузка по клику всё равно сработает
          } finally {
            overlayLoadingRef.current[def.key] = false;
          }
        }

        // Только лёгкие full-слои в idle — FeatureLayer (teplitsa) грузим по клику
        const warmFull = () => {
          if (cancelled) return;
          ACTIVE_OVERLAY_LAYERS.filter((d) => !d.loadMode || d.loadMode === 'full').forEach((def) => {
            if (!def.serviceUrl) return;
            if ((def.maxRecords ?? 2000) > 3000) return;
            void queryOverlayFeatures(def.serviceUrl, token, {
              maxRecords: Math.min(def.maxRecords ?? 2000, 800),
              pageSize: 500,
              outSR: 4326,
              extent: TASHKENT_OVERLAY_EXTENT,
            }).catch(() => { /* ignore */ });
          });
        };
        if (typeof (window as any).requestIdleCallback === 'function') {
          (window as any).requestIdleCallback(warmFull, { timeout: 8000 });
        } else {
          setTimeout(warmFull, 3000);
        }
      } catch {
        // ignore — обычная загрузка по клику всё равно сработает
      }
    };

    warmOverlays();
    return () => {
      cancelled = true;
    };
  }, [mapReady, overlayGisAuth]);

  const applyOverlayDetailFade = useCallback((view?: __esri.MapView | null) => {
    syncOverlayDotsPolygonsFade(
      view || viewRef.current,
      overlayLayersRef.current,
      overlayMarkersRef.current,
      overlayVisibilityRef.current,
    );
  }, []);

  // Регион/город → точки; при приближении плавно полигоны (по ширине extent)
  useEffect(() => {
    if (!mapReady) return;
    const view = viewRef.current;
    if (!view) return;
    try { overlayDetailWatchRef.current?.remove?.(); } catch { /* ignore */ }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => applyOverlayDetailFade(view), 40);
    };

    applyOverlayDetailFade(view);
    const handles: { remove?: () => void }[] = [];
    try {
      const hExtent = (view as any).watch?.('extent', schedule);
      if (hExtent) handles.push(hExtent);
      const hZoom = (view as any).watch?.('zoom', schedule);
      if (hZoom) handles.push(hZoom);
      const hStat = (view as any).watch?.('stationary', (ok: boolean) => {
        if (ok) applyOverlayDetailFade(view);
      });
      if (hStat) handles.push(hStat);
    } catch { /* ignore */ }

    overlayDetailWatchRef.current = {
      remove: () => {
        if (timer) clearTimeout(timer);
        handles.forEach((h) => { try { h.remove?.(); } catch { /* ignore */ } });
      },
    };

    return () => {
      try { overlayDetailWatchRef.current?.remove?.(); } catch { /* ignore */ }
      overlayDetailWatchRef.current = null;
    };
  }, [mapReady, overlayVisibility, applyOverlayDetailFade]);

  const publishActiveOverlayRows = useCallback(() => {
    if (!overlayVisibility) {
      onOverlayFeaturesChangeRef.current?.([]);
      return;
    }
    const activeKeys = (Object.keys(overlayVisibility) as OverlayLayerKey[])
      .filter((k) => overlayVisibility[k]);
    if (!activeKeys.length) {
      onOverlayFeaturesChangeRef.current?.([]);
      return;
    }
    const merged = activeKeys.flatMap((k) => overlayRecordsRef.current[k] || []);
    onOverlayFeaturesChangeRef.current?.(merged);
  }, [overlayVisibility]);

  /**
   * Таблица для mapImage-слоя: атрибуты (~25k, без геометрии) — только после первой
   * отрисовки картинки, чтобы запросы таблицы не тормозили появление полигонов.
   */
  const overlayRecordsInflightRef = useRef<Partial<Record<OverlayLayerKey, boolean>>>({});
  const ensureOverlayRecords = useCallback(async (key: OverlayLayerKey, layer: any, token: string) => {
    if (!OVERLAY_TABLE_ENABLED) return; // записи нужны только таблице
    if (overlayRecordsRef.current[key]?.length || overlayRecordsInflightRef.current[key]) return;
    overlayRecordsInflightRef.current[key] = true;
    try {
      await waitForLayerFirstDraw(viewRef.current, layer);
      const def = OVERLAY_LAYER_BY_KEY[key];
      const features = await queryOverlayAttributesOnly(layer.__overlayServiceUrl, token, {
        maxRecords: def?.maxRecords ?? 25000,
        pageSize: 2000,
        extent: TASHKENT_OVERLAY_EXTENT,
      });
      if (overlayLayersRef.current[key] !== layer) return;
      overlayRecordsRef.current[key] = features
        .map((f, idx) => buildOverlayFeatureRecord(f.attributes || {}, null, key, idx))
        .filter(Boolean) as OverlayFeatureRecord[];
      // видимость — из ref: за время загрузки она могла измениться
      const visibility = overlayVisibilityRef.current;
      const activeKeys = visibility
        ? (Object.keys(visibility) as OverlayLayerKey[]).filter((k) => visibility[k])
        : [];
      onOverlayFeaturesChangeRef.current?.(activeKeys.flatMap((k) => overlayRecordsRef.current[k] || []));
    } catch {
      // таблица останется пустой — карта и клики работают
    } finally {
      overlayRecordsInflightRef.current[key] = false;
    }
  }, []);

  const overlayZoomGenRef = useRef(0);
  const overlayGeomCacheRef = useRef<Map<string, any>>(new Map());

  const resolveOverlayGoTarget = useCallback(async (
    row: OverlayFeatureRecord,
    objectId: number,
    Extent: any,
  ): Promise<{ goGeometry: any; attrs: any }> => {
    const cacheKey = `${row.layerKey}:${objectId}`;
    const cached = overlayGeomCacheRef.current.get(cacheKey);
    if (cached) return { goGeometry: cached, attrs: row.attrs || {} };

    let goGeometry: any = null;
    let attrs: any = row.attrs || {};

    const graphic = overlayGraphicByOidRef.current[row.layerKey]?.get(objectId);
    if (graphic?.geometry) {
      goGeometry = graphic.geometry;
      attrs = graphic.attributes || attrs;
    }

    const overlayLayer = overlayLayersRef.current[row.layerKey] as any;
    // MapImageLayer: запросы идут в FeatureLayer того же подслоя
    const fl = overlayLayer?.__overlayQueryLayer || overlayLayer;
    const isFeatureLayer =
      fl && (
        overlayLayer?.__overlayLoadMode === 'mapImage' ||
        (fl as any).__overlayLoadMode === 'featureLayer' ||
        String(fl.declaredClass || '').includes('FeatureLayer') ||
        fl.type === 'feature'
      );

    if (!goGeometry && isFeatureLayer) {
      try {
        const oidField = String(fl.objectIdField || 'OBJECTID');
        const rawOid =
          attrs?.[oidField] ??
          attrs?.[oidField.toLowerCase()] ??
          attrs?.fid ??
          attrs?.FID ??
          attrs?.OBJECTID ??
          attrs?.objectid ??
          objectId;
        const oidNum = Number(rawOid);
        if (Number.isFinite(oidNum)) {
          const res = await fl.queryFeatures({
            where: `${oidField} = ${oidNum}`,
            returnGeometry: true,
            outFields: ['*'],
            outSpatialReference: { wkid: 4326 },
          });
          const feat = res?.features?.[0];
          if (feat?.geometry) {
            goGeometry = feat.geometry;
            attrs = feat.attributes || attrs;
          }
        }
      } catch { /* fallback ниже */ }
    }

    if (!goGeometry && hasValidOverlayExtent(row.xmin, row.ymin, row.xmax, row.ymax)) {
      const wkid = overlayExtentWkid(row.xmin, row.xmax);
      goGeometry = new Extent({
        xmin: row.xmin,
        ymin: row.ymin,
        xmax: row.xmax,
        ymax: row.ymax,
        spatialReference: { wkid },
      });
    }

    // lat/lon из атрибутов
    if (!goGeometry && row.longitude != null && row.latitude != null
      && isGeographicCoords(row.longitude, row.latitude)) {
      goGeometry = new Extent({
        xmin: row.longitude - OVERLAY_GO_MIN_SPAN_DEG / 2,
        ymin: row.latitude - OVERLAY_GO_MIN_SPAN_DEG * 0.4,
        xmax: row.longitude + OVERLAY_GO_MIN_SPAN_DEG / 2,
        ymax: row.latitude + OVERLAY_GO_MIN_SPAN_DEG * 0.4,
        spatialReference: { wkid: 4326 },
      });
    }

    // Всегда кэшируем Extent (не сырой Point) — стабильный zoom-in
    if (goGeometry) {
      const asExtent = geometryToGoExtent(goGeometry, Extent) || goGeometry;
      overlayGeomCacheRef.current.set(cacheKey, asExtent);
      return { goGeometry: asExtent, attrs };
    }
    return { goGeometry: null, attrs };
  }, []);

  const findOverlayRowByOid = useCallback((
    objectId: number,
    layerKey?: OverlayLayerKey,
  ): OverlayFeatureRecord | undefined => {
    if (layerKey) {
      return overlayRecordsRef.current[layerKey]?.find((r) => r.objectId === objectId);
    }
    // Без layerKey OBJECTID часто совпадает у Teplitsa/Gisht — берём только видимый слой
    const matches: OverlayFeatureRecord[] = [];
    for (const [key, rows] of Object.entries(overlayRecordsRef.current) as [OverlayLayerKey, OverlayFeatureRecord[] | undefined][]) {
      const hit = rows?.find((r) => r.objectId === objectId);
      if (!hit) continue;
      if (overlayVisibilityRef.current?.[key]) matches.push(hit);
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      // предпочесть слой вкладки с маркерами/poly на карте, не «первый в объекте»
      return matches.find((m) => m.layerKey !== 'teplitsa') || matches[0];
    }
    // никто не visible — любой
    for (const rows of Object.values(overlayRecordsRef.current)) {
      const hit = rows?.find((r) => r.objectId === objectId);
      if (hit) return hit;
    }
    return undefined;
  }, []);

  const zoomToOverlayFeature = useCallback(async (
    objectId: number | null,
    opts?: {
      duration?: number;
      intermediate?: boolean;
      prefetchOnly?: boolean;
      layerKey?: OverlayLayerKey;
    },
  ) => {
    const view = viewRef.current;
    if (!view) return;
    const layerKey = opts?.layerKey;

    // Только прогреть геометрию в кэш (во время zoom-out при смене строки)
    if (opts?.prefetchOnly && objectId != null) {
      const row = findOverlayRowByOid(objectId, layerKey);
      if (!row) return;
      try {
        const [Extent] = await loadArcGISJSAPIModules(['esri/geometry/Extent']) as [any];
        await resolveOverlayGoTarget(row, objectId, Extent);
      } catch { /* ignore */ }
      return;
    }

    const gen = ++overlayZoomGenRef.current;

    if (objectId == null) {
      overlayMapFocusOidRef.current = null;
      closeCustomOverlayPopup();
      clearOverlayHighlight();
      try {
        await goToOverlayOverview(view, selectedRegionRef.current ?? selectedRegion, opts?.duration);
      } catch { /* ignore */ }
      return;
    }

    const row = findOverlayRowByOid(objectId, layerKey);
    if (!row) return;

    // Подсветка строки таблицы на карте — до полёта
    const rowLayer: any = overlayLayersRef.current[row.layerKey];
    void highlightOverlayFeature(
      view,
      rowLayer,
      rowLayer?.type === 'feature' || rowLayer?.__overlayLoadMode === 'mapImage'
        ? objectId
        : overlayGraphicByOidRef.current[row.layerKey]?.get(objectId),
    );

    try {
      const [Extent, Point] = await loadArcGISJSAPIModules([
        'esri/geometry/Extent',
        'esri/geometry/Point',
      ]) as [any, any];

      const { goGeometry, attrs } = await resolveOverlayGoTarget(row, objectId, Extent);
      if (gen !== overlayZoomGenRef.current) return;

      if (goGeometry) {
        overlayMapFocusOidRef.current = objectId;
        await goToOverlayGeometry(view, goGeometry, {
          duration: opts?.duration,
          padding: { top: 48, right: 48, bottom: 220, left: 72 },
        });
      }
      if (gen !== overlayZoomGenRef.current) return;
      if (OVERLAY_LAYER_BY_KEY[row.layerKey]?.popup === false) {
        closeCustomOverlayPopup();
        return;
      }

      const graphic = overlayGraphicByOidRef.current[row.layerKey]?.get(objectId) || null;
      const title = OVERLAY_LAYER_BY_KEY[row.layerKey]?.titleFallback || 'Слой';
      const accent = OVERLAY_LAYER_BY_KEY[row.layerKey]?.accent || '#6E7C87';
      const popupAttrs = graphic?.attributes || attrs || {};
      injectOverlayPopupStyles();
      const el = buildOverlayPopupContent(title, popupAttrs, view, accent);

      let popupPoint: any = null;
      if (goGeometry?.extent) {
        const ex = goGeometry.extent;
        const wkid = goGeometry.spatialReference?.wkid
          || overlayExtentWkid(ex.xmin, ex.xmax);
        popupPoint = new Point({
          x: (ex.xmin + ex.xmax) / 2,
          y: (ex.ymin + ex.ymax) / 2,
          spatialReference: { wkid },
        });
      } else if (goGeometry?.centroid) {
        popupPoint = goGeometry.centroid;
      } else if (goGeometry?.x != null && goGeometry?.y != null) {
        popupPoint = goGeometry;
      } else if (hasValidOverlayExtent(row.xmin, row.ymin, row.xmax, row.ymax)) {
        popupPoint = new Point({
          x: (row.xmin + row.xmax) / 2,
          y: (row.ymin + row.ymax) / 2,
          spatialReference: { wkid: overlayExtentWkid(row.xmin, row.xmax) },
        });
      }
      if (popupPoint) {
        openCustomOverlayPopup(view, popupPoint, el);
      }
    } catch { /* ignore */ }
  }, [selectedRegion, resolveOverlayGoTarget, findOverlayRowByOid]);

  useEffect(() => {
    const map = mapRef_internal.current;
    if (!map || !overlayVisibility) return;

    let cancelled = false;

    const refreshViewportLayer = async (def: typeof ACTIVE_OVERLAY_LAYERS[number], token: string) => {
      const layer = overlayLayersRef.current[def.key] as any;
      if (!layer || !layer.visible) return;
      const view = viewRef.current;
      if (!view) return;

      const viewExt = await getViewExtent4326(view);
      if (!viewExt) return;
      const padded = padExtent4326(viewExt, 0.1);
      const extent = intersectExtent4326(padded, TASHKENT_OVERLAY_EXTENT);
      if (!extent) {
        try { layer.removeAll?.(); } catch { /* ignore */ }
        overlayRecordsRef.current[def.key] = [];
        overlayGraphicByOidRef.current[def.key] = new Map();
        publishActiveOverlayRows();
        return;
      }

      const gen = (overlayViewportGenRef.current[def.key] || 0) + 1;
      overlayViewportGenRef.current[def.key] = gen;
      onOverlayLoadingChange?.(def.key, true);

      try {
        const layerUrl = (layer as any).__overlayServiceUrl || def.serviceUrl;
        const params = viewportQueryParams(extent, def.maxRecords ?? 2000);
        const width = extent.xmax - extent.xmin;

        // Широкий зум: один query → первые N по FID. Тайлы дают покрытие по всему экрану.
        const tiles: Extent4326[] = [];
        if (width > 0.22) {
          const cols = width > 0.45 ? 3 : 2;
          const rows = cols;
          const dw = (extent.xmax - extent.xmin) / cols;
          const dh = (extent.ymax - extent.ymin) / rows;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              tiles.push({
                xmin: extent.xmin + c * dw,
                ymin: extent.ymin + r * dh,
                xmax: extent.xmin + (c + 1) * dw,
                ymax: extent.ymin + (r + 1) * dh,
              });
            }
          }
        } else {
          tiles.push(extent);
        }

        const perTile = Math.max(200, Math.floor(params.maxRecords / tiles.length));
        const chunks = await Promise.all(
          tiles.map((tile) =>
            queryOverlayFeatures(layerUrl, token, {
              maxRecords: perTile,
              maxAllowableOffset: params.maxAllowableOffset,
              pageSize: Math.min(350, perTile),
              outSR: 4326,
              extent: tile,
              bypassCache: true,
            }),
          ),
        );

        if (cancelled || overlayViewportGenRef.current[def.key] !== gen) return;

        const seen = new Set<string>();
        const features: any[] = [];
        for (const chunk of chunks) {
          for (const f of chunk) {
            const id = f?.attributes?.fid ?? f?.attributes?.OBJECTID ?? f?.attributes?.objectid;
            const keyId = id != null ? String(id) : `i${features.length}`;
            if (seen.has(keyId)) continue;
            seen.add(keyId);
            features.push(f);
            if (features.length >= params.maxRecords) break;
          }
          if (features.length >= params.maxRecords) break;
        }

        const mods = await loadOverlayModules();
        const symbols = (layer as any).__overlaySymbols || createOverlaySymbols(mods, def.key);
        const { graphics, records, graphicByOid } = featuresToOverlayGraphics(mods, features, def.key, symbols);

        try { layer.removeAll?.(); } catch { /* ignore */ }
        if (graphics.length) await addGraphicsChunked(layer, graphics);

        if (cancelled || overlayViewportGenRef.current[def.key] !== gen) return;
        overlayRecordsRef.current[def.key] = records;
        overlayGraphicByOidRef.current[def.key] = graphicByOid;
        overlayGeomCacheRef.current.clear();
        publishActiveOverlayRows();
        onOverlayErrorChange?.(def.key, null);
      } catch (err: any) {
        if (!cancelled) {
          onOverlayErrorChange?.(def.key, err?.message || String(err));
        }
      } finally {
        if (!cancelled) onOverlayLoadingChange?.(def.key, false);
      }
    };

    const scheduleViewportRefresh = (token: string) => {
      if (overlayViewportTimerRef.current) clearTimeout(overlayViewportTimerRef.current);
      overlayViewportTimerRef.current = setTimeout(() => {
        ACTIVE_OVERLAY_LAYERS.forEach((def) => {
          if (def.loadMode !== 'viewport') return;
          if (!overlayVisibility[def.key]) return;
          if (!overlayLayersRef.current[def.key]) return;
          void refreshViewportLayer(def, token);
        });
      }, 280);
    };

    const ensureViewportWatch = (token: string) => {
      const view = viewRef.current;
      if (!view) return;
      const anyViewportOn = ACTIVE_OVERLAY_LAYERS.some(
        (d) => d.loadMode === 'viewport' && overlayVisibility[d.key] && overlayLayersRef.current[d.key],
      );
      if (!anyViewportOn) {
        try { overlayViewportWatchRef.current?.remove?.(); } catch { /* ignore */ }
        overlayViewportWatchRef.current = null;
        return;
      }
      if (overlayViewportWatchRef.current) return;
      try {
        overlayViewportWatchRef.current = view.watch('stationary', (stationary: boolean) => {
          if (stationary) scheduleViewportRefresh(token);
        });
      } catch { /* ignore */ }
    };

    const syncOverlays = async () => {
      await suppressEsriSignInDialog();
      const serviceUrls = ACTIVE_OVERLAY_LAYERS.map((d) => d.serviceUrl).filter(Boolean);
      let token: string;
      try {
        token = await resolveOverlayAccessToken(overlayGisAuth, serviceUrls);
      } catch (authErr: any) {
        const msg = authErr?.message || 'overlay auth failed';
        for (const def of ACTIVE_OVERLAY_LAYERS) {
          if (overlayVisibility[def.key]) onOverlayErrorChange?.(def.key, msg);
        }
        return;
      }

      if (overlaysNeedGisProxy(serviceUrls) && token) {
        await installGisRequestInterceptor(token);
      }

      const keysToLoad: typeof ACTIVE_OVERLAY_LAYERS[number][] = [];
      const keysToAwait: typeof ACTIVE_OVERLAY_LAYERS[number][] = [];

      for (const def of ACTIVE_OVERLAY_LAYERS) {
        if (cancelled) return;
        const wantVisible = Boolean(overlayVisibility[def.key]);
        const existing = overlayLayersRef.current[def.key];

        if (!wantVisible) {
          if (existing) existing.visible = false;
          const mk = overlayMarkersRef.current[def.key];
          if (mk) mk.visible = false;
          closeCustomOverlayPopup();
          clearOverlayHighlight();
          continue;
        }

        if (existing) {
          const wantMode = def.loadMode || 'full';
          const haveMode = (existing as any).__overlayLoadMode || 'full';
          if (wantMode !== haveMode) {
            try {
              map.remove(existing);
              existing.destroy?.();
              const oldMk = overlayMarkersRef.current[def.key];
              if (oldMk) {
                map.remove(oldMk);
                oldMk.destroy?.();
              }
            } catch { /* ignore */ }
            delete overlayLayersRef.current[def.key];
            delete overlayMarkersRef.current[def.key];
            delete overlayRecordsRef.current[def.key];
            delete overlayGraphicByOidRef.current[def.key];
            // пересоздаём ниже
          } else {
            existing.visible = true;
            const mk = overlayMarkersRef.current[def.key];
            if (mk) mk.visible = true;
            applyOverlayDetailFade(viewRef.current);
            if (def.loadMode === 'viewport') {
              scheduleViewportRefresh(token);
            }
            if (def.loadMode === 'mapImage') void ensureOverlayRecords(def.key, existing, token);
            continue;
          }
        }

        if (overlayLoadingRef.current[def.key]) {
          // прогрев уже идёт — дождаться и включить, без второго create
          keysToAwait.push(def);
          continue;
        }
        keysToLoad.push(def);
      }

      const applyExistingVisible = (def: typeof ACTIVE_OVERLAY_LAYERS[number], lyr: any) => {
        lyr.visible = true;
        const mk = overlayMarkersRef.current[def.key];
        if (mk) mk.visible = true;
        applyOverlayDetailFade(viewRef.current);
        if (def.loadMode === 'viewport') scheduleViewportRefresh(token);
        if (def.loadMode === 'mapImage') void ensureOverlayRecords(def.key, lyr, token);
        publishActiveOverlayRows();
      };

      const awaitWarmThenShow = async (def: typeof ACTIVE_OVERLAY_LAYERS[number]) => {
        onOverlayLoadingChange?.(def.key, true);
        onOverlayErrorChange?.(def.key, null);
        try {
          for (let i = 0; i < 120 && !cancelled; i++) {
            const lyr = overlayLayersRef.current[def.key];
            if (lyr) {
              applyExistingVisible(def, lyr);
              return;
            }
            if (!overlayLoadingRef.current[def.key]) break;
            await new Promise((r) => setTimeout(r, 50));
          }
          if (cancelled) return;
          const lyr = overlayLayersRef.current[def.key];
          if (lyr) {
            applyExistingVisible(def, lyr);
            return;
          }
          // прогрев не создал слой — обычная загрузка
          if (!overlayLoadingRef.current[def.key]) {
            await loadOne(def);
          }
        } finally {
          if (!cancelled) onOverlayLoadingChange?.(def.key, false);
        }
      };

      const loadOne = async (def: typeof ACTIVE_OVERLAY_LAYERS[number]) => {
        // слой мог появиться от прогрева между постановкой в очередь и стартом
        const raced = overlayLayersRef.current[def.key];
        if (raced) {
          applyExistingVisible(def, raced);
          return;
        }
        if (overlayLoadingRef.current[def.key]) {
          await awaitWarmThenShow(def);
          return;
        }

        overlayLoadingRef.current[def.key] = true;
        onOverlayLoadingChange?.(def.key, true);
        onOverlayErrorChange?.(def.key, null);

        try {
          const item = def.serviceUrl
            ? {
              title: def.key,
              type: 'Feature Service',
              url: def.serviceUrl,
              proxyUrl: toGisProxyUrl(def.serviceUrl),
              serviceUrl: def.serviceUrl,
            }
            : await fetchOverlayPortalItem(def.portalItemId, token);

          let layer: any;
          let records: OverlayFeatureRecord[] = [];
          let graphicByOid = new Map<number, any>();

          if (def.loadMode === 'mapImage') {
            const existingImage = overlayLayersRef.current[def.key];
            if (existingImage) {
              applyExistingVisible(def, existingImage);
              return;
            }
            const built = await createMapImageOverlayLayer(item, token, def.key);
            layer = built.layer;
            layer.visible = true;
            if (cancelled) {
              layer.destroy?.();
              return;
            }
            const again = overlayLayersRef.current[def.key];
            if (again) {
              layer.destroy?.();
              applyExistingVisible(def, again);
              return;
            }
            const mask = maskLayerRef.current;
            const maskIndex = mask ? map.layers.indexOf(mask) : -1;
            if (maskIndex >= 0) map.add(layer, maskIndex);
            else map.add(layer);

            overlayLayersRef.current[def.key] = layer;
            overlayRecordsRef.current[def.key] = [];
            overlayGraphicByOidRef.current[def.key] = new Map();
            overlayLoadingRef.current[def.key] = false;
            onOverlayLoadingChange?.(def.key, false);
            publishActiveOverlayRows();
            void ensureOverlayRecords(def.key, layer, token);
            return;
          }

          if (def.loadMode === 'featureLayer') {
            // ещё раз: прогрев мог закончиться во время fetchPortalItem
            const existingFl = overlayLayersRef.current[def.key];
            if (existingFl) {
              applyExistingVisible(def, existingFl);
              return;
            }

            const built = await createFeatureOverlayLayer(item, token, def.key);
            layer = built.layer;
            layer.visible = true;
            layer.opacity = 1;

            if (cancelled) {
              layer.destroy?.();
              return;
            }

            const again = overlayLayersRef.current[def.key];
            if (again) {
              layer.destroy?.();
              applyExistingVisible(def, again);
              return;
            }

            const mask = maskLayerRef.current;
            const maskIndex = mask ? map.layers.indexOf(mask) : -1;
            if (maskIndex >= 0) map.add(layer, maskIndex);
            else map.add(layer);

            overlayLayersRef.current[def.key] = layer;
            overlayRecordsRef.current[def.key] = [];
            overlayGraphicByOidRef.current[def.key] = new Map();
            overlayLoadingRef.current[def.key] = false;
            onOverlayLoadingChange?.(def.key, false);
            publishActiveOverlayRows();

            const records = await built.recordsPromise;
            if (!cancelled && overlayLayersRef.current[def.key] === layer) {
              overlayRecordsRef.current[def.key] = records;
              publishActiveOverlayRows();
            }
            return;
          } else if (def.loadMode === 'viewport') {
            const shell = await createViewportOverlayShell(item, def.key);
            layer = shell.layer;
            layer.visible = true;
            layer.opacity = 1;
          } else {
            const built = await createOverlayLayerFromService(item, token, def.key);
            layer = built.layer;
            records = built.records;
            graphicByOid = built.graphicByOid;
            // visible/opacity для dots-polygons выставит applyOverlayDetailFade

            if (cancelled) {
              layer.destroy?.();
              built.markersLayer?.destroy?.();
              return;
            }

            const mask = maskLayerRef.current;
            const maskIndex = mask ? map.layers.indexOf(mask) : -1;
            if (maskIndex >= 0) map.add(layer, maskIndex);
            else map.add(layer);

            if (built.markersLayer) {
              const idx = map.layers.indexOf(layer);
              if (idx >= 0) map.add(built.markersLayer, idx + 1);
              else map.add(built.markersLayer);
              overlayMarkersRef.current[def.key] = built.markersLayer;
            } else {
              layer.visible = true;
              layer.opacity = 1;
            }

            overlayLayersRef.current[def.key] = layer;
            overlayRecordsRef.current[def.key] = records;
            overlayGraphicByOidRef.current[def.key] = graphicByOid;
            overlayGeomCacheRef.current.clear();
            overlayLoadingRef.current[def.key] = false;
            onOverlayLoadingChange?.(def.key, false);
            applyOverlayDetailFade(viewRef.current);
            publishActiveOverlayRows();
            return;
          }

          if (cancelled) {
            layer.destroy?.();
            return;
          }

          const mask = maskLayerRef.current;
          const maskIndex = mask ? map.layers.indexOf(mask) : -1;
          if (maskIndex >= 0) map.add(layer, maskIndex);
          else map.add(layer);

          overlayLayersRef.current[def.key] = layer;
          overlayRecordsRef.current[def.key] = records;
          overlayGraphicByOidRef.current[def.key] = graphicByOid;
          overlayGeomCacheRef.current.clear();
          overlayLoadingRef.current[def.key] = false;
          onOverlayLoadingChange?.(def.key, false);

          if (def.loadMode === 'viewport') {
            await refreshViewportLayer(def, token);
          } else if (!cancelled) {
            publishActiveOverlayRows();
          }
        } catch (err: any) {
          if (!cancelled) {
            onOverlayErrorChange?.(
              def.key,
              err?.details?.message || err?.message || err?.name || String(err),
            );
          }
        } finally {
          overlayLoadingRef.current[def.key] = false;
          if (!cancelled) onOverlayLoadingChange?.(def.key, false);
        }
      };

      // До 3 слоёв параллельно + ожидание прогрева
      const queue = [...keysToLoad];
      const workers = queue.length
        ? Array.from({ length: Math.min(3, queue.length) }, async () => {
          while (queue.length && !cancelled) {
            const def = queue.shift();
            if (def) await loadOne(def);
          }
        })
        : [];
      await Promise.all([
        ...workers,
        ...keysToAwait.map((def) => awaitWarmThenShow(def)),
      ]);

      if (!cancelled) {
        ensureViewportWatch(token);
        applyOverlayDetailFade(viewRef.current);
        publishActiveOverlayRows();
      }
    };

    syncOverlays();
    return () => {
      cancelled = true;
      if (overlayViewportTimerRef.current) clearTimeout(overlayViewportTimerRef.current);
      try { overlayViewportWatchRef.current?.remove?.(); } catch { /* ignore */ }
      overlayViewportWatchRef.current = null;
    };
  }, [overlayVisibility, onOverlayLoadingChange, onOverlayErrorChange, mapReady, overlayGisAuth, publishActiveOverlayRows, applyOverlayDetailFade]);

  return { mapReady, startupFailed, retryStartup, requestTemperatureDebounced, clearMapHoverState, mapRef, viewRef, mapLoading: imageryLoading, mapEntrance, lockEmitRaster, zoomToOverlayFeature };
};
