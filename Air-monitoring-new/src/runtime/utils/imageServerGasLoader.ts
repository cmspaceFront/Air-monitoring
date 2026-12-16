import { fetchImageServer } from './imageServerSessionAuth';
import { fetchArcgisJson, queryRasterNamesPaged } from './arcgisQuery';

/**
 * Утилиты для работы с ImageServer для газов (CH4, CO, NO2, HCHO, O3, AERAI, SO2)
 * Формат имени растра: {GAS}_YYYY-MM-DD (например, CH4_2025-11-20, CO_2025-11-20)
 */

/** Кеш имён/OBJECTID растров: url|param|date → info | null */
const rasterNameCache = new Map<string, string>();
const rasterInfoCache = new Map<string, { name: string; objectId: number } | null>();
const rasterMissExpires = new Map<string, number>();
const rasterLookupFailures = new Set<string>();
const NEGATIVE_TTL_MS = 15000; // Real absence is rechecked, never permanent.
/** In-flight dedupe для параллельных getRasterInfo */
const rasterInfoInflight = new Map<string, Promise<{ name: string; objectId: number } | null>>();
/** Кеш списка дат по ImageServer URL */
const gasDatesCache = new Map<string, { dates: string[]; expires: number }>();
const GAS_DATES_TTL_MS = 5 * 60 * 1000;
/** In-flight dedupe для getAvailableGasDates */
const gasDatesInflight = new Map<string, Promise<string[]>>();

const rasterCacheKey = (imageServerUrl: string, parameter: string, date: string) =>
  `${imageServerUrl}|${parameter}|${date}`;

/** A request failure is not evidence that the raster is absent. */
export function didRasterLookupFail(imageServerUrl: string, parameter: string, date: string): boolean {
  return rasterLookupFailures.has(rasterCacheKey(imageServerUrl, parameter, date));
}

function cachedRasterInfo(key: string): { name: string; objectId: number } | null | undefined {
  if (!rasterInfoCache.has(key)) return undefined;
  if (rasterInfoCache.get(key) === null && Date.now() >= (rasterMissExpires.get(key) ?? 0)) {
    rasterInfoCache.delete(key);
    rasterMissExpires.delete(key);
    return undefined;
  }
  return rasterInfoCache.get(key) ?? null;
}


/** Синхронно: undefined = ещё не запрашивали, null = растра нет */
export function peekRasterInfo(
  imageServerUrl: string,
  parameter: string,
  date: string,
): { name: string; objectId: number } | null | undefined {
  const key = rasterCacheKey(imageServerUrl, parameter, date);
  return cachedRasterInfo(key);
}

/**
 * Получает список доступных растров из ImageServer для газов
 * @param imageServerUrl URL ImageServer
 * @param parameter код газа (O3, AERAI, …) — чтобы отсечь overview tile_* из каталога
 * @returns Массив имен растров
 */
export async function getAvailableGasRasters(
  imageServerUrl: string,
  parameter?: string
): Promise<string[]> {
  const gas = parameter && /^[A-Z0-9]+$/i.test(parameter) ? parameter.toUpperCase() : null;
  const where = gas ? `Category = 1 AND Name LIKE '${gas}_%'` : 'Category = 1';
  // Let errors propagate: a failed query must not become an empty calendar.
  return queryRasterNamesPaged(imageServerUrl, where);
}

/**
 * Парсит имя растра газа и возвращает дату
 * Формат: {GAS}_YYYY-MM-DD или {GAS}_YYYY-MM-DD_ADS (например, CH4_2025-11-20 или CH4_2025-12-02_ADS)
 * @param rasterName Имя растра
 * @returns Дата в формате YYYY-MM-DD или null если формат неверный
 */
export function parseGasRasterName(rasterName: string): string | null {
  // Формат: {GAS}_YYYY-MM-DD или {GAS}_YYYY-MM-DD_ADS
  const match = rasterName.match(/^[A-Z0-9]+_(\d{4}-\d{2}-\d{2})(?:_[A-Z0-9]+)?$/);
  
  if (!match) {
    return null;
  }

  return match[1]; // Возвращаем дату YYYY-MM-DD
}

/**
 * Получает доступные даты из списка растров для газов
 * @param imageServerUrl URL ImageServer
 * @param parameter код газа — для фильтрации tile_* в каталоге (важно для O3/AERAI)
 * @returns Массив доступных дат в формате YYYY-MM-DD
 */
export async function getAvailableGasDates(
  imageServerUrl: string,
  parameter?: string
): Promise<string[]> {
  const cacheKey = parameter ? `${imageServerUrl}|${parameter}` : imageServerUrl;
  const cached = gasDatesCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.dates;

  const inflight = gasDatesInflight.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const rasterNames = await getAvailableGasRasters(imageServerUrl, parameter);
      const datesSet = new Set<string>();
      rasterNames.forEach(name => {
        const date = parseGasRasterName(name);
        if (date) datesSet.add(date);
      });
      const dates = Array.from(datesSet).sort();
      // Do not overwrite a known good calendar with an intermittent empty response.
      if (dates.length) {
        gasDatesCache.set(cacheKey, { dates, expires: Date.now() + GAS_DATES_TTL_MS });
        return dates;
      }
      return cached?.dates ?? [];
    } catch {
      return cached?.dates ?? [];
    } finally {
      gasDatesInflight.delete(cacheKey);
    }
  })();

  gasDatesInflight.set(cacheKey, promise);
  return promise;
}

/**
 * Один query: Name + OBJECTID. ADS приоритетнее plain.
 * LockRaster по OBJECTID быстрее Attribute+where (ESRI mosaic rules).
 */
export async function getRasterInfo(
  imageServerUrl: string,
  parameter: string,
  date: string
): Promise<{ name: string; objectId: number } | null> {
  const cacheKey = rasterCacheKey(imageServerUrl, parameter, date);
  const cached = cachedRasterInfo(cacheKey);
  if (cached !== undefined) return cached;

  const inflight = rasterInfoInflight.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const rasterNameWithADS = `${parameter}_${date}_ADS`;
    const rasterNameWithoutSuffix = `${parameter}_${date}`;
    try {
      const params = new URLSearchParams({
        where: `(Name = '${rasterNameWithADS}' OR Name = '${rasterNameWithoutSuffix}') AND Category = 1`,
        outFields: 'OBJECTID,Name', returnGeometry: 'false',
        resultRecordCount: '2', f: 'json'
      });
      const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`, {
        retryEmptyFeatures: true,
      });
      if (!Array.isArray(data.features)) throw new Error('Invalid raster query response');

      let ads: { name: string; objectId: number } | null = null;
      let plain: { name: string; objectId: number } | null = null;
      for (const feature of data.features) {
        const name = feature?.attributes?.Name;
        const objectId = feature?.attributes?.OBJECTID ?? feature?.attributes?.objectid;
        if (!name || objectId == null || !Number.isFinite(Number(objectId))) continue;
        const info = { name: String(name), objectId: Number(objectId) };
        if (name === rasterNameWithADS) ads = info;
        else if (name === rasterNameWithoutSuffix) plain = info;
      }

      const resolved = ads || plain;
      rasterLookupFailures.delete(cacheKey);
      rasterInfoCache.set(cacheKey, resolved);
      if (resolved) {
        rasterNameCache.set(cacheKey, resolved.name);
        rasterMissExpires.delete(cacheKey);
      } else {
        rasterMissExpires.set(cacheKey, Date.now() + NEGATIVE_TTL_MS);
        rasterNameCache.delete(cacheKey);
      }
      return resolved;
    } catch {
      // HTTP 200 + ArcGIS error, timeout and network errors are retryable later.
      rasterLookupFailures.add(cacheKey);
      return null;
    } finally {
      rasterInfoInflight.delete(cacheKey);
    }
  })();
  rasterInfoInflight.set(cacheKey, promise);
  return promise;
}

/**
 * Получает имя растра для указанного параметра и даты
 * Проверяет оба варианта параллельно: с суффиксом _ADS и без него
 * @param imageServerUrl URL ImageServer
 * @param parameter Параметр (например, CH4, CO, NO2)
 * @param date Дата в формате YYYY-MM-DD
 * @returns Имя растра или null если растр не найден
 */
export async function getRasterName(imageServerUrl: string, parameter: string, date: string): Promise<string | null> {
  const key = rasterCacheKey(imageServerUrl, parameter, date);
  const cached = cachedRasterInfo(key);
  if (cached !== undefined) return cached?.name ?? null;
  return (await getRasterInfo(imageServerUrl, parameter, date))?.name ?? null;
}

/**
 * Быстро получить последнюю доступную дату газа (1 query, без полного каталога).
 * Критично для CH4/O3/AERAI: «сегодня» часто ещё нет растра.
 */
export async function getLatestGasDate(
  imageServerUrl: string,
  parameter: string
): Promise<string | null> {
  const cacheKey = `${imageServerUrl}|${parameter}`;
  const cachedDates = gasDatesCache.get(cacheKey)?.dates;
  if (cachedDates?.length) return cachedDates[cachedDates.length - 1];

  try {
    const gas = parameter.toUpperCase();
    const params = new URLSearchParams({
      where: `Category = 1 AND Name LIKE '${gas}_%'`,
      outFields: 'Name',
      returnGeometry: 'false',
      resultRecordCount: '1',
      orderByFields: 'Name DESC',
      f: 'json'
    });
    const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`, {
      retryEmptyFeatures: true,
    });
    const name = data?.features?.[0]?.attributes?.Name;
    return typeof name === 'string' ? parseGasRasterName(name) : null;
  } catch {
    return null;
  }
}

/**
 * Вернуть preferredDate если растр есть, иначе последнюю доступную дату.
 */
export async function ensureGasDate(
  imageServerUrl: string,
  parameter: string,
  preferredDate?: string
): Promise<string | null> {
  if (preferredDate) {
    const peek = peekRasterInfo(imageServerUrl, parameter, preferredDate);
    if (peek?.name) return preferredDate;
    if (peek === null) {
      return getLatestGasDate(imageServerUrl, parameter);
    }
    const info = await getRasterInfo(imageServerUrl, parameter, preferredDate);
    if (info?.name) return preferredDate;
    if (didRasterLookupFail(imageServerUrl, parameter, preferredDate)) return null;
  }
  return getLatestGasDate(imageServerUrl, parameter);
}

/** Мгновенный прогрев одного газа (AERAI/O3 — тяжёлые) */
export function prefetchGasRasterPriority(
  imageServerUrl: string,
  parameter: string,
  date?: string,
): void {
  void (async () => {
    try {
      const d =
        date && peekRasterInfo(imageServerUrl, parameter, date) !== null
          ? date
          : await getLatestGasDate(imageServerUrl, parameter);
      if (d) await getRasterInfo(imageServerUrl, parameter, d);
      void getAvailableGasDates(imageServerUrl, parameter);
    } catch {
      // ignore
    }
  })();
}

/** Прогрев растра для конкретной даты — без getLatestGasDate (быстро для календаря) */
export function prefetchGasRasterForDate(
  imageServerUrl: string,
  parameter: string,
  date: string,
): void {
  if (!date || peekRasterInfo(imageServerUrl, parameter, date) !== undefined) return;
  void getRasterInfo(imageServerUrl, parameter, date);
}

/** Соседние дни ±radius — при наведении/выборе в календаре */
export function prefetchAdjacentGasDates(
  imageServerUrl: string,
  parameter: string,
  centerDate: string,
  radius = 3,
): void {
  const base = new Date(`${centerDate}T12:00:00`);
  if (Number.isNaN(base.getTime())) return;
  for (let i = -radius; i <= radius; i++) {
    if (i === 0) continue;
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    const ds = d.toISOString().slice(0, 10);
    prefetchGasRasterForDate(imageServerUrl, parameter, ds);
  }
}

/** Фоновый прогрев кеша дат/растров — параллельно, без очереди */
export function prefetchGasRasterCaches(
  gasUrls: Array<{ url: string; parameter: string }>,
  date?: string
): void {
  if (!gasUrls.length) return;
  void Promise.all(
    gasUrls.map(async ({ url, parameter }) => {
      try {
        const latest = await getLatestGasDate(url, parameter);
        void getAvailableGasDates(url, parameter);
        const peek = date ? peekRasterInfo(url, parameter, date) : undefined;
        const d =
          date && peek !== undefined
            ? (peek?.name ? date : latest)
            : (date && (await getRasterInfo(url, parameter, date)) ? date : latest);
        if (d) await getRasterInfo(url, parameter, d);
      } catch {
        // ignore
      }
    }),
  );
}

/**
 * Получает уникальные значения из растра для фильтрации цветов легенды
 * Получает все реальные пиксели растра используя exportImage с returnPixelValues
 * @param imageServerUrl URL ImageServer
 * @param rasterName Имя растра
 * @param region Код региона (игнорируется, используется весь растр)
 * @param minValue Минимальное значение диапазона (не используется)
 * @param maxValue Максимальное значение диапазона (не используется)
 * @returns Объект с массивом уникальных реальных значений и флагом hasNoData, или null при ошибке
 */
export interface RasterUniqueValuesResult {
  uniqueValues: number[];
  hasNoData: boolean;
}

export async function getRasterUniqueValues(
  imageServerUrl: string,
  rasterName: string,
  region?: string,
  minValue?: number,
  maxValue?: number
): Promise<RasterUniqueValuesResult | null> {
  // Используем тот же метод, что и fallback - identify запросы через сетку точек
  // Это более надежно, чем exportImage, который возвращает HTML
  return await getRasterUniqueValuesFallback(imageServerUrl, rasterName);
}

/**
 * Fallback метод получения уникальных значений через identify запросы
 * Используется если exportImage не работает
 */
async function getRasterUniqueValuesFallback(
  imageServerUrl: string,
  rasterName: string
): Promise<RasterUniqueValuesResult | null> {
  try {
    // Получаем метаданные для extent
    const metadataResponse = await fetchImageServer(`${imageServerUrl}?f=json`);
    if (!metadataResponse.ok) {
      return null;
    }
    const metadata = await metadataResponse.json();
    
    if (!metadata.extent) {
      return null;
    }
    
    const extent = metadata.extent;
    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Используем сетку точек для получения значений
    const sampleSize = 20; // Увеличиваем для лучшего покрытия
    const values: number[] = [];
    let hasNoData = false;
    const batchSize = 30;
    const samplePoints: Array<{ x: number; y: number }> = [];
    
    for (let i = 0; i < sampleSize; i++) {
      for (let j = 0; j < sampleSize; j++) {
        const x = extent.xmin + (extent.xmax - extent.xmin) * (j / (sampleSize - 1));
        const y = extent.ymin + (extent.ymax - extent.ymin) * (i / (sampleSize - 1));
        samplePoints.push({ x, y });
      }
    }
    
    for (let i = 0; i < samplePoints.length; i += batchSize) {
      const batch = samplePoints.slice(i, i + batchSize);
      
      const batchPromises = batch.map(async (point) => {
        try {
          const params = new URLSearchParams({
            geometry: JSON.stringify({
              x: point.x,
              y: point.y,
              spatialReference: { wkid: 4326 }
            }),
            geometryType: 'esriGeometryPoint',
            returnGeometry: 'false',
            returnCatalogItems: 'false',
            mosaicRule: JSON.stringify(mosaicRule),
            f: 'json'
          });

          const url = `${imageServerUrl}/identify?${params.toString()}`;
          const response = await fetchImageServer(url, { 
            signal: AbortSignal.timeout(2000)
          });
          
          if (response.ok) {
            const data = await response.json();
            let value: number | null = null;
            let isNoData = false;
            
            if (data.value !== undefined && data.value !== null) {
              if (typeof data.value === 'string' && (data.value === 'NoData' || data.value.toLowerCase() === 'nodata')) {
                isNoData = true;
                value = null;
              } else {
                const numValue = parseFloat(data.value);
                if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
              }
            } else if (data.properties?.value !== undefined) {
              const numValue = parseFloat(data.properties.value);
              if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
            } else if (data.values && Array.isArray(data.values) && data.values.length > 0) {
              const numValue = parseFloat(data.values[0]);
              if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
            }

            return { value, isNoData };
          }
        } catch (error) {
          // Игнорируем ошибки
        }
        return { value: null, isNoData: false };
      });
      
      const batchResults = await Promise.allSettled(batchPromises);
      batchResults.forEach(result => {
        if (result.status === 'fulfilled') {
          const { value, isNoData } = result.value;
          if (isNoData) {
            hasNoData = true;
          } else if (value !== null && !isNaN(value) && isFinite(value)) {
            values.push(value);
          }
        }
      });
    }

    if (values.length === 0 && !hasNoData) {
      return null;
    }

    // Создаем Set уникальных значений
    const uniqueValuesSet = new Set<number>();
    values.forEach(value => {
      uniqueValuesSet.add(value);
    });

    const uniqueValues = Array.from(uniqueValuesSet).sort((a, b) => a - b);
    
    return {
      uniqueValues,
      hasNoData
    };
  } catch (error) {
    return null;
  }
}

/**
 * Получает статистику (min, max) для указанного растра
 * Сначала 1 запрос computeStatisticsHistograms; fallback — редкая сетка identify
 * @param imageServerUrl URL ImageServer
 * @param rasterName Имя растра
 * @param region Код региона (игнорируется, используется весь растр)
 * @returns Объект с min и max значениями или null при ошибке
 */
export async function getRasterStatistics(
  imageServerUrl: string,
  rasterName: string,
  region?: string,
  signal?: AbortSignal
): Promise<{ min: number; max: number } | null> {
  try {
    if (signal?.aborted) return null;

    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Быстрый путь: один серверный запрос вместо сотен identify
    try {
      const statsParams = new URLSearchParams({
        mosaicRule: JSON.stringify(mosaicRule),
        f: 'json'
      });
      const statsResp = await fetchImageServer(
        `${imageServerUrl}/computeStatisticsHistograms?${statsParams.toString()}`,
        { signal }
      );
      if (statsResp.ok) {
        const statsData = await statsResp.json();
        const stats =
          statsData?.statistics?.[0] ||
          statsData?.statistics?.[0]?.statistics ||
          (Array.isArray(statsData?.statistics) ? statsData.statistics[0] : null);

        const min = stats?.min ?? stats?.minimum;
        const max = stats?.max ?? stats?.maximum;
        if (
          typeof min === 'number' &&
          typeof max === 'number' &&
          Number.isFinite(min) &&
          Number.isFinite(max)
        ) {
          return { min, max };
        }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return null;
      // fallback ниже
    }

    if (signal?.aborted) return null;

    const metadataResponse = await fetchImageServer(`${imageServerUrl}?f=json`, { signal });
    if (!metadataResponse.ok) {
      return null;
    }

    let metadata: any;
    try {
      const text = await metadataResponse.text();
      if (text.trim().startsWith('<')) {
        return null;
      }
      metadata = JSON.parse(text);
    } catch (error) {
      return null;
    }

    if (!metadata.extent) {
      return null;
    }

    const extent = metadata.extent;
    // Редкая сетка: 8×8 = 64 точки вместо 25×25 = 625
    const sampleSize = 8;
    const values: number[] = [];
    const batchSize = 16;
    const samplePoints: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < sampleSize; i++) {
      for (let j = 0; j < sampleSize; j++) {
        const x = extent.xmin + (extent.xmax - extent.xmin) * (j / (sampleSize - 1));
        const y = extent.ymin + (extent.ymax - extent.ymin) * (i / (sampleSize - 1));
        samplePoints.push({ x, y });
      }
    }

    for (let i = 0; i < samplePoints.length; i += batchSize) {
      if (signal?.aborted) return null;
      const batch = samplePoints.slice(i, i + batchSize);

      const batchPromises = batch.map(async (point) => {
        try {
          const params = new URLSearchParams({
            geometry: JSON.stringify({
              x: point.x,
              y: point.y,
              spatialReference: { wkid: 4326 }
            }),
            geometryType: 'esriGeometryPoint',
            returnGeometry: 'false',
            returnCatalogItems: 'false',
            mosaicRule: JSON.stringify(mosaicRule),
            f: 'json'
          });

          const url = `${imageServerUrl}/identify?${params.toString()}`;
          const response = await fetchImageServer(url, {
            signal: signal ?? AbortSignal.timeout(2000)
          });

          if (response.ok) {
            const text = await response.text();
            if (text.trim().startsWith('<')) {
              return null;
            }

            const data = JSON.parse(text);
            let value: number | null = null;

            if (data.value !== undefined && data.value !== null) {
              if (typeof data.value === 'string' && (data.value === 'NoData' || data.value.toLowerCase() === 'nodata')) {
                value = null;
              } else {
                const numValue = parseFloat(data.value);
                if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
              }
            } else if (data.properties?.value !== undefined) {
              const numValue = parseFloat(data.properties.value);
              if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
            } else if (data.values && Array.isArray(data.values) && data.values.length > 0) {
              const numValue = parseFloat(data.values[0]);
              if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
            } else if (data.pixelBlock?.pixels?.[0]?.[0] !== undefined) {
              const numValue = parseFloat(data.pixelBlock.pixels[0][0]);
              if (!isNaN(numValue) && isFinite(numValue)) value = numValue;
            }

            return value;
          }
        } catch (error) {
          // Игнорируем ошибки отдельных запросов
        }
        return null;
      });

      const batchResults = await Promise.allSettled(batchPromises);
      batchResults.forEach(result => {
        if (result.status === 'fulfilled' && result.value !== null && !isNaN(result.value) && isFinite(result.value)) {
          values.push(result.value);
        }
      });
    }

    if (values.length === 0) {
      return null;
    }

    const min = Math.min(...values);
    const max = Math.max(...values);

    return { min, max };
  } catch (error) {
    return null;
  }
}

/**
 * Альтернативный метод получения статистики через получение всех пикселей растра
 * Использует exportImage с returnPixelValues для получения всех реальных значений
 * @param imageServerUrl URL ImageServer
 * @param rasterName Имя растра
 * @returns Объект с min и max значениями или null при ошибке
 */
async function getRasterStatisticsFromPixels(
  imageServerUrl: string,
  rasterName: string
): Promise<{ min: number; max: number } | null> {
  try {
    // Получаем метаданные ImageServer для определения extent и размера пикселей
    const metadataResponse = await fetchImageServer(`${imageServerUrl}?f=json`);
    if (!metadataResponse.ok) {
      return null;
    }
    
    // Проверяем Content-Type перед парсингом
    const metadataContentType = metadataResponse.headers.get('content-type');
    let metadata: any;
    try {
      if (metadataContentType && metadataContentType.includes('application/json')) {
        metadata = await metadataResponse.json();
      } else {
        const text = await metadataResponse.text();
        if (text.trim().startsWith('<')) {
          return null;
        }
        metadata = JSON.parse(text);
      }
    } catch (error) {
      return null;
    }
    
    if (!metadata.extent) {
      return null;
    }
    
    const extent = metadata.extent;
    const minLon = extent.xmin;
    const minLat = extent.ymin;
    const maxLon = extent.xmax;
    const maxLat = extent.ymax;

    // Получаем реальный размер пикселей из метаданных растра
    let pixelSizeX: number;
    let pixelSizeY: number;
    
    if (metadata.pixelSizeX && metadata.pixelSizeY) {
      pixelSizeX = metadata.pixelSizeX;
      pixelSizeY = metadata.pixelSizeY;
    } else {
      // Если pixelSize не указан, вычисляем из extent
      const maxSize = 2000;
      const width = Math.min(maxSize, Math.ceil((maxLon - minLon) / 0.001));
      const height = Math.min(maxSize, Math.ceil((maxLat - minLat) / 0.001));
      pixelSizeX = (maxLon - minLon) / width;
      pixelSizeY = (maxLat - minLat) / height;
    }

    // Вычисляем размер изображения на основе extent и размера пикселей
    const width = Math.ceil((maxLon - minLon) / pixelSizeX);
    const height = Math.ceil((maxLat - minLat) / pixelSizeY);
    
    // Ограничиваем размер для производительности
    const maxDimension = 2000;
    const scale = Math.max(width / maxDimension, height / maxDimension, 1);
    const finalWidth = Math.ceil(width / scale);
    const finalHeight = Math.ceil(height / scale);

    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Используем exportImage с returnPixelValues для получения всех пикселей
    const requestBody = {
      bbox: [minLon, minLat, maxLon, maxLat],
      bboxSR: { wkid: 4326 },
      imageSR: { wkid: 4326 },
      size: [finalWidth, finalHeight],
      format: 'json',
      pixelType: 'F32',
      noDataInterpretation: 'esriNoDataMatchAny',
      interpolation: 'RSP_BilinearInterpolation',
      mosaicRule: mosaicRule,
      returnPixelValues: true,
      f: 'json'
    };

    const url = `${imageServerUrl}/exportImage`;
    const response = await fetchImageServer(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(30000) // 30 секунд таймаут
    });

    if (!response.ok) {
      return null;
    }

    // Проверяем Content-Type перед парсингом
    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      const text = await response.text();
      if (text.trim().startsWith('<')) {
        return null;
      }
      // Пробуем парсить как JSON даже если Content-Type не указан
      try {
        const data = JSON.parse(text);
        // Проверяем, что это действительно JSON объект, а не HTML
        if (typeof data !== 'object' || data === null) {
          return null;
        }
        // Продолжаем с data
      } catch (e) {
        return null;
      }
    }

    let data: any;
    try {
      data = await response.json();
    } catch (error) {
      // Если парсинг не удался, пробуем получить текст и проверить
      const text = await response.text();
      if (text.trim().startsWith('<')) {
        return null;
      }
      throw error;
    }
    
    // Извлекаем значения пикселей из pixelBlock (поддерживаем разные форматы)
    const values: number[] = [];
    let pixelArray: number[] | null = null;
    const noDataValue = data.pixelBlock?.noDataValue;
    
    // Проверяем pixelBlock.data (массив массивов для каждого канала)
    if (data.pixelBlock?.data && Array.isArray(data.pixelBlock.data)) {
      const firstBand = data.pixelBlock.data[0];
      if (Array.isArray(firstBand)) {
        // Проверяем, это 2D массив (массив строк) или 1D массив
        if (firstBand.length > 0 && Array.isArray(firstBand[0])) {
          // 2D массив -> 1D (row-major order)
          const flatArray: number[] = [];
          for (let row of firstBand) {
            if (Array.isArray(row)) {
              flatArray.push(...row);
            } else {
              flatArray.push(row);
            }
          }
          pixelArray = flatArray;
        } else {
          // 1D массив
          pixelArray = firstBand;
        }
      }
    }
    // Альтернативный формат: pixelBlock.pixels
    else if (data.pixelBlock?.pixels && Array.isArray(data.pixelBlock.pixels)) {
      const firstBand = data.pixelBlock.pixels[0];
      if (Array.isArray(firstBand)) {
        if (firstBand.length > 0 && Array.isArray(firstBand[0])) {
          // 2D массив -> 1D
          const flatArray: number[] = [];
          for (let row of firstBand) {
            if (Array.isArray(row)) {
              flatArray.push(...row);
            } else {
              flatArray.push(row);
            }
          }
          pixelArray = flatArray;
        } else {
          pixelArray = firstBand;
        }
      }
    }
    // Еще один вариант: pixelBlock.pixelData
    else if (data.pixelBlock?.pixelData) {
      if (typeof data.pixelBlock.pixelData === 'string') {
        try {
          const binaryString = atob(data.pixelBlock.pixelData);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          const floatArray = new Float32Array(bytes.buffer);
          pixelArray = Array.from(floatArray);
        } catch (e) {
          // Игнорируем ошибку декодирования
        }
      } else if (Array.isArray(data.pixelBlock.pixelData)) {
        pixelArray = data.pixelBlock.pixelData;
      }
    }
    // Проверяем pixelData на верхнем уровне
    else if (data.pixelData) {
      if (typeof data.pixelData === 'string') {
        try {
          const binaryString = atob(data.pixelData);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          const floatArray = new Float32Array(bytes.buffer);
          pixelArray = Array.from(floatArray);
        } catch (e) {
          // Игнорируем ошибку
        }
      } else if (Array.isArray(data.pixelData)) {
        pixelArray = data.pixelData;
      }
    }
    // Проверяем values
    else if (data.values && Array.isArray(data.values)) {
      pixelArray = data.values;
    }
    
    // Обрабатываем извлеченные значения
    if (pixelArray && pixelArray.length > 0) {
      for (let i = 0; i < pixelArray.length; i++) {
        const value = pixelArray[i];
        
        // Пропускаем NoData значения
        if (value === noDataValue || value === null || value === undefined || 
            (typeof value === 'number' && (!isFinite(value) || isNaN(value) || Math.abs(value) > 1e10))) {
          continue;
        }
        
        const numValue = typeof value === 'number' ? value : parseFloat(value);
        if (isFinite(numValue) && !isNaN(numValue)) {
          values.push(numValue);
        }
      }
    }

    if (values.length === 0) {
      return null;
    }

    const min = Math.min(...values);
    const max = Math.max(...values);
    
    return { min, max };
  } catch (error) {
    return null;
  }
}

/**
 * Получает значение газа в указанной точке
 * @param imageServerUrl URL ImageServer
 * @param parameter Параметр (например, CH4, CO, NO2)
 * @param point Точка с координатами
 * @param date Дата в формате YYYY-MM-DD
 * @param signal AbortSignal для отмены запроса
 * @returns Значение газа или null при ошибке
 */
export async function identifyGas(
  imageServerUrl: string,
  parameter: string,
  point: { longitude: number; latitude: number },
  date: string,
  signal?: AbortSignal
): Promise<number | null> {
  try {
    // Получаем имя растра для указанной даты
    const rasterName = await getRasterName(imageServerUrl, parameter, date);
    
    if (!rasterName) {
      return null;
    }

    // Создаем mosaicRule для выбора конкретного растра
    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Параметры для identify запроса
    const params = new URLSearchParams({
      geometry: JSON.stringify({
        x: point.longitude,
        y: point.latitude,
        spatialReference: { wkid: 4326 }
      }),
      geometryType: 'esriGeometryPoint',
      returnGeometry: 'false',
      returnCatalogItems: 'false',
      mosaicRule: JSON.stringify(mosaicRule),
      f: 'json'
    });

    const url = `${imageServerUrl}/identify?${params.toString()}`;
    const fetchOptions: RequestInit = {};
    if (signal) {
      fetchOptions.signal = signal;
    }
    
    const response = await fetchImageServer(url, fetchOptions);
    
    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    
    // Извлекаем значение из ответа (аналогично getRasterStatisticsAlternative)
    let value: number | null = null;
    
    if (data.value !== undefined && data.value !== null) {
      if (typeof data.value === 'string' && (data.value === 'NoData' || data.value.toLowerCase() === 'nodata')) {
        value = null;
      } else {
        const numValue = parseFloat(data.value);
        if (!isNaN(numValue)) value = numValue;
      }
    } else if (data.properties?.value !== undefined) {
      const numValue = parseFloat(data.properties.value);
      if (!isNaN(numValue)) value = numValue;
    } else if (data.values && Array.isArray(data.values) && data.values.length > 0) {
      const numValue = parseFloat(data.values[0]);
      if (!isNaN(numValue)) value = numValue;
    } else if (data.pixelBlock?.pixels && Array.isArray(data.pixelBlock.pixels) && data.pixelBlock.pixels.length > 0) {
      const pixelValue = data.pixelBlock.pixels[0];
      if (Array.isArray(pixelValue) && pixelValue.length > 0) {
        const numValue = parseFloat(pixelValue[0]);
        if (!isNaN(numValue)) value = numValue;
      }
    }

    const result = value !== null && !isNaN(value) && isFinite(value) ? value : null;
    return result;
  } catch (error) {
    return null;
  }
}

// ============ DEBOUNCE ДЛЯ ЗАПРОСОВ ЗНАЧЕНИЙ ГАЗА ============
let pendingGasRequest: {
  point: { longitude: number; latitude: number };
  parameter: string;
  date: string;
  resolve: (value: number | null) => void;
  reject: (error: any) => void;
  abortController: AbortController;
} | null = null;

let debounceGasTimer: NodeJS.Timeout | null = null;

const DEBOUNCE_GAS_DELAY = 100; // Запрос после 100мс остановки курсора

/**
 * Debounced версия identifyGas
 * Запрос отправляется только после того, как курсор остановился на DEBOUNCE_GAS_DELAY мс
 */
export function identifyGasDebounced(
  imageServerUrl: string,
  parameter: string,
  point: { longitude: number; latitude: number },
  date: string
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    // Отменяем предыдущий pending запрос
    if (pendingGasRequest) {
      if (pendingGasRequest.abortController) {
        pendingGasRequest.abortController.abort();
      }
      pendingGasRequest.resolve(null);
    }
    
    // Очищаем предыдущий таймер
    if (debounceGasTimer) {
      clearTimeout(debounceGasTimer);
    }
    
    // Создаем AbortController для нового запроса
    const abortController = new AbortController();
    
    // Сохраняем новый pending запрос
    pendingGasRequest = { point, parameter, date, resolve, reject, abortController };
    
    // Устанавливаем новый таймер
    debounceGasTimer = setTimeout(async () => {
      const currentRequest = pendingGasRequest;
      pendingGasRequest = null;
      debounceGasTimer = null;
      
      if (!currentRequest) return;
      
      // Проверяем, не был ли запрос отменен
      if (currentRequest.abortController?.signal.aborted) {
        currentRequest.resolve(null);
        return;
      }
      
      try {
        const value = await identifyGas(
          imageServerUrl,
          currentRequest.parameter,
          currentRequest.point,
          currentRequest.date,
          currentRequest.abortController.signal
        );
        currentRequest.resolve(value);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          currentRequest.resolve(null);
        } else {
          currentRequest.reject(error);
        }
      }
    }, DEBOUNCE_GAS_DELAY);
  });
}

/**
 * Отменяет pending запрос значения газа
 */
export function cancelPendingGasRequest(): void {
  if (pendingGasRequest) {
    if (pendingGasRequest.abortController) {
      pendingGasRequest.abortController.abort();
    }
    pendingGasRequest.resolve(null);
    pendingGasRequest = null;
  }
  
  if (debounceGasTimer) {
    clearTimeout(debounceGasTimer);
    debounceGasTimer = null;
  }
}

