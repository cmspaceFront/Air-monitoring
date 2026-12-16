import { fetchImageServer } from './imageServerSessionAuth';
import { fetchArcgisJson, queryRasterNamesPaged } from './arcgisQuery';
/**
 * Load temperature data from ArcGIS ImageServer
 * https://sgm.uzspace.uz/image/rest/services/Temperature_2025_all/ImageServer
 * 
 * ImageServer содержит растры температуры
 * Формат имени: YYYYMMDD_HH_ERA_temp (например, 20251125_00_ERA_temp)
 * 
 * ОПТИМИЗАЦИЯ: Добавлен debounce для предотвращения множества запросов при движении мыши
 */

import { localToUtc, utcToLocal } from './timeUtils';

// ============ DEBOUNCE И КЭШИРОВАНИЕ ============

// Текущий pending запрос
let pendingRequest: {
  point: { longitude: number; latitude: number };
  date?: string;
  hour?: number;
  resolve: (value: number | null) => void;
  reject: (error: any) => void;
  abortController?: AbortController;
} | null = null;

// Таймер debounce
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

// Время задержки в миллисекундах (оптимизировано для уменьшения запросов)
const DEBOUNCE_DELAY = 300;

// Кэш результатов для избежания повторных запросов
const temperatureCache = new Map<string, { value: number | null; timestamp: number }>();
const CACHE_TTL = 300000; // 5 минут (увеличено для лучшей оптимизации)
const MAX_CACHE_SIZE = 2000; // Увеличено для большего кеширования

// Границы Узбекистана для фоновой предзагрузки маленьких картинок
const PREFETCH_BOUNDS = {
  xmin: 54.99432270462663,
  ymin: 36.24625814623119,
  xmax: 73.99236145713401,
  ymax: 47.24512268715652,
};
const TEMP_PREFETCH_DELAY_MS = 60;
const TEMP_PREFETCH_IMAGE_SIZE = '4,4';

// Кэш OBJECTID растров
const rasterIdCache = new Map<string, number>();
let rasterIdCacheLoaded = false;

/**
 * Генерирует ключ кэша для точки
 */
function getCacheKey(
  point: { longitude: number; latitude: number },
  date?: string,
  hour?: number
): string {
  // Округляем координаты до 3 знаков (примерно 111 метров точности) для лучшего кеширования
  // Это уменьшает количество уникальных ключей и увеличивает вероятность попадания в кеш
  const lon = point.longitude.toFixed(3);
  const lat = point.latitude.toFixed(3);
  return `${lon},${lat},${date || ''},${hour ?? ''}`;
}

/**
 * Проверяет кэш и возвращает значение если оно актуально
 */
function checkCache(key: string): number | null | undefined {
  const cached = temperatureCache.get(key);
  if (cached && Date.now() - cached.timestamp < (cached.value === null ? 10000 : CACHE_TTL)) {
    return cached.value;
  }
  return undefined; // undefined означает "не найдено в кэше"
}

/**
 * Сохраняет значение в кэш
 */
function saveToCache(key: string, value: number | null): void {
  temperatureCache.set(key, { value, timestamp: Date.now() });

  // Очищаем старые записи если кэш слишком большой (оптимизированная очистка)
  if (temperatureCache.size > MAX_CACHE_SIZE) {
    const now = Date.now();
    const entriesToDelete: string[] = [];

    // Собираем ключи для удаления
    for (const [k, v] of temperatureCache) {
      if (now - v.timestamp > CACHE_TTL) {
        entriesToDelete.push(k);
      }
    }

    // Удаляем старые записи
    entriesToDelete.forEach(k => temperatureCache.delete(k));

    // Если всё ещё слишком много, удаляем самые старые
    if (temperatureCache.size > MAX_CACHE_SIZE) {
      const sortedEntries = Array.from(temperatureCache.entries())
        .sort((a, b) => a[1].timestamp - b[1].timestamp);
      const toRemove = sortedEntries.slice(0, temperatureCache.size - MAX_CACHE_SIZE);
      toRemove.forEach(([k]) => temperatureCache.delete(k));
    }
  }
}

/**
 * Предзагружает кэш OBJECTID растров
 */
export async function preloadRasterIdCache(imageServerUrl: string): Promise<void> {
  if (rasterIdCacheLoaded) return;

  try {
    const params = new URLSearchParams({
      where: '1=1',
      outFields: 'OBJECTID,Name',
      returnGeometry: 'false',
      f: 'json'
    });

    const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`);
    {
      if (data.features && Array.isArray(data.features)) {
        data.features.forEach((feature: any) => {
          const name = feature.attributes?.Name;
          const objectId = feature.attributes?.OBJECTID;
          if (name && objectId !== undefined) {
            rasterIdCache.set(name, objectId);
          }
        });
        rasterIdCacheLoaded = true;
      }
    }
  } catch (error) {
  }
}

/**
 * Получает OBJECTID растра из кэша или делает запрос
 */
async function getRasterObjectId(
  imageServerUrl: string,
  rasterName: string
): Promise<number | null> {
  // Проверяем кэш
  if (rasterIdCache.has(rasterName)) {
    return rasterIdCache.get(rasterName) ?? null;
  }

  // Если кэш не загружен, делаем точечный запрос
  try {
    const params = new URLSearchParams({
      where: `Name = '${rasterName}'`,
      outFields: 'OBJECTID',
      returnGeometry: 'false',
      f: 'json'
    });

    const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`);
    {
      if (data.features && data.features.length > 0) {
        const objectId = data.features[0].attributes?.OBJECTID;
        if (objectId !== undefined) {
          rasterIdCache.set(rasterName, objectId);
          return objectId;
        }
      }
    }
  } catch (error) {
    // Ignore
  }

  return null;
}

// ============ ОСНОВНЫЕ ФУНКЦИИ ============

/**
 * Получает значение температуры с debounce
 * Запрос отправляется только после того, как курсор остановился на DEBOUNCE_DELAY мс
 * 
 * @param imageServerUrl URL ImageServer
 * @param point Точка в географических координатах
 * @param date Дата в формате YYYY-MM-DD (опционально)
 * @param hour Час (0-23) (опционально)
 * @returns Promise с значением температуры или null
 */
export function identifyTemperatureDebounced(
  imageServerUrl: string,
  point: { longitude: number; latitude: number },
  date?: string,
  hour?: number
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    // Проверяем кэш сначала
    const cacheKey = getCacheKey(point, date, hour);
    const cachedValue = checkCache(cacheKey);
    if (cachedValue !== undefined) {
      resolve(cachedValue);
      return;
    }

    // Отменяем предыдущий pending запрос
    if (pendingRequest) {
      if (pendingRequest.abortController) {
        pendingRequest.abortController.abort();
      }
      pendingRequest.resolve(null); // Разрешаем с null чтобы не было ошибок
    }

    // Очищаем предыдущий таймер
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }

    // Создаем AbortController для нового запроса
    const abortController = new AbortController();

    // Сохраняем новый pending запрос
    pendingRequest = { point, date, hour, resolve, reject, abortController };

    // Устанавливаем новый таймер
    debounceTimer = setTimeout(async () => {
      const currentRequest = pendingRequest;
      pendingRequest = null;
      debounceTimer = null;

      if (!currentRequest) return;

      // Проверяем, не был ли запрос отменен
      if (currentRequest.abortController?.signal.aborted) {
        currentRequest.resolve(null);
        return;
      }

      try {
        const value = await identifyTemperature(
          imageServerUrl,
          currentRequest.point,
          currentRequest.date,
          currentRequest.hour,
          currentRequest.abortController?.signal
        );

        // Сохраняем в кэш
        const key = getCacheKey(currentRequest.point, currentRequest.date, currentRequest.hour);
        saveToCache(key, value);

        currentRequest.resolve(value);
      } catch (error) {
        // Игнорируем ошибки отмененных запросов
        if (error instanceof Error && error.name === 'AbortError') {
          currentRequest.resolve(null);
        } else {
          currentRequest.reject(error);
        }
      }
    }, DEBOUNCE_DELAY);
  });
}

/**
 * Отменяет текущий pending запрос (вызывать при уходе курсора с карты)
 */
export function cancelPendingTemperatureRequest(): void {
  if (pendingRequest) {
    if (pendingRequest.abortController) {
      pendingRequest.abortController.abort();
    }
    pendingRequest.resolve(null);
    pendingRequest = null;
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

/**
 * Очищает кэш температуры (вызывать при смене даты/часа)
 */
export function clearTemperatureCache(): void {
  temperatureCache.clear();
}

/**
 * Получает значение температуры из ImageServer для заданной точки
 * (оригинальная функция без debounce - для случаев когда нужен немедленный запрос)
 * 
 * @param imageServerUrl URL ImageServer
 * @param point Точка в географических координатах
 * @param date Дата в формате YYYY-MM-DD (опционально, для фильтрации растра)
 * @param hour Час (0-23) (опционально, для фильтрации растра)
 * @returns Значение температуры или null
 */
export async function identifyTemperature(
  imageServerUrl: string,
  point: { longitude: number; latitude: number },
  date?: string,
  hour?: number,
  signal?: AbortSignal
): Promise<number | null> {
  try {
    // Формируем mosaic rule если указаны дата и час
    let mosaicRule: any = null;
    if (date && hour !== undefined) {
      const { utcDate, utcHour } = localToUtc(date, hour);
      const dateStr = utcDate.replace(/-/g, ''); // YYYYMMDD
      const hourStr = utcHour.toString().padStart(2, '0'); // HH

      // Определяем имя растра с приоритетом ERA над GFS
      const eraRasterName = `${dateStr}_${hourStr}_ERA_temp`;
      const gfsRasterName = `${dateStr}_${hourStr}_GFS_temp`;

      let selectedRasterName: string | null = null;
      let rasterObjectId: number | null = null;

      // Сначала проверяем ERA (приоритет выше)
      // Проверяем в кэше
      if (rasterIdCache.has(eraRasterName)) {
        rasterObjectId = rasterIdCache.get(eraRasterName) ?? null;
        selectedRasterName = eraRasterName;
      } else {
        // Проверяем на сервере
        try {
          const eraParams = new URLSearchParams({
            where: `Name = '${eraRasterName}'`,
            returnCountOnly: 'true',
            f: 'json'
          });
          const eraUrl = `${imageServerUrl}/query?${eraParams.toString()}`;
          const eraData = await fetchArcgisJson(eraUrl);
          {
            const eraCount = eraData.count ?? eraData.featureCount ?? 0;
            if (eraCount > 0) {
              // Пробуем получить objectId
              rasterObjectId = await getRasterObjectId(imageServerUrl, eraRasterName);
              selectedRasterName = eraRasterName;
            }
          }
        } catch (error) {
          // Игнорируем ошибки проверки ERA
        }
      }

      // Если ERA не найден, проверяем GFS
      if (!selectedRasterName) {
        // Проверяем в кэше
        if (rasterIdCache.has(gfsRasterName)) {
          rasterObjectId = rasterIdCache.get(gfsRasterName) ?? null;
          selectedRasterName = gfsRasterName;
        } else {
          // Проверяем на сервере
          try {
            const gfsParams = new URLSearchParams({
              where: `Name = '${gfsRasterName}'`,
              returnCountOnly: 'true',
              f: 'json'
            });
            const gfsUrl = `${imageServerUrl}/query?${gfsParams.toString()}`;
            const gfsData = await fetchArcgisJson(gfsUrl);
            {
              const gfsCount = gfsData.count ?? gfsData.featureCount ?? 0;
              if (gfsCount > 0) {
                // Пробуем получить objectId
                rasterObjectId = await getRasterObjectId(imageServerUrl, gfsRasterName);
                selectedRasterName = gfsRasterName;
              }
            }
          } catch (error) {
            // Игнорируем ошибки проверки GFS
          }
        }
      }

      // Если ни ERA, ни GFS не найдены, пробуем старые варианты
      if (!selectedRasterName) {
        const fallbackNames = [
          `${dateStr}_${hourStr}`,            // 20251210_10
          `${dateStr}_${hourStr}_temp`,       // 20251210_10_temp
          `${dateStr}_T_${hourStr}`,          // 20251210_T_10
        ];

        for (const rasterName of fallbackNames) {
          if (rasterIdCache.has(rasterName)) {
            rasterObjectId = rasterIdCache.get(rasterName) ?? null;
            selectedRasterName = rasterName;
            break;
          }
        }

        if (!selectedRasterName && !rasterIdCacheLoaded) {
          for (const rasterName of fallbackNames) {
            rasterObjectId = await getRasterObjectId(imageServerUrl, rasterName);
            if (rasterObjectId !== null) {
              selectedRasterName = rasterName;
              break;
            }
          }
        }

        // Если всё ещё не нашли, ищем по дате в кэше
        if (!selectedRasterName) {
          for (const [name, objectId] of rasterIdCache) {
            if (name.startsWith(dateStr) && (name.includes(`_${hourStr}_`) || name.endsWith(`_${hourStr}`))) {
              rasterObjectId = objectId;
              selectedRasterName = name;
              break;
            }
          }
        }
      }

      // Формируем mosaicRule
      if (rasterObjectId !== null) {
        mosaicRule = {
          mosaicMethod: 'esriMosaicLockRaster',
          lockRasterIds: [rasterObjectId]
        };
      } else if (selectedRasterName) {
        mosaicRule = {
          mosaicMethod: 'esriMosaicAttribute',
          where: `Name = '${selectedRasterName}'`
        };
      } else {
        // Fallback на ERA по умолчанию
        mosaicRule = {
          mosaicMethod: 'esriMosaicAttribute',
          where: `Name = '${eraRasterName}'`
        };
      }
    }

    const params = new URLSearchParams({
      geometry: JSON.stringify({
        x: point.longitude,
        y: point.latitude,
        spatialReference: { wkid: 4326 }
      }),
      geometryType: 'esriGeometryPoint',
      returnGeometry: 'false',
      returnCatalogItems: 'false',
      f: 'json'
    });

    if (mosaicRule) {
      params.append('mosaicRule', JSON.stringify(mosaicRule));
    }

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

    // Извлекаем значение из ответа
    const rawValue = extractValueFromResponse(data);

    // Парсим и валидируем
    return parseTemperatureValue(rawValue);
  } catch (error) {
    return null;
  }
}

/**
 * Извлекает значение из ответа identify
 */
function extractValueFromResponse(data: any): any {
  // Проверяем pixelBlock
  if (data.pixelBlock?.pixels?.[0]?.[0] !== undefined) {
    return data.pixelBlock.pixels[0][0];
  }

  // Проверяем value
  if (data.value !== undefined && data.value !== null) {
    return data.value;
  }

  // Проверяем properties.value
  if (data.properties?.value !== undefined) {
    return data.properties.value;
  }

  // Проверяем values массив
  if (data.values?.[0] !== undefined) {
    return data.values[0];
  }

  // Проверяем results массив
  if (data.results?.[0]) {
    const firstResult = data.results[0];
    if (firstResult.value !== undefined) {
      return firstResult.value;
    }
    if (firstResult.properties?.value !== undefined) {
      return firstResult.properties.value;
    }
    if (firstResult.attributes) {
      return firstResult.attributes.value ?? firstResult.attributes.Value ?? firstResult.attributes.VALUE;
    }
  }

  // Проверяем catalogItems
  if (data.catalogItems?.[0]?.value !== undefined) {
    return data.catalogItems[0].value;
  }

  return null;
}

/**
 * Парсит и валидирует значение температуры
 */
function parseTemperatureValue(rawValue: any): number | null {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }

  const strValue = String(rawValue).trim().toLowerCase();

  // Проверяем на невалидные значения
  const invalidValues = ['nodata', 'null', '', 'nan', '-9999'];
  if (invalidValues.includes(strValue)) {
    return null;
  }

  const numValue = parseFloat(strValue);
  if (!isNaN(numValue) && isFinite(numValue)) {
    return numValue;
  }

  return null;
}

// ============ ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ============

/**
 * Получает список доступных растров из ImageServer температуры
 */
const temperatureNamesCache = new Map<string, { names: string[]; expires: number }>();
const temperatureNamesInflight = new Map<string, Promise<string[]>>();

export async function getAvailableTemperatureRasters(imageServerUrl: string): Promise<string[]> {
  const cached = temperatureNamesCache.get(imageServerUrl);
  if (cached && cached.expires > Date.now()) return cached.names;
  const pending = temperatureNamesInflight.get(imageServerUrl);
  if (pending) return pending;
  const promise = (async () => {
    try {
      const names = await queryRasterNamesPaged(imageServerUrl, 'Category = 1');
      if (!names.length) return cached?.names ?? [];
      temperatureNamesCache.set(imageServerUrl, { names, expires: Date.now() + 5 * 60 * 1000 });
      return names;
    } catch {
      return cached?.names ?? [];
    } finally {
      temperatureNamesInflight.delete(imageServerUrl);
    }
  })();
  temperatureNamesInflight.set(imageServerUrl, promise);
  return promise;
}

/**
 * Парсит имя растра температуры и возвращает дату и час
 */
export function parseTemperatureRasterName(rasterName: string): {
  date: string;
  hour: number;
} | null {
  const match = rasterName.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})_(?:ERA|GFS)_temp$/);
  if (match) {
    const [, year, month, day, hourStr] = match;
    return {
      date: `${year}-${month}-${day}`,
      hour: parseInt(hourStr, 10)
    };
  }
  return null;
}

/**
 * Получает доступные даты и часы из списка растров температуры
 */
export async function getAvailableTemperatureDatesAndHours(imageServerUrl: string): Promise<{
  dates: string[];
  hoursByDate: Record<string, number[]>;
}> {
  try {
    const rasterNames = await getAvailableTemperatureRasters(imageServerUrl);

    const hoursByDate = new Map<string, Set<number>>();

    rasterNames.forEach(name => {
      const parsed = parseTemperatureRasterName(name);
      if (parsed) {
        const { localDate, localHour } = utcToLocal(parsed.date, parsed.hour);
        if (!hoursByDate.has(localDate)) {
          hoursByDate.set(localDate, new Set());
        }
        hoursByDate.get(localDate)!.add(localHour);
      }
    });

    const dates = Array.from(hoursByDate.keys()).sort();
    const hoursByDateSorted: Record<string, number[]> = {};

    hoursByDate.forEach((hours, date) => {
      hoursByDateSorted[date] = Array.from(hours).sort((a, b) => a - b);
    });

    return { dates, hoursByDate: hoursByDateSorted };
  } catch (error) {
    return { dates: [], hoursByDate: {} };
  }
}

/**
 * Фоновая предзагрузка растров температуры для выбранной даты.
 * Запрашиваем минимальные картинки, чтобы сервер прогрел мозаики и кеш.
 */
export async function prefetchTemperatureRastersForDate(
  imageServerUrl: string,
  date?: string,
  hours?: number[]
): Promise<number[]> {
  if (!date) return [];

  try {
    // Загружаем кеш OBJECTID'ов, чтобы обращения к Name были мгновенными
    await preloadRasterIdCache(imageServerUrl);
  } catch {
    // не блокируем предзагрузку
  }

  let hoursToPrefetch: number[] = Array.isArray(hours) && hours.length > 0 ? hours : [];

  // Если часы не передали, берём доступные для даты
  if (hoursToPrefetch.length === 0) {
    try {
      const { hoursByDate } = await getAvailableTemperatureDatesAndHours(imageServerUrl);
      hoursToPrefetch = hoursByDate[date] || [];
    } catch {
      hoursToPrefetch = [];
    }
  }

  const uniqueHours = Array.from(new Set(hoursToPrefetch)).sort((a, b) => a - b).slice(0, 24);
  if (uniqueHours.length === 0) return [];

  const dateStr = date.replace(/-/g, '');
  const bbox = `${PREFETCH_BOUNDS.xmin},${PREFETCH_BOUNDS.ymin},${PREFETCH_BOUNDS.xmax},${PREFETCH_BOUNDS.ymax}`;

  for (const hour of uniqueHours) {
    const { utcDate, utcHour } = localToUtc(date, hour);
    const utcDateStr = utcDate.replace(/-/g, '');
    const hourStr = utcHour.toString().padStart(2, '0');
    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${utcDateStr}_${hourStr}_ERA_temp'`
    };

    const params = new URLSearchParams({
      bbox,
      bboxSR: '4326',
      size: TEMP_PREFETCH_IMAGE_SIZE,
      format: 'tiff',
      f: 'image',
      interpolation: 'RSP_NearestNeighbor',
      mosaicRule: JSON.stringify(mosaicRule),
    });

    try {
      const resp = await fetchImageServer(`${imageServerUrl}/exportImage?${params.toString()}`);
      if (resp.ok) {
        // Читаем тело чтобы закрыть соединение и избежать утечек
        await resp.arrayBuffer();
      }
    } catch {
      // Игнорируем ошибки предзагрузки конкретного часа
    }

    // Небольшая пауза, чтобы не заспамить сервис
    await new Promise(resolve => setTimeout(resolve, TEMP_PREFETCH_DELAY_MS));
  }

  return uniqueHours;
}