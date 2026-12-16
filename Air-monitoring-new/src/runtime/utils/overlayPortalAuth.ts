import { SessionManager } from 'jimu-core';
import { loadArcGISJSAPIModules } from 'jimu-arcgis';

/** Портал, где лежат Yong'in / Eko / Geology (не путать с sgm EXB-сессией). */
export const OVERLAY_GIS_PORTAL_URL = 'https://gis.uzspace.uz/uzspace';

/** Устаревший тип — пароль в клиенте не используем; оставлен для совместимости конфига. */
export type OverlayGisAuth = {
  username?: string;
  /** @deprecated не передавать в клиент — только EXB session */
  password?: string;
};

export type OverlayPortalItemInfo = {
  id: string;
  title: string;
  type: string;
  url: string;
  /** URL через localhost proxy — без CORS и без Esri login dialog */
  proxyUrl: string;
};

type CachedToken = {
  token: string;
  expiresAt: number;
};

let cached: CachedToken | null = null;
let signInSuppressed = false;
let interceptorInstalled = false;

const asNonEmpty = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t || null;
};

/** Токен EXB / Portal-сессии (sgm Hosted) */
export const readExbSessionToken = (): string => {
  try {
    const tok = SessionManager.getInstance()?.getMainSession?.()?.token;
    if (typeof tok === 'string' && tok.trim()) return tok.trim();
  } catch {
    // ignore
  }
  try {
    const raw = localStorage.getItem('exb_auth') || sessionStorage.getItem('exb_auth');
    if (raw) {
      const j = JSON.parse(raw);
      if (typeof j?.token === 'string' && j.token.trim()) return j.token.trim();
    }
  } catch {
    // ignore
  }
  const legacy = localStorage.getItem('authToken') || sessionStorage.getItem('authToken');
  return legacy?.trim() || '';
};

/** Локальный EXB proxy → https://gis.uzspace.uz/... (нужен только для слоёв на gis) */
export const getGisProxyOrigin = (): string => {
  return '/rest/gis-uzspace';
};

export const isGisUzspaceUrl = (url: string): boolean => {
  try {
    return /gis\.uzspace\.uz$/i.test(new URL(url).hostname);
  } catch {
    return /gis\.uzspace\.uz/i.test(url);
  }
};

/** true, если хотя бы один overlay всё ещё на gis (нужен proxy + gis token) */
export const overlaysNeedGisProxy = (serviceUrls: string[]): boolean =>
  serviceUrls.some((u) => u && isGisUzspaceUrl(u));

export const toGisProxyUrl = (absoluteUrl: string): string => {
  try {
    const u = new URL(absoluteUrl);
    // sgm / любой другой хост — напрямую, без /rest/gis-uzspace
    if (!isGisUzspaceUrl(absoluteUrl)) {
      return absoluteUrl;
    }
    const path = `${getGisProxyOrigin()}${u.pathname}${u.search}`;
    // FeatureLayer лучше с абсолютным same-origin URL
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${path}`;
    }
    return path;
  } catch {
    return absoluteUrl;
  }
};

/**
 * Токен для оверлеев:
 * - слои на sgm → токен EXB-сессии (Hosted закрыты, 499 без token)
 * - слои на gis → generateToken через /rest/gis-uzspace (без пароля в клиенте — IdentityManager)
 */
export async function resolveOverlayAccessToken(
  auth: OverlayGisAuth | null | undefined,
  serviceUrls: string[],
): Promise<string> {
  if (overlaysNeedGisProxy(serviceUrls)) {
    // Пароль из конфига больше не читаем — только кэш / уже установленный interceptor
    try {
      return await getOverlayGisToken(auth);
    } catch {
      return readExbSessionToken();
    }
  }
  return readExbSessionToken();
}

/**
 * Глушим Esri sign-in dialog только для запросов к gis.uzspace.uz,
 * чтобы не ломать логин Portal в других виджетах EXB.
 */
export async function suppressEsriSignInDialog(): Promise<void> {
  if (signInSuppressed) return;
  signInSuppressed = true;

  try {
    const mods = await loadArcGISJSAPIModules(['esri/identity/IdentityManager']);
    const IM = (mods?.[0] as any)?.default || mods?.[0];
    if (!IM || typeof IM.on !== 'function') return;

    IM.on('dialog-create', (event: any) => {
      try {
        const server = String(event?.serverInfo?.server || event?.resource || '');
        if (!/gis\.uzspace\.uz/i.test(server)) return;
        if (IM.dialog) {
          IM.dialog.visible = false;
          IM.dialog.open = false;
          IM.dialog.destroy?.();
        }
      } catch {
        // ignore
      }
    });
  } catch {
    // IdentityManager в EXB иногда не резолвится — ок
  }
}

/** Rewrite all gis.uzspace.uz requests to local EXB proxy + inject token */
export async function installGisRequestInterceptor(token: string): Promise<void> {
  const [esriConfig] = await loadArcGISJSAPIModules(['esri/config']);
  const cfg = (esriConfig as any)?.default || esriConfig;
  if (!cfg?.request) return;

  if (!cfg.request.interceptors) cfg.request.interceptors = [];

  cfg.request.interceptors = cfg.request.interceptors.filter(
    (i: any) => !i.__atmosphereGisProxy
  );

  const proxyOrigin = getGisProxyOrigin();

  const interceptor: any = {
    __atmosphereGisProxy: true,
    urls: [
      /https?:\/\/gis\.uzspace\.uz/i,
      new RegExp(`^${proxyOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'),
    ],
    before: (params: any) => {
      try {
        let url = String(params.url || '');
        if (/gis\.uzspace\.uz/i.test(url)) {
          const u = new URL(url);
          url = `${proxyOrigin}${u.pathname}${u.search}`;
          params.url = url;
        }
        const q = params.requestOptions?.query || {};
        if (!q.token) q.token = token;
        params.requestOptions = { ...(params.requestOptions || {}), query: q };
      } catch {
        // ignore
      }
    },
  };

  cfg.request.interceptors.push(interceptor);
  interceptorInstalled = true;
}

const postForm = async (
  url: string,
  fields: Record<string, string>
): Promise<any> => {
  const body = new URLSearchParams(fields);
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }
  return resp.json();
};

const getJson = async (url: string): Promise<any> => {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }
  return resp.json();
};

/**
 * Токен для gis.uzspace.uz через localhost proxy (без CORS).
 * client=requestip — запрос идёт с EXB server, не из браузера.
 */
export async function getOverlayGisToken(auth?: OverlayGisAuth | null): Promise<string> {
  const now = Date.now();
  if (cached && cached.expiresAt > now + 30_000) {
    return cached.token;
  }

  const username = asNonEmpty(auth?.username);
  const password = asNonEmpty(auth?.password);
  // Пароль в клиентском конфиге запрещён — только кэш или явный server-side путь
  if (!username || !password) {
    throw new Error(
      'gis.uzspace.uz: client password disabled; use EXB session or server proxy',
    );
  }

  const tokenUrl = `${getGisProxyOrigin()}/uzspace/sharing/rest/generateToken`;

  const attempts: Array<Record<string, string>> = [
    {
      f: 'json',
      username,
      password,
      client: 'requestip',
      expiration: '120',
    },
    {
      f: 'json',
      username,
      password,
      client: 'referer',
      referer: 'https://gis.uzspace.uz',
      expiration: '120',
    },
    {
      f: 'json',
      username,
      password,
      client: 'referer',
      referer: typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3001',
      expiration: '120',
    },
  ];

  let lastError = 'generateToken failed';
  for (const fields of attempts) {
    try {
      const data = await postForm(tokenUrl, fields);
      const token = asNonEmpty(data?.token);
      if (token) {
        const expiresRaw = Number(data?.expires);
        const expiresAt =
          Number.isFinite(expiresRaw) && expiresRaw > now
            ? expiresRaw
            : now + 100 * 60 * 1000;
        cached = { token, expiresAt };
        return token;
      }
      lastError = data?.error?.message || lastError;
    } catch (err: any) {
      lastError = err?.message || String(err);
    }
  }

  throw new Error(lastError);
}

export type OverlayQueryOpts = {
  maxRecords?: number;
  /**
   * Упрощение в единицах outSR.
   * Не задавать → авто (~1 м при 4326): быстро и без «треугольников».
   * 0 = полная геометрия (медленнее).
   * 0.001° ≈ 111 м → треугольники, не использовать.
   */
  maxAllowableOffset?: number;
  /** WKID выходной СК. По умолчанию 4326. */
  outSR?: number;
  extent?: { xmin: number; ymin: number; xmax: number; ymax: number } | null;
  /** Размер страницы. Полная геология >~1000 за раз валит сервер. */
  pageSize?: number;
  /** Не брать из кэша */
  bypassCache?: boolean;
};

type PageResult = { features: any[]; exceededTransferLimit: boolean };

const overlayQueryCache = new Map<string, { ts: number; features: any[] }>();
const OVERLAY_QUERY_CACHE_TTL_MS = 15 * 60 * 1000;

const cacheKeyFor = (
  serviceLayerUrl: string,
  opts: OverlayQueryOpts,
  maxAllowableOffset: number | null,
  outSR: number
): string => {
  const e = opts.extent;
  return [
    serviceLayerUrl,
    outSR,
    maxAllowableOffset ?? 'full',
    opts.maxRecords ?? 1500,
    e ? `${e.xmin},${e.ymin},${e.xmax},${e.ymax}` : 'all',
  ].join('|');
};

async function queryOverlayFeaturesPage(
  proxyUrl: string,
  token: string,
  opts: {
    maxAllowableOffset?: number | null;
    outSR: number;
    pageSize: number;
    resultOffset: number;
    extent?: { xmin: number; ymin: number; xmax: number; ymax: number } | null;
  }
): Promise<PageResult> {
  const body = new URLSearchParams({
    f: 'json',
    where: '1=1',
    outFields: '*',
    returnGeometry: 'true',
    outSR: String(opts.outSR),
    resultRecordCount: String(opts.pageSize),
    resultOffset: String(opts.resultOffset),
  });
  if (token) body.set('token', token);
  if (typeof opts.maxAllowableOffset === 'number' && opts.maxAllowableOffset > 0) {
    body.set('maxAllowableOffset', String(opts.maxAllowableOffset));
  }
  if (opts.extent) {
    body.set('geometryType', 'esriGeometryEnvelope');
    body.set('spatialRel', 'esriSpatialRelIntersects');
    body.set('inSR', '4326');
    body.set(
      'geometry',
      JSON.stringify({
        xmin: opts.extent.xmin,
        ymin: opts.extent.ymin,
        xmax: opts.extent.xmax,
        ymax: opts.extent.ymax,
        spatialReference: { wkid: 4326 },
      })
    );
  }

  const resp = await fetch(`${proxyUrl}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!resp.ok) throw new Error(`query HTTP ${resp.status}`);
  const data = await resp.json();
  if (data?.error) throw new Error(data.error.message || 'query failed');
  return {
    features: Array.isArray(data.features) ? data.features : [],
    exceededTransferLimit: Boolean(data.exceededTransferLimit),
  };
}

async function queryOverlayFeaturesWithOffset(
  serviceLayerUrl: string,
  token: string,
  opts: OverlayQueryOpts,
  maxAllowableOffset: number | null,
  outSR: number
): Promise<any[]> {
  const maxRecords = opts.maxRecords ?? 1500;
  const pageSize = Math.min(opts.pageSize ?? 350, maxRecords);
  const proxyUrl = toGisProxyUrl(serviceLayerUrl);
  const extent = opts.extent ?? null;

  const fetchPage = (resultOffset: number, take: number) =>
    queryOverlayFeaturesPage(proxyUrl, token, {
      maxAllowableOffset,
      outSR,
      pageSize: take,
      resultOffset,
      extent,
    });

  const firstTake = Math.min(pageSize, maxRecords);
  const first = await fetchPage(0, firstTake);
  const all: any[] = [...first.features];

  if (!first.features.length) return all;
  if (!first.exceededTransferLimit && first.features.length < firstTake) {
    return all;
  }

  // Дальнейшие страницы — параллельно (по 3), быстрее чем строго по одной
  let nextOffset = first.features.length;
  const PARALLEL = 4;

  while (all.length < maxRecords) {
    const jobs: Promise<PageResult>[] = [];
    for (let i = 0; i < PARALLEL && all.length + i * pageSize < maxRecords; i++) {
      const take = Math.min(pageSize, maxRecords - (all.length + i * pageSize));
      if (take <= 0) break;
      jobs.push(fetchPage(nextOffset + i * pageSize, take));
    }
    if (!jobs.length) break;

    const pages = await Promise.all(jobs);
    let gotData = false;
    let stop = false;
    for (const page of pages) {
      if (!page.features.length) {
        stop = true;
        break;
      }
      gotData = true;
      all.push(...page.features);
      if (!page.exceededTransferLimit && page.features.length < pageSize) {
        stop = true;
        break;
      }
    }
    if (!gotData || stop || all.length >= maxRecords) break;
    nextOffset += jobs.length * pageSize;
  }

  return all.slice(0, maxRecords);
}

/**
 * Запрос оверлеев: лёгкое упрощение (~1 м) + параллельные страницы + кэш.
 * Полная геометрия 2500 разом валит сервер; 0.001° даёт треугольники.
 */
export async function queryOverlayFeatures(
  serviceLayerUrl: string,
  token: string,
  opts: OverlayQueryOpts = {}
): Promise<any[]> {
  const outSR = opts.outSR ?? 4326;

  const run = async (offset: number | null) => {
    const key = cacheKeyFor(serviceLayerUrl, opts, offset, outSR);
    if (!opts.bypassCache) {
      const hit = overlayQueryCache.get(key);
      if (hit && Date.now() - hit.ts < OVERLAY_QUERY_CACHE_TTL_MS) {
        return hit.features;
      }
    }
    const features = await queryOverlayFeaturesWithOffset(
      serviceLayerUrl,
      token,
      opts,
      offset,
      outSR
    );
    overlayQueryCache.set(key, { ts: Date.now(), features });
    return features;
  };

  if (typeof opts.maxAllowableOffset === 'number') {
    return run(opts.maxAllowableOffset > 0 ? opts.maxAllowableOffset : null);
  }

  // Сразу ~1 м (быстро + формы как в портале). Полная геометрия — только fallback.
  const offsets: Array<number | null> =
    outSR === 3857 || outSR === 102100
      ? [2, 5, null]
      : [0.00001, 0.00003, null];

  let lastError: Error | null = null;
  for (const offset of offsets) {
    try {
      return await run(offset);
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err?.message || err));
    }
  }
  throw lastError || new Error('query failed');
}

/**
 * Все атрибуты без геометрии — для таблицы на 20k+ объектов (легко и быстро).
 * Страницы грузятся параллельно.
 */
export async function queryOverlayAttributesOnly(
  serviceLayerUrl: string,
  token: string,
  opts: { maxRecords?: number; pageSize?: number; extent?: OverlayQueryOpts['extent'] } = {}
): Promise<any[]> {
  const maxRecords = opts.maxRecords ?? 25000;
  const pageSize = Math.min(opts.pageSize ?? 2000, maxRecords);
  const proxyUrl = toGisProxyUrl(serviceLayerUrl);

  const fetchPage = async (resultOffset: number, take: number) => {
    const body = new URLSearchParams({
      f: 'json',
      where: '1=1',
      outFields: '*',
      returnGeometry: 'false',
      resultRecordCount: String(take),
      resultOffset: String(resultOffset),
    });
    if (token) body.set('token', token);
    if (opts.extent) {
      body.set('geometryType', 'esriGeometryEnvelope');
      body.set('spatialRel', 'esriSpatialRelIntersects');
      body.set('inSR', '4326');
      body.set(
        'geometry',
        JSON.stringify({
          xmin: opts.extent.xmin,
          ymin: opts.extent.ymin,
          xmax: opts.extent.xmax,
          ymax: opts.extent.ymax,
          spatialReference: { wkid: 4326 },
        })
      );
    }
    const resp = await fetch(`${proxyUrl}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!resp.ok) throw new Error(`query HTTP ${resp.status}`);
    const data = await resp.json();
    if (data?.error) throw new Error(data.error.message || 'query failed');
    return {
      features: Array.isArray(data.features) ? data.features : [],
      exceededTransferLimit: Boolean(data.exceededTransferLimit),
    };
  };

  const firstTake = Math.min(pageSize, maxRecords);
  const first = await fetchPage(0, firstTake);
  const all: any[] = [...first.features];
  if (!first.features.length) return all;
  if (!first.exceededTransferLimit && first.features.length < firstTake) {
    return all;
  }

  let nextOffset = first.features.length;
  const PARALLEL = 4;
  while (all.length < maxRecords) {
    const jobs: Promise<{ features: any[]; exceededTransferLimit: boolean }>[] = [];
    for (let i = 0; i < PARALLEL && all.length + i * pageSize < maxRecords; i++) {
      const take = Math.min(pageSize, maxRecords - (all.length + i * pageSize));
      if (take <= 0) break;
      jobs.push(fetchPage(nextOffset + i * pageSize, take));
    }
    if (!jobs.length) break;
    const pages = await Promise.all(jobs);
    let gotData = false;
    let stop = false;
    for (const page of pages) {
      if (!page.features.length) {
        stop = true;
        break;
      }
      gotData = true;
      all.push(...page.features);
      if (!page.exceededTransferLimit && page.features.length < pageSize) {
        stop = true;
        break;
      }
    }
    if (!gotData || stop || all.length >= maxRecords) break;
    nextOffset += jobs.length * pageSize;
  }

  return all.slice(0, maxRecords);
}

export async function prefetchOverlayGisAuth(_auth?: OverlayGisAuth | null): Promise<string> {
  // Прогрев: sgm-сессия EXB (пароль в клиенте не используем)
  return readExbSessionToken();
}

export async function fetchOverlayPortalItem(
  itemId: string,
  token: string
): Promise<OverlayPortalItemInfo> {
  const url =
    `${getGisProxyOrigin()}/uzspace/sharing/rest/content/items/${encodeURIComponent(itemId)}` +
    `?f=json&token=${encodeURIComponent(token)}`;
  const data = await getJson(url);

  if (data?.error) {
    throw new Error(data.error.message || 'Item does not exist or is inaccessible.');
  }

  const serviceUrl = asNonEmpty(data?.url);
  if (!serviceUrl) {
    throw new Error(`Item ${itemId} has no service URL (type=${data?.type || '?'})`);
  }

  return {
    id: itemId,
    title: String(data?.title || itemId),
    type: String(data?.type || ''),
    url: serviceUrl,
    proxyUrl: toGisProxyUrl(serviceUrl),
  };
}
