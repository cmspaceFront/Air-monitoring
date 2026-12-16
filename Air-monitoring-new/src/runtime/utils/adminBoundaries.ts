import { readExbSessionToken } from './overlayPortalAuth';

/**
 * Границы регионов (вилоятов) Узбекистана и Омана.
 * Сервис закрыт (499 без token) — берём токен EXB-сессии, как у оверлеев.
 */
export const ADMIN_CONTOUR_LAYER_URL =
  'https://sgm.uzspace.uz/server/rest/services/Ecology/Uzbekistan_and_Oman_contour/MapServer/0';

export interface AdminRegionFeature {
  attributes: {
    shapeName: string;
    shapeISO: string | null;
    shapeGroup: string;
    region_soato: string;
  };
  geometry: { rings: number[][][] };
}

export interface AdminBoundaries {
  spatialReference: { wkid: number };
  features: AdminRegionFeature[];
}

/** Группа страны по первым двум цифрам SOATO: 17 — Узбекистан, 18 — ОАЭ, 19 — Оман */
const GROUP_BY_SOATO_PREFIX: Record<string, string> = {
  17: 'UZB',
  18: 'United Arab Emirates',
  19: 'Oman',
};

/**
 * Web Mercator — как у карты и у прежнего локального JSON:
 * маска / constraints / goTo получают геометрию в СК view.
 */
const OUT_WKID = 102100;
/** 50 м: контур остаётся точным, ответ лёгкий */
const MAX_ALLOWABLE_OFFSET_M = 50;

let cache: AdminBoundaries | null = null;
let inflight: Promise<AdminBoundaries | null> | null = null;

export const peekAdminBoundaries = (): AdminBoundaries | null => cache;

const normalizeFeature = (f: any): AdminRegionFeature | null => {
  const a = f?.attributes || {};
  const rings = f?.geometry?.rings;
  if (!Array.isArray(rings) || !rings.length) return null;
  const soato = String(a.region_soa ?? '').trim();
  const group =
    GROUP_BY_SOATO_PREFIX[soato.slice(0, 2)] || String(a.shapegroup ?? '').trim();
  return {
    attributes: {
      shapeName: String(a.shapename ?? '').trim(),
      shapeISO: a.shapeiso ? String(a.shapeiso).trim() : null,
      shapeGroup: group,
      region_soato: soato,
    },
    geometry: { rings },
  };
};

/** Один запрос на все регионы; кэш на всё время жизни страницы. Ошибку не кэшируем. */
export const loadAdminBoundaries = (): Promise<AdminBoundaries | null> => {
  if (cache) return Promise.resolve(cache);
  if (inflight) return inflight;

  inflight = (async () => {
    const body = new URLSearchParams({
      f: 'json',
      where: '1=1',
      outFields: 'objectid,shapename,shapeiso,shapegroup,region_soa',
      returnGeometry: 'true',
      outSR: String(OUT_WKID),
      maxAllowableOffset: String(MAX_ALLOWABLE_OFFSET_M),
      geometryPrecision: '1',
    });
    const token = readExbSessionToken();
    if (token) body.set('token', token);

    const resp = await fetch(`${ADMIN_CONTOUR_LAYER_URL}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!resp.ok) throw new Error(`contour HTTP ${resp.status}`);
    const data = await resp.json();
    if (data?.error) throw new Error(data.error.message || 'contour query failed');

    const features = (Array.isArray(data?.features) ? data.features : [])
      .map(normalizeFeature)
      .filter(Boolean) as AdminRegionFeature[];
    if (!features.length) return null;

    cache = { spatialReference: { wkid: OUT_WKID }, features };
    return cache;
  })()
    .catch(() => null)
    .finally(() => {
      inflight = null;
    });

  return inflight;
};
