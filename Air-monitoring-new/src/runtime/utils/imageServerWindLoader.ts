import { fetchImageServer } from './imageServerSessionAuth';
import { fetchArcgisJson, queryRasterNamesPaged } from './arcgisQuery';
/**
 * Load wind data from ArcGIS ImageServer
 * https://sgm.uzspace.uz/image/rest/services/Winds_2025_all/ImageServer
 * 
 * ImageServer содержит отдельные растры для U и V компонент ветра
 * Формат имени: YYYYMMDD_U_HH и YYYYMMDD_V_HH
 * Например: 20251123_U_00, 20251123_V_00
 * 
 * Ветер на 100 м лежит в той же мозаике, к имени добавлен суффикс _100m:
 * 20251123_U_00_100m, 20251219_23_V_GFS_100m
 *
 * ОПТИМИЗИРОВАНО: Загрузка всего растра целиком через exportImage вместо отдельных identify запросов
 */

/** Высота ветра: 10 м — исходные растры, 100 м — растры с суффиксом _100m */
export type WindHeight = '10m' | '100m';

const windHeightSuffix = (height: WindHeight): string => (height === '100m' ? '_100m' : '');

interface WindDataFromImageServer {
  u: Float32Array;
  v: Float32Array;
  width: number;
  height: number;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  extent: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  };
}

// Простой in-memory кэш для данных ветра:
// ключ: combination imageServerUrl + date + hour + gridSize + bounds
const windDataCache = new Map<string, WindDataFromImageServer | null>();
const loadingPromises = new Map<string, Promise<WindDataFromImageServer | null>>();

function makeCacheKey(
  imageServerUrl: string,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  gridSize: { width: number; height: number },
  date: string,
  hour: number,
  windHeight: WindHeight
): string {
  const { minLat, maxLat, minLon, maxLon } = bounds;
  const { width, height } = gridSize;
  return [
    imageServerUrl,
    windHeight,
    date,
    hour,
    `${width}x${height}`,
    `${minLat},${minLon},${maxLat},${maxLon}`
  ].join('|');
}

import { localToUtc, utcToLocal } from './timeUtils';

export async function getWindRasterPair(
  imageServerUrl: string,
  date: string,
  hour: number,
  height: WindHeight = '10m'
): Promise<{ uRaster: string; vRaster: string; format: 'old' | 'GFS' } | null> {
  const { utcDate, utcHour } = localToUtc(date, hour);
  const dateStr = utcDate.replace(/-/g, ''); // YYYYMMDD
  const hourStr = utcHour.toString().padStart(2, '0'); // HH
  const suffix = windHeightSuffix(height); // '' или '_100m'
  
  const oldU = `${dateStr}_U_${hourStr}${suffix}`;
  const oldV = `${dateStr}_V_${hourStr}${suffix}`;
  
  const gfsU = `${dateStr}_${hourStr}_U_GFS${suffix}`;
  const gfsV = `${dateStr}_${hourStr}_V_GFS${suffix}`;
  
  async function checkPair(nameU: string, nameV: string): Promise<boolean> {
    const params = new URLSearchParams({
      where: `Name IN ('${nameU}', '${nameV}')`,
      returnCountOnly: 'true',
      f: 'json'
    });
    try {
      const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`);
      const count = data.count ?? data.featureCount;
      if (!Number.isFinite(Number(count))) throw new Error('Invalid ArcGIS count response');
      return Number(count) === 2; // Обе компоненты должны присутствовать
    } catch {}
    return false;
  }
  
  // Проверяем старый формат (приоритет)
  if (await checkPair(oldU, oldV)) {
    return { uRaster: oldU, vRaster: oldV, format: 'old' };
  }
  
  // Проверяем GFS формат
  if (await checkPair(gfsU, gfsV)) {
    return { uRaster: gfsU, vRaster: gfsV, format: 'GFS' };
  }
  
  return null; // Ни одна пара не найдена полностью
}

/**
 * Формирует имя растра для заданной даты, компоненты и часа
 * @param date Дата в формате YYYY-MM-DD
 * @param component 'U' или 'V'
 * @param hour Час (0-23)
 * @returns Имя растра, например "20251123_U_00"
 * @deprecated Используйте getWindRasterName для проверки приоритета форматов
 */
function formatRasterName(date: string, component: 'U' | 'V', hour: number): string {
  const dateStr = date.replace(/-/g, ''); // YYYYMMDD
  const hourStr = hour.toString().padStart(2, '0'); // HH
  return `${dateStr}_${component}_${hourStr}`;
}

/**
 * Выполняет fetch с таймаутом
 */
async function fetchWithTimeout(url: string, options: RequestInit = {}, timeout: number = 30000): Promise<Response> {
  const controller = new AbortController();
  const parentSignal = options.signal;
  const onAbort = () => controller.abort();
  if (parentSignal?.aborted) controller.abort();
  else parentSignal?.addEventListener('abort', onAbort, { once: true });
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    return await fetchImageServer(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError' && !parentSignal?.aborted) {
      throw new Error('Request timeout');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    parentSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Интерполирует данные из меньшего размера к большему используя билинейную интерполяцию
 */
function interpolateData(
  data: Float32Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
): Float32Array {
  const interpolatedData = new Float32Array(dstWidth * dstHeight);
  for (let y = 0; y < dstHeight; y++) {
    for (let x = 0; x < dstWidth; x++) {
      const srcX = (x / dstWidth) * srcWidth;
      const srcY = (y / dstHeight) * srcHeight;
      const x1 = Math.floor(srcX);
      const y1 = Math.floor(srcY);
      const x2 = Math.min(x1 + 1, srcWidth - 1);
      const y2 = Math.min(y1 + 1, srcHeight - 1);
      
      const fx = srcX - x1;
      const fy = srcY - y1;
      
      const v11 = data[y1 * srcWidth + x1] || 0;
      const v21 = data[y1 * srcWidth + x2] || 0;
      const v12 = data[y2 * srcWidth + x1] || 0;
      const v22 = data[y2 * srcWidth + x2] || 0;
      
      const v1 = v11 * (1 - fx) + v21 * fx;
      const v2 = v12 * (1 - fx) + v22 * fx;
      interpolatedData[y * dstWidth + x] = v1 * (1 - fy) + v2 * fy;
    }
  }
  return interpolatedData;
}

/**
 * Загружает растр используя минимальное количество identify запросов (только как последний резерв)
 * Использует очень разреженную сетку (10x10 = 100 точек максимум)
 */
async function loadRasterWithMinimalIdentify(
  imageServerUrl: string,
  rasterName: string,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  gridSize: { width: number; height: number },
  priority: boolean,
  abortSignal?: AbortSignal
): Promise<{ data: Float32Array } | null> {
  try {
    const { width, height } = gridSize;
    const { minLat, maxLat, minLon, maxLon } = bounds;

    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Минимальная разреженная сетка - максимум 10x10 = 100 точек (оптимальный баланс скорость/качество)
    const maxSampleDim = 10;
    const rowStep = Math.max(1, Math.ceil(height / maxSampleDim));
    const colStep = Math.max(1, Math.ceil(width / maxSampleDim));

    const samplePoints: Array<{ lat: number; lon: number; row: number; col: number }> = [];
    for (let row = 0; row < height; row += rowStep) {
      for (let col = 0; col < width; col += colStep) {
        const lat = maxLat - (row / (height - 1)) * (maxLat - minLat);
        const lon = minLon + (col / (width - 1)) * (maxLon - minLon);
        samplePoints.push({ lat, lon, row, col });
      }
    }

    const sampledValues: Array<{ row: number; col: number; value: number }> = [];
    // Увеличиваем параллелизм для быстрой загрузки (сервер должен выдержать)
    const batchSize = priority ? 12 : 8; // Еще больше параллельных запросов для максимальной скорости
    const requestTimeout = priority ? 4000 : 6000; // Еще более короткие таймауты для быстрого отказа

    for (let i = 0; i < samplePoints.length; i += batchSize) {
      if (abortSignal?.aborted) return null;

      const batch = samplePoints.slice(i, i + batchSize);
      
      const batchPromises = batch.map(async (point) => {
        if (abortSignal?.aborted) return null;

        try {
          const params = new URLSearchParams({
            geometry: JSON.stringify({
              x: point.lon,
              y: point.lat,
              spatialReference: { wkid: 4326 }
            }),
            geometryType: 'esriGeometryPoint',
            mosaicRule: JSON.stringify(mosaicRule),
            returnGeometry: 'false',
            returnCatalogItems: 'false',
            f: 'json'
          });

          const url = `${imageServerUrl}/identify?${params.toString()}`;
          const response = await fetchWithTimeout(url, { signal: abortSignal }, requestTimeout);
          
          if (response.ok) {
            const data = await response.json();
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
            }

            if (value !== null && !isNaN(value) && isFinite(value)) {
              return { row: point.row, col: point.col, value };
            }
          }
        } catch (error) {
          // Игнорируем ошибки
        }
        return null;
      });

      const results = await Promise.allSettled(batchPromises);
      results.forEach(result => {
        if (result.status === 'fulfilled' && result.value) {
          sampledValues.push(result.value);
        }
      });

      if (!priority && i + batchSize < samplePoints.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    if (sampledValues.length === 0) {
      return null;
    }

    // Интерполируем значения на всю сетку (IDW)
    const pixelData = new Float32Array(width * height);
    
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const idx = row * width + col;
        
        let weightSum = 0;
        let valueSum = 0;

        for (const sample of sampledValues) {
          const dr = row - sample.row;
          const dc = col - sample.col;
          const distance = Math.sqrt(dr * dr + dc * dc);
          const weight = distance < 0.1 ? 1e6 : 1 / (distance * distance + 1);
          weightSum += weight;
          valueSum += sample.value * weight;
        }

        pixelData[idx] = weightSum > 0 ? valueSum / weightSum : 0;
      }
    }

    return { data: pixelData };
  } catch (error) {
    return null;
  }
}

/**
 * Загружает растр используя альтернативный метод (без identify запросов)
 * Пробует разные варианты exportImage с разными параметрами
 */
async function loadRasterWithArcGISJS(
  imageServerUrl: string,
  rasterName: string,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  gridSize: { width: number; height: number },
  priority: boolean,
  abortSignal?: AbortSignal
): Promise<{ data: Float32Array } | null> {
  // Используем уменьшенный размер для быстрой загрузки
  const MAX_GRID_SIZE = 250;
  const { width: originalWidth, height: originalHeight } = gridSize;
  const scale = Math.min(1, MAX_GRID_SIZE / Math.max(originalWidth, originalHeight));
  const width = Math.round(originalWidth * scale);
  const height = Math.round(originalHeight * scale);
  const { minLat, maxLat, minLon, maxLon } = bounds;
  
  const mosaicRule = {
    mosaicMethod: 'esriMosaicAttribute',
    where: `Name = '${rasterName}'`
  };

  // Пробуем разные варианты exportImage
  const variants = [
    // Вариант 1: С pixelType F32 и returnPixelValues
    {
      bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      bboxSR: '4326',
      imageSR: '4326',
      size: `${width},${height}`,
      format: 'json',
      pixelType: 'F32',
      noDataInterpretation: 'esriNoDataMatchAny',
      mosaicRule: JSON.stringify(mosaicRule),
      returnPixelValues: 'true',
      f: 'json'
    },
    // Вариант 2: Без returnPixelValues
    {
      bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      bboxSR: '4326',
      imageSR: '4326',
      size: `${width},${height}`,
      format: 'json',
      pixelType: 'F32',
      mosaicRule: JSON.stringify(mosaicRule),
      f: 'json'
    },
    // Вариант 3: С меньшим размером для теста
    {
      bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      bboxSR: '4326',
      imageSR: '4326',
      size: `${Math.min(width, 200)},${Math.min(height, 200)}`,
      format: 'json',
      pixelType: 'F32',
      mosaicRule: JSON.stringify(mosaicRule),
      f: 'json'
    }
  ];

  for (const params of variants) {
    if (abortSignal?.aborted) return null;

    try {
      const url = `${imageServerUrl}/exportImage?${new URLSearchParams(params).toString()}`;
      // Уменьшаем таймаут для быстрого отказа и перехода к следующему методу
      const requestTimeout = priority ? 10000 : 15000;

      const response = await fetchWithTimeout(
        url,
        { signal: abortSignal },
        requestTimeout
      );

      if (response.ok) {
        const data = await response.json();
        
        // Логирование только для отладки (можно отключить в production)
        // if (priority) {
        //     keys: Object.keys(data),
        //     hasPixelBlock: !!data.pixelBlock,
        //     hasPixelData: !!data.pixelData,
        //     hasHref: !!data.href,
        //     hasUrl: !!data.url,
        //     dataSample: JSON.stringify(data).substring(0, 500)
        //   });
        // }
        
        const result = processPixelBlock(data, width, height);
        
        if (result) {
          // Если размер сетки был уменьшен, интерполируем данные обратно к оригинальному размеру
          if (width !== originalWidth || height !== originalHeight) {
            const interpolatedData = interpolateData(result.data, width, height, originalWidth, originalHeight);
            return { data: interpolatedData };
          }
          return result;
        }
        
        // Если processPixelBlock не сработал, проверяем другие форматы
        // Возможно, сервер возвращает URL изображения или другую структуру
        if (data.href || data.url) {
          // Сервер вернул URL изображения, нужно загрузить его и извлечь данные.
          // Для анимации ветра этот случай пропускаем и используем fallback.
          return null;
        }
      }
    } catch (error) {
      // Пробуем следующий вариант
      continue;
    }
  }

  return null;
}

/**
 * Обрабатывает pixelBlock из ответа exportImage
 */
function processPixelBlock(data: any, width: number, height: number): { data: Float32Array } | null {
  let pixelData: Float32Array | null = null;

  // Проверяем pixelBlock
  if (data.pixelBlock) {
    const pixelBlock = data.pixelBlock;
    
    // Формат: pixelBlock.data - массив массивов для каждого канала
    if (pixelBlock.data && Array.isArray(pixelBlock.data)) {
      const firstBand = pixelBlock.data[0];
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
          pixelData = new Float32Array(flatArray);
        } else {
          // 1D массив
          pixelData = new Float32Array(firstBand);
        }
      }
    }
    // Альтернативный формат: pixelBlock.pixels
    else if (pixelBlock.pixels && Array.isArray(pixelBlock.pixels)) {
      const firstBand = pixelBlock.pixels[0];
      if (Array.isArray(firstBand)) {
        if (firstBand.length > 0 && Array.isArray(firstBand[0])) {
          const flatArray: number[] = [];
          for (let row of firstBand) {
            if (Array.isArray(row)) {
              flatArray.push(...row);
            } else {
              flatArray.push(row);
            }
          }
          pixelData = new Float32Array(flatArray);
        } else {
          pixelData = new Float32Array(firstBand);
        }
      }
    }
    // Еще один вариант: pixelBlock.pixelData (прямой доступ)
    else if (pixelBlock.pixelData) {
      if (typeof pixelBlock.pixelData === 'string') {
        try {
          const binaryString = atob(pixelBlock.pixelData);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          pixelData = new Float32Array(bytes.buffer);
        } catch (e) {
          // Игнорируем ошибку декодирования
        }
      } else if (Array.isArray(pixelBlock.pixelData)) {
        pixelData = new Float32Array(pixelBlock.pixelData);
      }
    }
  }
  // Проверяем pixelData (base64 или массив)
  else if (data.pixelData) {
    if (typeof data.pixelData === 'string') {
      // Base64 декодирование
      try {
        const binaryString = atob(data.pixelData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        // Конвертируем в Float32Array (little-endian)
        pixelData = new Float32Array(bytes.buffer);
      } catch (e) {
        return null;
      }
    } else if (Array.isArray(data.pixelData)) {
      pixelData = new Float32Array(data.pixelData);
    }
  }
  // Проверяем values
  else if (data.values && Array.isArray(data.values)) {
    pixelData = new Float32Array(data.values);
  }

  if (!pixelData) {
    // Нет валидных пиксельных данных
    return null;
  }

  if (pixelData.length !== width * height) {
    // Пробуем интерполировать, если размер близок
    if (pixelData.length > 0 && Math.abs(pixelData.length - width * height) < width * height * 0.1) {
      // Размер близок, можно попробовать использовать данные
      const resizedData = new Float32Array(width * height);
      const sourceWidth = Math.round(Math.sqrt(pixelData.length));
      const sourceHeight = sourceWidth;
      
      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          const srcRow = Math.floor((row / height) * sourceHeight);
          const srcCol = Math.floor((col / width) * sourceWidth);
          const srcIdx = srcRow * sourceWidth + srcCol;
          if (srcIdx < pixelData.length) {
            resizedData[row * width + col] = pixelData[srcIdx];
          }
        }
      }
      pixelData = resizedData;
    } else {
      return null;
    }
  }

  // Обрабатываем NoData значения
  const processedData = new Float32Array(width * height);
  for (let i = 0; i < pixelData.length; i++) {
    const value = pixelData[i];
    if (isNaN(value) || !isFinite(value) || Math.abs(value) > 1e10) {
      processedData[i] = 0;
    } else {
      processedData[i] = value;
    }
  }

  return { data: processedData };
}

/**
 * Загружает весь растр целиком через exportImage с pixelBlock
 * ОПТИМИЗИРОВАНО: Один запрос вместо сотен identify запросов
 * @param imageServerUrl URL ImageServer
 * @param rasterName Имя растра (например, "20251123_U_00")
 * @param bounds Географические границы
 * @param gridSize Размер сетки для результата
 * @param priority Приоритет загрузки
 * @param abortSignal Сигнал для отмены запросов
 * @returns Float32Array с данными пикселей
 */
async function fetchRasterData(
  imageServerUrl: string,
  rasterName: string,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  gridSize: { width: number; height: number },
  priority: boolean = false,
  abortSignal?: AbortSignal
): Promise<{ data: Float32Array } | null> {
  try {
    // ОПТИМИЗАЦИЯ: Ограничиваем размер сетки для быстрой загрузки (максимум 250x250)
    // Больший размер не дает значительного улучшения качества, но сильно замедляет загрузку
    const MAX_GRID_SIZE = 250;
    const { width: originalWidth, height: originalHeight } = gridSize;
    const scale = Math.min(1, MAX_GRID_SIZE / Math.max(originalWidth, originalHeight));
    const width = Math.round(originalWidth * scale);
    const height = Math.round(originalHeight * scale);
    
    const { minLat, maxLat, minLon, maxLon } = bounds;

    // MosaicRule для выбора конкретного растра
    const mosaicRule = {
      mosaicMethod: 'esriMosaicAttribute',
      where: `Name = '${rasterName}'`
    };

    // Формируем extent для запроса
    const extent = {
      xmin: minLon,
      ymin: minLat,
      xmax: maxLon,
      ymax: maxLat,
      spatialReference: { wkid: 4326 }
    };

    // Пробуем использовать computePixels для получения пиксельных данных
    // Это более прямой способ получить пиксельные данные
    try {
      const computePixelsBody = {
        geometry: {
          rings: [[
            [minLon, minLat],
            [maxLon, minLat],
            [maxLon, maxLat],
            [minLon, maxLat],
            [minLon, minLat]
          ]],
          spatialReference: { wkid: 4326 }
        },
        geometryType: 'esriGeometryPolygon',
        pixelSize: {
          x: (maxLon - minLon) / width,
          y: (maxLat - minLat) / height,
          spatialReference: { wkid: 4326 }
        },
        mosaicRule: mosaicRule,
        f: 'json'
      };

      const computeUrl = `${imageServerUrl}/computePixels`;
      // Уменьшаем таймаут для быстрого отказа и перехода к следующему методу
      const requestTimeout = priority ? 10000 : 15000;

      const computeResponse = await fetchWithTimeout(
        computeUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(computePixelsBody),
          signal: abortSignal
        },
        requestTimeout
      );

      if (computeResponse.ok) {
        const computeData = await computeResponse.json();
        
        // Логирование только для отладки (можно отключить в production)
        // if (priority) {
        //     keys: Object.keys(computeData),
        //     hasPixelBlock: !!computeData.pixelBlock,
        //     sample: JSON.stringify(computeData).substring(0, 500)
        //   });
        // }
        
        const result = processPixelBlock(computeData, width, height);
        if (result) {
          // Если размер сетки был уменьшен, интерполируем данные обратно к оригинальному размеру
          if (width !== originalWidth || height !== originalHeight) {
            const interpolatedData = interpolateData(result.data, width, height, originalWidth, originalHeight);
            return { data: interpolatedData };
          }
          return result;
        }
      }
    } catch (computeError) {
      // Если computePixels не работает, пробуем exportImage
    }

    // Используем exportImage с pixelBlock для получения всего растра целиком
    try {
      // Формируем правильный запрос exportImage с pixelBlock
      const requestBody = {
        bbox: [minLon, minLat, maxLon, maxLat],
        bboxSR: { wkid: 4326 },
        imageSR: { wkid: 4326 },
        size: [width, height],
        format: 'json',
        pixelType: 'F32',
        noDataInterpretation: 'esriNoDataMatchAny',
        interpolation: 'RSP_BilinearInterpolation',
        mosaicRule: mosaicRule,
        returnPixelValues: true,
        f: 'json'
      };

      const url = `${imageServerUrl}/exportImage`;
      // Уменьшаем таймаут для быстрого отказа и перехода к следующему методу
      const requestTimeout = priority ? 10000 : 15000;

      const response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(requestBody),
          signal: abortSignal
        },
        requestTimeout
      );

      if (!response.ok) {
        // Если POST не работает, пробуем GET
        const getParams = new URLSearchParams({
          bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
          bboxSR: '4326',
          imageSR: '4326',
          size: `${width},${height}`,
          format: 'json',
          pixelType: 'F32',
          noDataInterpretation: 'esriNoDataMatchAny',
          interpolation: 'RSP_BilinearInterpolation',
          mosaicRule: JSON.stringify(mosaicRule),
          returnPixelValues: 'true',
          f: 'json'
        });

        const getUrl = `${imageServerUrl}/exportImage?${getParams.toString()}`;
        const getResponse = await fetchWithTimeout(
          getUrl,
          { signal: abortSignal },
          requestTimeout
        );

        if (!getResponse.ok) {
          throw new Error('exportImage failed');
        }

        const data = await getResponse.json();
        
        // Логирование только для отладки (можно отключить в production)
        // if (priority) {
        //     keys: Object.keys(data),
        //     hasPixelBlock: !!data.pixelBlock,
        //     hasPixelData: !!data.pixelData,
        //     hasHref: !!data.href,
        //     hasUrl: !!data.url,
        //     sample: JSON.stringify(data).substring(0, 1000)
        //   });
        // }
        
        const result = processPixelBlock(data, width, height);
        
        // Если размер сетки был уменьшен, интерполируем данные обратно к оригинальному размеру
        if (result && (width !== originalWidth || height !== originalHeight)) {
          const interpolatedData = new Float32Array(originalWidth * originalHeight);
          for (let y = 0; y < originalHeight; y++) {
            for (let x = 0; x < originalWidth; x++) {
              const srcX = (x / originalWidth) * width;
              const srcY = (y / originalHeight) * height;
              const x1 = Math.floor(srcX);
              const y1 = Math.floor(srcY);
              const x2 = Math.min(x1 + 1, width - 1);
              const y2 = Math.min(y1 + 1, height - 1);
              
              const fx = srcX - x1;
              const fy = srcY - y1;
              
              const v11 = result.data[y1 * width + x1] || 0;
              const v21 = result.data[y1 * width + x2] || 0;
              const v12 = result.data[y2 * width + x1] || 0;
              const v22 = result.data[y2 * width + x2] || 0;
              
              const v1 = v11 * (1 - fx) + v21 * fx;
              const v2 = v12 * (1 - fx) + v22 * fx;
              interpolatedData[y * originalWidth + x] = v1 * (1 - fy) + v2 * fy;
            }
          }
          return { data: interpolatedData };
        }
        
        return result;
      } else {
        const data = await response.json();
        
        // Логирование только для отладки (можно отключить в production)
        // if (priority) {
        //     keys: Object.keys(data),
        //     hasPixelBlock: !!data.pixelBlock,
        //     hasPixelData: !!data.pixelData,
        //     hasHref: !!data.href,
        //     hasUrl: !!data.url,
        //     sample: JSON.stringify(data).substring(0, 1000)
        //   });
        // }
        
        const result = processPixelBlock(data, width, height);
        
        // Если размер сетки был уменьшен, интерполируем данные обратно к оригинальному размеру
        if (result && (width !== originalWidth || height !== originalHeight)) {
          const interpolatedData = new Float32Array(originalWidth * originalHeight);
          for (let y = 0; y < originalHeight; y++) {
            for (let x = 0; x < originalWidth; x++) {
              const srcX = (x / originalWidth) * width;
              const srcY = (y / originalHeight) * height;
              const x1 = Math.floor(srcX);
              const y1 = Math.floor(srcY);
              const x2 = Math.min(x1 + 1, width - 1);
              const y2 = Math.min(y1 + 1, height - 1);
              
              const fx = srcX - x1;
              const fy = srcY - y1;
              
              const v11 = result.data[y1 * width + x1] || 0;
              const v21 = result.data[y1 * width + x2] || 0;
              const v12 = result.data[y2 * width + x1] || 0;
              const v22 = result.data[y2 * width + x2] || 0;
              
              const v1 = v11 * (1 - fx) + v21 * fx;
              const v2 = v12 * (1 - fx) + v22 * fx;
              interpolatedData[y * originalWidth + x] = v1 * (1 - fy) + v2 * fy;
            }
          }
          return { data: interpolatedData };
        }
        
        return result;
      }
    } catch (error) {
      // Пробуем использовать альтернативный метод
      try {
        const altResult = await loadRasterWithArcGISJS(imageServerUrl, rasterName, bounds, { width, height }, priority, abortSignal);
        if (altResult) {
          return altResult;
        }
      } catch (arcgisError) {
        // Игнорируем ошибку альтернативного метода
      }

      // Последний резерв: минимальный identify с очень малым количеством точек
      // Это создаст только ~100 запросов вместо тысяч, но анимация будет работать
      // Используем только для приоритетной загрузки (текущий час)
      if (priority) {
        return await loadRasterWithMinimalIdentify(imageServerUrl, rasterName, bounds, { width, height }, priority, abortSignal);
      } else {
        // Для фоновой загрузки не используем identify fallback, чтобы не создавать тысячи запросов
        return null;
      }
    }
  } catch (error) {
    return null;
  }
}

/**
 * Загружает данные о ветре из ImageServer (U и V компоненты)
 * ОПТИМИЗИРОВАНО: Загрузка всего растра целиком вместо отдельных identify запросов
 * @param imageServerUrl URL ImageServer
 * @param bounds Географические границы
 * @param gridSize Размер сетки для результата
 * @param date Дата в формате YYYY-MM-DD
 * @param hour Час (0-23)
 * @param priority Приоритет загрузки (true = быстрая, без задержек)
 * @param abortSignal Сигнал для отмены запросов
 * @param windHeight Высота ветра: '10m' или '100m'
 * @returns Данные о ветре с U и V компонентами
 */
export async function fetchWindDataFromImageServer(
  imageServerUrl: string,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  gridSize: { width: number; height: number },
  date?: string,
  hour?: number,
  priority: boolean = false,
  abortSignal?: AbortSignal,
  windHeight: WindHeight = '10m'
): Promise<WindDataFromImageServer | null> {
  try {
    // Используем текущую дату/час если не указаны
    const now = new Date();
    const targetDate = date || now.toISOString().split('T')[0];
    const targetHour = hour !== undefined ? hour : now.getHours();

    // Проверяем кэш
    const cacheKey = makeCacheKey(imageServerUrl, bounds, gridSize, targetDate, targetHour, windHeight);
    if (windDataCache.has(cacheKey)) {
      const cached = windDataCache.get(cacheKey);
      if (cached) {
        return cached;
      }
      // Do not persist failed attempts: the next interaction can recover.
      windDataCache.delete(cacheKey);
    }

    // Проверяем, не загружается ли уже этот набор данных
    if (loadingPromises.has(cacheKey)) {
      try {
        return await loadingPromises.get(cacheKey)!;
      } catch {
        // Если загрузка упала, удаляем из promises и пробуем снова
        loadingPromises.delete(cacheKey);
      }
    }

    // Создаем промис загрузки
    const loadPromise = (async () => {
      try {
        if (abortSignal?.aborted) {
          return null;
        }

        // Определяем пару растров (U и V) одного формата
        const rasterPair = await getWindRasterPair(imageServerUrl, targetDate, targetHour, windHeight);
        if (!rasterPair) {
          loadingPromises.delete(cacheKey);
          return null;
        }
        
        const uRasterName = rasterPair.uRaster;
        const vRasterName = rasterPair.vRaster;
        

        // Загружаем оба растра параллельно целиком
        const [uResult, vResult] = await Promise.all([
          fetchRasterData(imageServerUrl, uRasterName, bounds, gridSize, priority, abortSignal),
          fetchRasterData(imageServerUrl, vRasterName, bounds, gridSize, priority, abortSignal)
        ]);

        if (abortSignal?.aborted) {
          loadingPromises.delete(cacheKey);
          return null;
        }

        if (!uResult || !vResult) {
          // Кэшируем неудачу, чтобы не долбить сервер теми же запросами
          loadingPromises.delete(cacheKey);
          return null;
        }

        // Создаем extent из bounds
        const extent = {
          xmin: bounds.minLon,
          ymin: bounds.minLat,
          xmax: bounds.maxLon,
          ymax: bounds.maxLat,
          spatialReference: { wkid: 4326 }
        };

        const result: WindDataFromImageServer = {
          u: uResult.data,
          v: vResult.data,
          width: gridSize.width,
          height: gridSize.height,
          bounds,
          extent
        };
        windDataCache.set(cacheKey, result);
        loadingPromises.delete(cacheKey);
        return result;
      } catch (error) {
        loadingPromises.delete(cacheKey);
        // Не кэшируем ошибки, чтобы можно было повторить попытку
        return null;
      }
    })();

    loadingPromises.set(cacheKey, loadPromise);
    return await loadPromise;
  } catch (error) {
    return null;
  }
}

/**
 * Очищает кэш данных ветра (полностью или по конкретному ImageServer)
 */
export function clearWindDataCache(imageServerUrl?: string) {
  if (!imageServerUrl) {
    windDataCache.clear();
    windNamesCache.clear();
    windNamesInflight.clear();
    loadingPromises.clear();
    return;
  }

  windNamesCache.delete(imageServerUrl);
  windNamesInflight.delete(imageServerUrl);
  for (const key of windDataCache.keys()) {
    if (key.startsWith(imageServerUrl)) {
      windDataCache.delete(key);
    }
  }
  for (const key of loadingPromises.keys()) {
    if (key.startsWith(imageServerUrl)) {
      loadingPromises.delete(key);
    }
  }
}

/**
 * Вычисляет статистику для массива данных
 */
function calculateStats(data: Float32Array): { min: number; max: number; avg: number; validCount: number } {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let validCount = 0;

  for (let i = 0; i < data.length; i++) {
    const val = data[i];
    if (!isNaN(val) && isFinite(val)) {
      min = Math.min(min, val);
      max = Math.max(max, val);
      sum += val;
      validCount++;
    }
  }

  return {
    min: validCount > 0 ? min : 0,
    max: validCount > 0 ? max : 0,
    avg: validCount > 0 ? sum / validCount : 0,
    validCount
  };
}

/**
 * Проверяет метаданные ImageServer
 */
export async function checkImageServerBands(imageServerUrl: string): Promise<{
  bandCount: number;
  hasUVComponents: boolean;
  description: string;
}> {
  try {
    const response = await fetchImageServer(`${imageServerUrl}?f=json`);
    const data = await response.json();
    
    const bandCount = data.bandCount || 1;
    const hasMultiBand = bandCount >= 2;

    return {
      bandCount,
      hasUVComponents: hasMultiBand,
      description: data.description || 'No description'
    };
  } catch (error) {
    return {
      bandCount: 1,
      hasUVComponents: false,
      description: 'Error loading metadata'
    };
  }
}

/**
 * Получает список доступных растров из ImageServer
 * @param imageServerUrl URL ImageServer
 * @returns Массив имен растров
 */
const windNamesCache = new Map<string, { names: string[]; expires: number }>();
const windNamesInflight = new Map<string, Promise<string[]>>();

export async function getAvailableRasters(imageServerUrl: string): Promise<string[]> {
  const cached = windNamesCache.get(imageServerUrl);
  if (cached && cached.expires > Date.now()) return cached.names;
  const pending = windNamesInflight.get(imageServerUrl);
  if (pending) return pending;
  const promise = (async () => {
    try {
      const names = await queryRasterNamesPaged(imageServerUrl, 'Category = 1');
      if (!names.length) return cached?.names ?? [];
      windNamesCache.set(imageServerUrl, { names, expires: Date.now() + 5 * 60 * 1000 });
      return names;
    } catch {
      return cached?.names ?? [];
    } finally {
      windNamesInflight.delete(imageServerUrl);
    }
  })();
  windNamesInflight.set(imageServerUrl, promise);
  return promise;
}

/**
 * Парсит имя растра и возвращает дату, компоненту и час
 * Поддерживает два формата:
 * - Старый формат: YYYYMMDD_C_HH (например, "20251001_U_00")
 * - GFS формат: YYYYMMDD_HH_C_GFS (например, "20251219_23_V_GFS")
 * - Любой из них с суффиксом _100m — ветер на 100 м
 * @param rasterName Имя растра
 * @returns Объект с датой, компонентой и часом, или null если формат неверный
 */
export function parseRasterName(rasterName: string): {
  date: string; // YYYY-MM-DD
  component: 'U' | 'V';
  hour: number;
  height: WindHeight;
} | null {
  // Старый формат: YYYYMMDD_C_HH где C = U или V, HH = 00-23
  let match = rasterName.match(/^(\d{4})(\d{2})(\d{2})_(U|V)_(\d{2})(_100m)?$/);
  
  if (match) {
    const [, year, month, day, component, hourStr, suffix] = match;
    const date = `${year}-${month}-${day}`;
    const hour = parseInt(hourStr, 10);
    return {
      date,
      component: component as 'U' | 'V',
      hour,
      height: suffix ? '100m' : '10m'
    };
  }
  
  // GFS формат: YYYYMMDD_HH_C_GFS где C = U или V, HH = 00-23
  match = rasterName.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})_(U|V)_GFS(_100m)?$/);
  
  if (match) {
    const [, year, month, day, hourStr, component, suffix] = match;
    const date = `${year}-${month}-${day}`;
    const hour = parseInt(hourStr, 10);
    return {
      date,
      component: component as 'U' | 'V',
      hour,
      height: suffix ? '100m' : '10m'
    };
  }
  
  return null;
}

/**
 * Последняя дата, за которую в мозаике есть ветер выбранной высоты.
 * Нужна, когда дата ещё не выбрана (газ не выбран) — иначе ветру нечего рисовать.
 * @param imageServerUrl URL ImageServer
 * @param height Высота ветра
 * @returns Дата YYYY-MM-DD или null
 */
export async function getLatestWindDate(imageServerUrl: string, height: WindHeight = '10m'): Promise<string | null> {
  const heightFilter = height === '100m' ? `Name LIKE '%_100m'` : `Name NOT LIKE '%_100m'`;
  const params = new URLSearchParams({
    where: `Name LIKE '2%' AND ${heightFilter}`,
    outFields: 'Name',
    returnGeometry: 'false',
    orderByFields: 'Name DESC',
    resultRecordCount: '20',
    f: 'json'
  });
  try {
    const data = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`, {
      retryEmptyFeatures: true,
    });
    for (const feature of data.features ?? []) {
      const parsed = parseRasterName(feature.attributes?.Name ?? '');
      // UTC-дата, а не локальная: последний час (23 UTC) уже на следующих локальных сутках,
      // где почти все часы пустые; у UTC-даты покрыты все локальные часы 05–23
      if (parsed && parsed.height === height) {
        return parsed.date;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Получает доступные даты и часы из списка растров
 * @param imageServerUrl URL ImageServer
 * @param height Высота ветра: учитываются только растры этой высоты
 * @returns Объект с доступными датами и часами
 */
export async function getAvailableDatesAndHours(imageServerUrl: string, height: WindHeight = '10m'): Promise<{
  dates: string[]; // YYYY-MM-DD
  hoursByDate: Record<string, number[]>;
}> {
  try {
    const rasterNames = await getAvailableRasters(imageServerUrl);
    
    const datesSet = new Set<string>();
    const hoursByDate: Record<string, Set<number>> = {};

    rasterNames.forEach(name => {
      const parsed = parseRasterName(name);
      if (parsed && parsed.component === 'U' && parsed.height === height) { // Учитываем только U растры (V будут парными)
        const { localDate, localHour } = utcToLocal(parsed.date, parsed.hour);
        datesSet.add(localDate);
        
        if (!hoursByDate[localDate]) {
          hoursByDate[localDate] = new Set();
        }
        hoursByDate[localDate].add(localHour);
      }
    });

    // Преобразуем Set в массивы и сортируем
    const dates = Array.from(datesSet).sort();
    const hoursByDateSorted: Record<string, number[]> = {};
    
    Object.keys(hoursByDate).forEach(date => {
      hoursByDateSorted[date] = Array.from(hoursByDate[date]).sort((a, b) => a - b);
    });

    return {
      dates,
      hoursByDate: hoursByDateSorted
    };
  } catch (error) {
    return {
      dates: [],
      hoursByDate: {}
    };
  }
}

/**
 * Получает скорость ветра в точке из уже загруженных данных
 * @param windData Загруженные данные ветра
 * @param point Точка в географических координатах
 * @returns Скорость ветра в м/с или null
 */
export function getWindSpeedFromData(
  windData: WindDataFromImageServer,
  point: { longitude: number; latitude: number }
): number | null {
  try {
    const { u, v, width, height, bounds } = windData;
    const { minLat, maxLat, minLon, maxLon } = bounds;

    // Преобразуем географические координаты в индексы пикселей
    const col = Math.round(((point.longitude - minLon) / (maxLon - minLon)) * (width - 1));
    const row = Math.round(((maxLat - point.latitude) / (maxLat - minLat)) * (height - 1));

    // Проверяем границы
    if (col < 0 || col >= width || row < 0 || row >= height) {
      return null;
    }

    const idx = row * width + col;
    
    // Получаем U и V компоненты
    const uVal = u[idx];
    const vVal = v[idx];

    // Проверяем на валидность
    if (isNaN(uVal) || isNaN(vVal) || !isFinite(uVal) || !isFinite(vVal)) {
      return null;
    }

    // Вычисляем скорость ветра: sqrt(u^2 + v^2)
    const speed = Math.sqrt(uVal * uVal + vVal * vVal);
    return speed;
  } catch (error) {
    return null;
  }
}

/**
 * Получает скорость ветра в точке из ImageServer (fallback для случаев, когда данные не загружены)
 * @param imageServerUrl URL ImageServer
 * @param point Точка в географических координатах
 * @param date Дата в формате YYYY-MM-DD
 * @param hour Час (0-23)
 * @returns Скорость ветра в м/с или null
 */
export async function identifyWindSpeed(
  imageServerUrl: string,
  point: { longitude: number; latitude: number },
  date?: string,
  hour?: number,
  signal?: AbortSignal,
  height: WindHeight = '10m'
): Promise<number | null> {
  try {
    if (!date || hour === undefined) {
      return null;
    }

    // Используем строгую проверку пары
    const rasterPair = await getWindRasterPair(imageServerUrl, date, hour, height);
    if (!rasterPair) return null;

    const uRasterName = rasterPair.uRaster;
    const vRasterName = rasterPair.vRaster;
    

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
      f: 'json'
    });

    const fetchOptions: RequestInit = {};
    if (signal) {
      fetchOptions.signal = signal;
    }

    // Запрашиваем U и V компоненты параллельно
    const [uResponse, vResponse] = await Promise.all([
      fetchImageServer(`${imageServerUrl}/identify?${params.toString()}&mosaicRule=${encodeURIComponent(JSON.stringify({
        mosaicMethod: 'esriMosaicAttribute',
        where: `Name = '${uRasterName}'`
      }))}`, fetchOptions),
      fetchImageServer(`${imageServerUrl}/identify?${params.toString()}&mosaicRule=${encodeURIComponent(JSON.stringify({
        mosaicMethod: 'esriMosaicAttribute',
        where: `Name = '${vRasterName}'`
      }))}`, fetchOptions)
    ]);

    if (!uResponse.ok || !vResponse.ok) {
      return null;
    }

    const uData = await uResponse.json();
    const vData = await vResponse.json();

    // Извлекаем значения из ответов
    let u: number | null = null;
    let v: number | null = null;

    if (uData.value !== undefined && !isNaN(uData.value)) {
      u = parseFloat(uData.value);
    } else if (uData.pixelBlock?.pixels && uData.pixelBlock.pixels.length > 0) {
      u = uData.pixelBlock.pixels[0][0];
    }

    if (vData.value !== undefined && !isNaN(vData.value)) {
      v = parseFloat(vData.value);
    } else if (vData.pixelBlock?.pixels && vData.pixelBlock.pixels.length > 0) {
      v = vData.pixelBlock.pixels[0][0];
    }

    if (u === null || v === null || isNaN(u) || isNaN(v)) {
      return null;
    }

    // Вычисляем скорость ветра: sqrt(u^2 + v^2)
    const speed = Math.sqrt(u * u + v * v);
    return speed;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return null;
    }
    return null;
  }
}
