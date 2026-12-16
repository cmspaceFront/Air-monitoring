import { loadArcGISJSAPIModules } from 'jimu-arcgis';
import { METHANE_POLYGON_FEATURE_SERVER_URL } from '../serviceUrls';

/**
 * Base FeatureServer URL — без /0.
 * Слой может лежать на любом индексе (resolveLayerUrl находит первый).
 */
const POLYGON_FEATURE_SERVERS = [
  METHANE_POLYGON_FEATURE_SERVER_URL,
];

export interface MethanePolygonFeature {
  attributes?: Record<string, any>;
  geometry?: {
    rings?: number[][][];
    x?: number;
    y?: number;
    spatialReference?: any;
  } | null;
}

export interface MethaneRasterRecord {
  objectId: number;
  name: string;
  centerX: number;
  centerY: number;
  areaM2: number;
  areaHa: number;
  year: number | null;
  date: string;
  time: string;
  hour: number;
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  max_enh?: number | null;
  mean_ch?: number | null;
  area?: number | null;
  viloyat?: string | null;
  tuman?: string | null;
  uz_cyrl?: string | null;
  ru?: string | null;
  en?: string | null;
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  throw err;
}

function isAbortError(err: any): boolean {
  return err?.name === 'AbortError' || err?.message === 'The operation was aborted.';
}

function normalizeError(err: any): string {
  const details = err?.details?.messages;
  if (Array.isArray(details) && details.length) return details.join(' | ');
  return err?.message || String(err);
}

function findAttr(attrs: Record<string, any>, ...names: string[]): any {
  for (const n of names) {
    if (attrs[n] != null) return attrs[n];
    const lower = n.toLowerCase();
    const key = Object.keys(attrs).find(k => {
      const kl = k.toLowerCase();
      return kl === lower || kl.endsWith('.' + lower);
    });
    if (key != null && attrs[key] != null) return attrs[key];
  }
  return null;
}

function bboxFromRings(rings: number[][][]) {
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < xmin) xmin = x;
      if (x > xmax) xmax = x;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
  }
  return { xmin, ymin, xmax, ymax };
}

function parseDate(raw: any): { year: number | null; date: string } {
  if (!raw) return { year: null, date: '—' };
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return { year: parseInt(s.slice(0, 4), 10), date: s.slice(0, 10) };
  }
  if (/^\d{8}$/.test(s)) {
    return {
      year: parseInt(s.slice(0, 4), 10),
      date: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`,
    };
  }
  return { year: null, date: s };
}

function parseHour(raw: any): { time: string; hour: number } {
  if (raw == null) return { time: '—', hour: 0 };
  const s = String(raw).trim();
  if (/^\d{2}:\d{2}/.test(s)) {
    return { time: s.slice(0, 5), hour: parseInt(s.slice(0, 2), 10) };
  }
  if (/^\d{6}$/.test(s)) {
    return { time: `${s.slice(0, 2)}:${s.slice(2, 4)}`, hour: parseInt(s.slice(0, 2), 10) };
  }
  const n = parseInt(s, 10);
  if (!Number.isNaN(n)) return { time: String(n).padStart(2, '0') + ':00', hour: n };
  return { time: s, hour: 0 };
}

function parseYear(raw: any): number | null {
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Приводит значение к числу. Если не число (строка-имя файла, NaN и т.п.) → null */
function toNum(raw: any): number | null {
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function toPolygonFeature(graphic: any): MethanePolygonFeature {
  return {
    attributes: graphic?.attributes ?? {},
    geometry: graphic?.geometry?.toJSON?.() ?? graphic?.geometry ?? null,
  };
}

/**
 * Запрашивает метаданные FeatureServer и возвращает URL первого слоя.
 * Использует esriRequest → автоматически прикладывает токен сессии.
 */
async function resolveLayerUrl(
  featureServerBase: string,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);

  const [esriRequest] = await loadArcGISJSAPIModules(['esri/request']) as [any];

  const resp = await esriRequest(featureServerBase, {
    query: { f: 'json' },
    responseType: 'json',
    signal,
  });

  const data = resp?.data ?? resp;
  const layers: any[] = [...(data?.layers ?? []), ...(data?.tables ?? [])];

  if (layers.length === 0) {
    throw new Error('No layers found in FeatureServer');
  }

  // Берём слой с наименьшим id
  const firstLayer = layers.reduce((a: any, b: any) => (a.id <= b.id ? a : b));
  return `${featureServerBase}/${firstLayer.id}`;
}

/**
 * Запрос через esri/layers/FeatureLayer.
 * При передаче base FeatureServer URL (без /N) ArcGIS JS API автоматически
 * обнаруживает первый слой и использует токен текущей сессии.
 */
async function queryWithFeatureLayer(
  serviceUrl: string,
  signal?: AbortSignal
): Promise<MethanePolygonFeature[]> {
  throwIfAborted(signal);

  const [FeatureLayer] = await loadArcGISJSAPIModules([
    'esri/layers/FeatureLayer',
  ]) as [any];

  const layer = new FeatureLayer({
    url: serviceUrl,
    outFields: ['*'],
  });

  await layer.load();
  throwIfAborted(signal);

  const query = layer.createQuery();
  query.where = '1=1';
  query.outFields = ['*'];
  query.returnGeometry = true;
  query.outSpatialReference = { wkid: 4326 };

  // Пагинация: запрашиваем по 2000 до конца
  const allFeatures: MethanePolygonFeature[] = [];
  const pageSize = 2000;
  let offset = 0;

  while (true) {
    throwIfAborted(signal);
    query.start = offset;
    query.num = pageSize;

    const res = await layer.queryFeatures(query);
    throwIfAborted(signal);

    const page = Array.isArray(res?.features) ? res.features.map(toPolygonFeature) : [];
    allFeatures.push(...page);

    if (!res?.exceededTransferLimit || page.length < pageSize) break;
    offset += pageSize;
  }

  return allFeatures;
}

/**
 * Запрос через esri/request (чистый REST).
 * serviceUrl должен быть URL конкретного слоя (с /N).
 * esriRequest автоматически прикладывает токен сессии ArcGIS.
 */
async function queryWithRest(
  layerUrl: string,
  signal?: AbortSignal
): Promise<MethanePolygonFeature[]> {
  throwIfAborted(signal);

  const [esriRequest] = await loadArcGISJSAPIModules(['esri/request']) as [any];

  const allFeatures: MethanePolygonFeature[] = [];
  const pageSize = 2000;
  let offset = 0;

  while (true) {
    throwIfAborted(signal);

    const resp = await esriRequest(`${layerUrl}/query`, {
      method: 'post',
      query: {
        f: 'json',
        where: '1=1',
        outFields: '*',
        returnGeometry: 'true',
        outSR: '4326',
        resultRecordCount: pageSize,
        resultOffset: offset,
      },
      responseType: 'json',
      signal,
    });

    const data = resp?.data ?? resp;
    if (data?.error) throw new Error(data.error.message ?? JSON.stringify(data.error));

    const page: MethanePolygonFeature[] = Array.isArray(data?.features) ? data.features : [];
    allFeatures.push(...page);

    if (!data?.exceededTransferLimit || page.length < pageSize) break;
    offset += pageSize;
  }

  return allFeatures;
}

let _cache: MethaneRasterRecord[] | null = null;
let _featurePromise: Promise<MethanePolygonFeature[]> | null = null;

export function clearMethaneCache() {
  _cache = null;
  _featurePromise = null;
}

export async function queryMethanePolygonFeatures(
  signal?: AbortSignal
): Promise<MethanePolygonFeature[]> {
  throwIfAborted(signal);

  if (_featurePromise) return _featurePromise;

  _featurePromise = (async () => {
    const errors: string[] = [];

    for (const baseUrl of POLYGON_FEATURE_SERVERS) {
      // 1. FeatureLayer с base URL — auto-discover слоя + токен сессии
      try {
        return await queryWithFeatureLayer(baseUrl, signal);
      } catch (err) {
        if (isAbortError(err)) throw err;
        errors.push(`FeatureLayer ${baseUrl} -> ${normalizeError(err)}`);
      }

      // 2. Resolve layer URL через FeatureServer info, затем REST-запрос
      try {
        const layerUrl = await resolveLayerUrl(baseUrl, signal);
        return await queryWithRest(layerUrl, signal);
      } catch (err) {
        if (isAbortError(err)) throw err;
        errors.push(`REST ${baseUrl} -> ${normalizeError(err)}`);
      }
    }

    throw new Error(
      'Не удалось загрузить полигоны CH₄. ' +
      'FeatureServer недоступен из браузера или требует ArcGIS-авторизацию. ' +
      errors.join(' || ')
    );
  })();

  try {
    return await _featurePromise;
  } catch (err) {
    _featurePromise = null;
    throw err;
  }
}

export async function fetchMethaneRasters(
  signal?: AbortSignal
): Promise<MethaneRasterRecord[]> {
  if (_cache) return _cache;

  const features = await queryMethanePolygonFeatures(signal);
  if (!Array.isArray(features)) return [];

  const result = features.map((f: any): MethaneRasterRecord => {
    const a = f.attributes ?? {};

    const { year: derivedYear, date } = parseDate(a.time ?? a.TIME ?? a.date ?? a.DATE);
    const { time, hour } = parseHour(a.hour ?? a.HOUR);
    const year = parseYear(a.year ?? a.YEAR) ?? derivedYear;

    const rawAreaField = findAttr(
      a,
      'st_area(shape)',
      'area',
      'AREA',
      'Area',
      'shape_area',
      'Shape_Area'
    );

    const areaKm2: number | null =
      rawAreaField != null
        ? rawAreaField > 100
          ? +(rawAreaField / 1_000_000).toFixed(6)
          : +rawAreaField
        : null;

    const areaM2 = areaKm2 != null ? Math.round(areaKm2 * 1_000_000) : 0;

    let bbox = { xmin: 0, ymin: 0, xmax: 0, ymax: 0 };
    if (f.geometry?.rings) {
      bbox = bboxFromRings(f.geometry.rings);
    } else if (f.geometry?.x != null) {
      bbox = {
        xmin: f.geometry.x,
        ymin: f.geometry.y,
        xmax: f.geometry.x,
        ymax: f.geometry.y,
      };
    }

    return {
      objectId: a.OBJECTID ?? a.objectid ?? 0,
      name: a.Name ?? a.name ?? a.enh_tif ?? '',
      centerX: +((bbox.xmin + bbox.xmax) / 2).toFixed(5),
      centerY: +((bbox.ymin + bbox.ymax) / 2).toFixed(5),
      areaM2,
      areaHa: +(areaM2 / 10_000).toFixed(2),
      year,
      date,
      time,
      hour,
      ...bbox,
      max_enh: toNum(a.max_enh ?? a.MAX_ENH) ?? toNum(a.enh_tif) ?? null,
      mean_ch: toNum(a.mean_ch ?? a.MEAN_CH) ?? null,
      area: areaKm2,
      viloyat: a.viloyat ?? a.VILOYAT ?? null,
      tuman: a.tuman ?? a.TUMAN ?? null,
      uz_cyrl: a.uz_cyrl ?? a.UZ_CYRL ?? null,
      ru: a.ru ?? a.RU ?? null,
      en: a.en ?? a.EN ?? null,
    };
  });

  _cache = result;
  return result;
}
