import { fetchImageServer } from '../utils/imageServerSessionAuth';
import { useEffect, useRef, useState } from 'react';
import { fetchWindDataFromImageServer, checkImageServerBands, WindHeight } from '../utils/imageServerWindLoader';
import * as THREE from 'three';
import { WIND_IMAGE_SERVER_URL } from '../serviceUrls';

interface UseWindCanvasProps {
  viewRef: React.RefObject<__esri.MapView | null>;
  enabled?: boolean;
  date?: string;
  hour?: number;
  darkTheme?: boolean;
  particleCount?: number;
  windSpeed?: number;
  trailLength?: number;
  imageServerUrl?: string;
  /** Высота ветра: '10m' (по умолчанию) или '100m' */
  windHeight?: WindHeight;
  onLoadingChange?: (loading: boolean) => void;
  /**
   * Часы, для которых имеет смысл заранее подгружать данные (например, доступные часы для выбранной даты)
   */
  prefetchHours?: number[];
  /**
   * Предзагрузка растра даже когда анимация выключена (для мгновенного старта)
   */
  prefetchWhenDisabled?: boolean;
  /**
   * Callback для передачи реальной средней скорости ветра из растра
   */
  onRealWindSpeedCalculated?: (realSpeed: number) => void;
  /**
   * Активен zoom на конкретный EMIT источник метана.
   * Расширяет диапазон zoom до 20 и уменьшает частицы до минимума при приближении.
   */
  isEmitLocked?: boolean;
}

// Fallback границы (если не удастся получить из сервера)
const FALLBACK_BOUNDS = {
  minLat: 36.24625814623119,
  maxLat: 47.24512268715652,
  minLon: 54.99432270462663,
  maxLon: 73.99236145713401,
};

// Константы
const BASE_SPEED_FACTOR = 0.5;
const MIN_SPEED_THRESHOLD = 0.01;
const LIFE_STEPS = 400;
const SPEED_PERCENTILE = 0.99;
const MAX_PARTICLE_COUNT = 4500; // Максимальное количество частиц (для максимального зума) - уменьшено для меньшей плотности
const MIN_PARTICLE_COUNT = 900; // Минимальное количество частиц (для максимального приближения) - уменьшено для меньшей плотности
const MIN_ZOOM_LEVEL = 6; // Минимальный zoom (максимальный зум)
const MAX_ZOOM_LEVEL = 12; // Максимальный zoom (максимальное приближение)
const MIN_TRAIL_LENGTH = 16; // Минимальная длина черточки (в сегментах) даже при минимальной скорости ветра

// Цветовая карта для светлой темы (цветные частицы по скорости)
const WIND_COLOR_SCALE = [
  { speed: 0, color: [98, 113, 183] },
  { speed: 5, color: [57, 97, 159] },
  { speed: 10, color: [74, 148, 170] },
  { speed: 15, color: [77, 141, 123] },
  { speed: 20, color: [83, 165, 83] },
  { speed: 25, color: [53, 159, 53] },
  { speed: 30, color: [167, 157, 81] },
  { speed: 40, color: [159, 127, 58] },
  { speed: 50, color: [161, 108, 92] },
  { speed: 60, color: [129, 58, 78] },
  { speed: 80, color: [175, 80, 136] },
  { speed: 100, color: [117, 74, 147] },
];

let cachedRasterSize: { width: number; height: number } | null = null;
let cachedRasterBounds: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null = null;
let cachedImageServerUrl: string | null = null;

/**
 * Получает размер растра и его границы из метаданных ImageServer
 */
export async function getOriginalRasterSize(imageServerUrl: string): Promise<{ 
  width: number; 
  height: number;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
}> {
  // Очищаем кэш если URL сервера изменился
  if (cachedImageServerUrl && cachedImageServerUrl !== imageServerUrl) {
    cachedRasterSize = null;
    cachedRasterBounds = null;
  }
  
  if (cachedRasterSize && cachedRasterBounds && cachedImageServerUrl === imageServerUrl) {
    return { ...cachedRasterSize, bounds: cachedRasterBounds };
  }

  try {
    const response = await fetchImageServer(`${imageServerUrl}?f=json`);
    const metadata = await response.json();

    let width = 200;
    let height = 200;
    let bounds = FALLBACK_BOUNDS;

    // Получаем размер растра
    if (metadata.rows && metadata.columns) {
      width = metadata.columns;
      height = metadata.rows;
    } else if (metadata.extent && metadata.pixelSizeX && metadata.pixelSizeY) {
      const ext = metadata.extent;
      width = Math.round((ext.xmax - ext.xmin) / metadata.pixelSizeX);
      height = Math.round((ext.ymax - ext.ymin) / metadata.pixelSizeY);
    }

    // Получаем границы растра из extent
    if (metadata.extent) {
      const ext = metadata.extent;
      const sr = ext.spatialReference || metadata.spatialReference;
      const mercator = [3857,102100,102113].includes(sr?.latestWkid || sr?.wkid);
      const lat = (y:number) => mercator ? Math.atan(Math.sinh(y/6378137))*180/Math.PI : y;
      const lon = (x:number) => mercator ? x/6378137*180/Math.PI : x;
      bounds = { minLat:lat(ext.ymin),maxLat:lat(ext.ymax),minLon:lon(ext.xmin),maxLon:lon(ext.xmax) };
    }

    cachedRasterSize = { width, height };
    cachedRasterBounds = bounds;
    cachedImageServerUrl = imageServerUrl;
    
    return { width, height, bounds };
  } catch (error) {
    return { 
      width: 200, 
      height: 200, 
      bounds: FALLBACK_BOUNDS 
    };
  }
}

export function sampleBilinear(field: Float32Array, x: number, y: number, width: number, height: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  if (x0 < 0 || x1 >= width || y0 < 0 || y1 >= height) return NaN;
  const dx = x - x0;
  const dy = y - y0;
  const f00 = field[y0 * width + x0];
  const f10 = field[y0 * width + x1];
  const f01 = field[y1 * width + x0];
  const f11 = field[y1 * width + x1];
  if (Number.isNaN(f00) || Number.isNaN(f10) || Number.isNaN(f01) || Number.isNaN(f11)) return NaN;
  const f0 = f00 * (1 - dx) + f10 * dx;
  const f1 = f01 * (1 - dx) + f11 * dx;
  return f0 * (1 - dy) + f1 * dy;
}

const _COLOR_DARK: [number, number, number] = [0, 0, 0];
const _COLOR_LIGHT: [number, number, number] = [1, 1, 1];

function getColorForSpeed(_speed: number, darkTheme: boolean): [number, number, number] {
  return darkTheme ? _COLOR_DARK : _COLOR_LIGHT;
}

// Спавн в видимой области
function randomPosInBounds(
  w: number, h: number,
  bounds: { xMin: number; xMax: number; yMin: number; yMax: number }
) {
  const xMin = Math.max(0, bounds.xMin);
  const xMax = Math.min(w - 1, bounds.xMax);
  const yMin = Math.max(0, bounds.yMin);
  const yMax = Math.min(h - 1, bounds.yMax);
  
  if (xMax > xMin && yMax > yMin) {
    return {
      x: xMin + Math.random() * (xMax - xMin),
      y: yMin + Math.random() * (yMax - yMin)
    };
  }
  
  return {
    x: Math.random() * (w - 1),
    y: Math.random() * (h - 1)
  };
}

export const useWindCanvas = ({
  viewRef,
  enabled = false,
  date,
  hour = 0,
  darkTheme = false,
  particleCount = 1500,
  windSpeed = 1.0,
  trailLength = 20,
  imageServerUrl = WIND_IMAGE_SERVER_URL,
  windHeight = '10m',
  onLoadingChange,
  prefetchHours,
  prefetchWhenDisabled = false,
  onRealWindSpeedCalculated,
  isEmitLocked = false,
}: UseWindCanvasProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const isAnimatingRef = useRef(false);

  const windVisibleRef = useRef(true);
  const darkThemeRef = useRef(darkTheme);
  const windSpeedRef = useRef(windSpeed);
  const trailLengthRef = useRef(trailLength);

  const zoomScaleRef = useRef(1.0);
  const visibleGridBoundsRef = useRef<{ xMin: number; xMax: number; yMin: number; yMax: number } | null>(null);
  const rasterBoundsRef = useRef<{ minLat: number; maxLat: number; minLon: number; maxLon: number }>(FALLBACK_BOUNDS);
  const activeParticleCountRef = useRef(MAX_PARTICLE_COUNT);
  const prevActiveParticleCountRef = useRef(MAX_PARTICLE_COUNT);
  const isEmitLockedRef = useRef(isEmitLocked);
  
  const transformRef = useRef<{
    offsetX: number;
    offsetY: number;
    scaleX: number;
    scaleY: number;
  }>({ offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 });

  const simRef = useRef<{
    width: number;
    height: number;
    uArr: Float32Array;
    vArr: Float32Array;
    maxSpeed: number;
    px: Float32Array;
    py: Float32Array;
    life: Float32Array;
    speeds: Float32Array;
    trailsX: Float32Array[];
    trailsY: Float32Array[];
    linePositions: Float32Array;
    lineColors: Float32Array;
    lineWidths: Float32Array;
    lineSegments: THREE.LineSegments;
    segmentColorsBase: Float32Array;
    pointPositions: Float32Array;
    pointColors: Float32Array;
    pointSizes: Float32Array;
    points: THREE.Points;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const mainLoadAbortRef = useRef<AbortController | null>(null);

  const setLoadingState = (value: boolean) => {
    setLoading(value);
    if (onLoadingChange) onLoadingChange(value);
  };

  const init = (params: { scene: THREE.Scene; width: number; height: number; u: Float32Array; v: Float32Array }) => {
    const { scene, width, height, u, v } = params;
    if (!scene) return;

    if (simRef.current?.lineSegments) {
      scene.remove(simRef.current.lineSegments);
      simRef.current.lineSegments.geometry.dispose();
      (simRef.current.lineSegments.material as THREE.Material).dispose();
    }
    if (simRef.current?.points) {
      scene.remove(simRef.current.points);
      simRef.current.points.geometry.dispose();
      (simRef.current.points.material as THREE.Material).dispose();
    }

    const uArr = u instanceof Float32Array ? u : new Float32Array(u);
    const vArr = v instanceof Float32Array ? v : new Float32Array(v);

    const speeds: number[] = [];
    let speedSum = 0;
    let validSpeedCount = 0;
    for (let i = 0; i < uArr.length; i++) {
      const sp = Math.hypot(uArr[i], vArr[i]);
      if (!Number.isNaN(sp)) {
        speeds.push(sp);
        speedSum += sp;
        validSpeedCount++;
      }
    }
    speeds.sort((a, b) => a - b);
    let maxSpeed = 1.0;
    if (speeds.length > 0) maxSpeed = speeds[Math.floor((speeds.length - 1) * SPEED_PERCENTILE)] || 1.0;
    
    // Вычисляем среднюю скорость ветра для всего канваса
    const averageWindSpeed = validSpeedCount > 0 ? speedSum / validSpeedCount : 1.0;
    
    // Передаем реальную скорость обратно через callback
    if (onRealWindSpeedCalculated) {
      onRealWindSpeedCalculated(averageWindSpeed);
    }
    
    // Сохраняем windSpeed как множитель для реальной скорости
    windSpeedRef.current = windSpeed;

    // Создаем максимальное количество частиц, но будем использовать только часть в зависимости от зума
    const actualParticleCount = MAX_PARTICLE_COUNT;

    const px = new Float32Array(actualParticleCount);
    const py = new Float32Array(actualParticleCount);
    const life = new Float32Array(actualParticleCount);
    const particleSpeeds = new Float32Array(actualParticleCount);

    const maxTrailLength = 200; // Увеличена максимальная длина трейла для более длинных хвостов
    const trailsX = Array.from({ length: actualParticleCount }, () => new Float32Array(maxTrailLength));
    const trailsY = Array.from({ length: actualParticleCount }, () => new Float32Array(maxTrailLength));

    const defaultBounds = { xMin: 0, xMax: width - 1, yMin: 0, yMax: height - 1 };
    for (let i = 0; i < actualParticleCount; i++) {
      const p = randomPosInBounds(width, height, defaultBounds);
      px[i] = p.x;
      py[i] = p.y;
      life[i] = Math.floor(Math.random() * LIFE_STEPS);
      particleSpeeds[i] = 0;
      trailsX[i].fill(p.x);
      trailsY[i].fill(p.y);
    }

    const SEG = maxTrailLength - 1;
    const totalVerts = actualParticleCount * SEG * 2;
    const linePositions = new Float32Array(totalVerts * 3);
    const lineColors = new Float32Array(totalVerts * 4);
    const lineWidths = new Float32Array(totalVerts); // Атрибут для градиента толщины (голова толще, хвост тоньше)

    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    lineGeom.setAttribute('color', new THREE.BufferAttribute(lineColors, 4));
    lineGeom.setAttribute('lineWidth', new THREE.BufferAttribute(lineWidths, 1));
    
    const lineMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      linewidth: 2.0, // Базовая толщина для заостренного хвоста
    });

    // Используем THREE.Line вместо LineSegments для поддержки linewidth
    // Но для переменной толщины нужен кастомный шейдер, поэтому используем LineSegments
    // с базовой толщиной и визуальным эффектом через альфа-канал
    const lineSegments = new THREE.LineSegments(lineGeom, lineMaterial);
    lineSegments.frustumCulled = false;
    scene.add(lineSegments);

    // Создаем Points для круглой головки
    const pointPositions = new Float32Array(actualParticleCount * 3);
    const pointColors = new Float32Array(actualParticleCount * 4);
    const pointSizes = new Float32Array(actualParticleCount);

    const pointGeom = new THREE.BufferGeometry();
    pointGeom.setAttribute('position', new THREE.BufferAttribute(pointPositions, 3));
    pointGeom.setAttribute('color', new THREE.BufferAttribute(pointColors, 4));
    pointGeom.setAttribute('size', new THREE.BufferAttribute(pointSizes, 1));

    // Создаем текстуру для круглой точки
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.8)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;

    const pointMaterial = new THREE.PointsMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      size: 4.0, // Размер головки равен ширине хвоста
      sizeAttenuation: false, // Фиксированный размер независимо от расстояния
      map: texture, // Используем текстуру для круглой формы
      alphaTest: 0.1,
    });

    const points = new THREE.Points(pointGeom, pointMaterial);
    points.frustumCulled = false;
    scene.add(points);

    const segmentColorsBase = new Float32Array(SEG);
    for (let j = 0; j < SEG; j++) {
      const t = j / (SEG - 1);
      // Резкое затухание для заостренного хвоста
      segmentColorsBase[j] = Math.pow(1.0 - t, 1.2); // Увеличена степень для более резкого затухания
    }

    simRef.current = {
      width, height, uArr, vArr, maxSpeed,
      px, py, life, speeds: particleSpeeds,
      trailsX, trailsY,
      linePositions, lineColors, lineSegments: lineSegments as any, segmentColorsBase,
      lineWidths, // Добавляем атрибут для градиента толщины
      pointPositions, pointColors, pointSizes, points: points as any
    } as any;
  };

  const step = () => {
    if (!simRef.current || !windVisibleRef.current) return;

    const sim = simRef.current;
    const { width, height, px, py, life, trailsX, trailsY, linePositions, lineColors, lineWidths, pointPositions, pointColors, pointSizes } = sim;
    const maxTrailLength = trailsX[0].length;
    const SEG = maxTrailLength - 1;
    
    const isDark = darkThemeRef.current;
    const activeTrailLen = Math.min(Math.floor(trailLengthRef.current), maxTrailLength - 1);
    
    const zoomFactor = Math.max(0.2, Math.min(50, zoomScaleRef.current));
    // Используем реальную скорость ветра из растра вместо фиксированного множителя
    // Базовый множитель для нормализации скорости ветра (м/с) для анимации
    // Уменьшен для замедления анимации относительно реальной скорости ветра
    const baseSpeedNormalizer = 0.015; // Немного увеличен для чуть более быстрой анимации, но все еще использует реальные данные 

    const bounds = visibleGridBoundsRef.current;
    const hasBounds = bounds && bounds.xMax > bounds.xMin && bounds.yMax > bounds.yMin;
    
    const spawnBounds = hasBounds ? bounds : { xMin: 0, xMax: width - 1, yMin: 0, yMax: height - 1 };

    const transform = transformRef.current;
    const viewWidth = viewRef.current?.width || 800;
    const viewHeight = viewRef.current?.height || 600;

    const HIDDEN = 99999;
    
    // Используем только активное количество частиц в зависимости от зума
    const activeParticleCount = activeParticleCountRef.current;

    for (let i = 0; i < Math.min(px.length, activeParticleCount); i++) {
      let x = px[i];
      let y = py[i];
      let dead = false;

      const uVal = sampleBilinear(sim.uArr, x, y, width, height);
      const vVal = sampleBilinear(sim.vArr, x, y, width, height);
      
      let sp = 0;
      if (Number.isNaN(uVal) || Number.isNaN(vVal)) {
        dead = true;
      } else {
        sp = Math.hypot(uVal, vVal);
        sim.speeds[i] = sp;
        if (sp < MIN_SPEED_THRESHOLD) dead = true;
      }

      life[i]++;
      if (life[i] > LIFE_STEPS) dead = true;

      if (hasBounds) {
        const margin = 5;
        if (x < bounds.xMin - margin || x > bounds.xMax + margin || 
            y < bounds.yMin - margin || y > bounds.yMax + margin) {
          life[i] += 10;
        }
      }

      if (!dead) {
        // Используем реальную скорость ветра из растра для движения частицы
        // Нормализуем скорость относительно максимальной скорости в данных
        const normalizedSpeed = Math.min(sp / sim.maxSpeed, 1.0);
        // Базовый шаг с учетом зума
        const baseStep = BASE_SPEED_FACTOR / zoomFactor;
        // Движение пропорционально реальной скорости ветра из растра
        // sp - реальная скорость ветра в м/с, нормализуем для плавной анимации
        // windSpeedRef.current используется как множитель для ускорения/замедления
        const speedFactor = sp * baseSpeedNormalizer * windSpeedRef.current;
        // В emit mode при высоком zoom: замедляем частицы (zoomFactor клипается на 50
        // и компенсация ломается → частицы летят быстрее на экране)
        let emitSpeedScale = 1.0;
        if (isEmitLockedRef.current) {
          const currentZoomForSpeed = viewRef.current?.zoom ?? MIN_ZOOM_LEVEL;
          const sr = Math.max(0, Math.min(1, (currentZoomForSpeed - 12) / 7)); // 12→19
          emitSpeedScale = Math.max(0.35, 1 - sr * 0.65); // zoom 12: 1.0, zoom 19: 0.35
        }
        // Увеличены коэффициенты для более длинных черточек без изменения скорости движения
        const moveDist = baseStep * (2.5 + 0.5 * normalizedSpeed) * speedFactor * emitSpeedScale;
        
        x += (uVal / sp) * moveDist;
        y -= (vVal / sp) * moveDist;

        if (x < 0 || x >= width - 1 || y < 0 || y >= height - 1) dead = true;
      }

      if (dead) {
        const p = randomPosInBounds(width, height, spawnBounds);
        x = p.x;
        y = p.y;
        life[i] = 0;
        sim.speeds[i] = 0;
        trailsX[i].fill(x);
        trailsY[i].fill(y);
      }

      px[i] = x;
      py[i] = y;

      const tx = trailsX[i];
      const ty = trailsY[i];
      tx.copyWithin(1, 0);
      ty.copyWithin(1, 0);
      tx[0] = x;
      ty[0] = y;

      // Цвет: темная тема = черный для головы, белый для следа; светлая = белый
      const [baseR, baseG, baseB] = getColorForSpeed(sim.speeds[i], isDark);
      const ageRel = life[i] / LIFE_STEPS;
      
      let lifeFade = 1.0;
      if (ageRel < 0.1) {
        lifeFade = ageRel / 0.1;
      } else if (ageRel > 0.7) {
        lifeFade = (1.0 - ageRel) / 0.3;
      }
      lifeFade = Math.max(0, Math.min(1, lifeFade));

      // Длина черточки зависит от скорости ветра: минимальные - максимальной длины, максимальные - в 2 раза меньше
      // Нормализуем скорость относительно максимальной скорости в данных
      const normalizedSpeed = Math.min(sim.speeds[i] / sim.maxSpeed, 1.0);
      // При минимальной скорости (0) - максимальная длина, при максимальной (1) - половина длины
      const maxLength = maxTrailLength - 1; // 199
      const minLength = Math.floor(maxLength / 2); // 99
      // Инвертируем: чем больше скорость, тем короче черточка
      let maxSegIdx = Math.floor(maxLength - normalizedSpeed * (maxLength - minLength));

      // В режиме метана при zoom >= 12: квадратично сокращаем трейл.
      // До zoom 12: трейл оригинальный.
      // zoom 12 → полный, zoom 13 → ~110 сег, zoom 14 → ~35 сег, zoom 15+ → 15 сег
      if (isEmitLockedRef.current) {
        const EMIT_START_ZOOM = 12;
        const EMIT_MAX_ZOOM = 16;
        const currentZoomForTrail = viewRef.current?.zoom ?? MIN_ZOOM_LEVEL;
        const emitRatio = Math.max(0, Math.min(1, (currentZoomForTrail - EMIT_START_ZOOM) / (EMIT_MAX_ZOOM - EMIT_START_ZOOM)));
        if (emitRatio > 0) {
          const reduceFactor = Math.pow(1 - emitRatio, 2);
          const emitMaxSeg = Math.max(15, Math.round(SEG * (0.08 + 0.35 * reduceFactor)));
          maxSegIdx = Math.min(maxSegIdx, emitMaxSeg);
        }
      }

      // Сохраняем цвет для головки
      let headR = baseR, headG = baseG, headB = baseB;
      if (isDark) {
        headR = 0;
        headG = 0;
        headB = 0;
      } else {
        headR = 1;
        headG = 1;
        headB = 1;
      }

      for (let j = 0; j < SEG; j++) {
        const posIdx = (i * SEG + j) * 6;
        const colorIdx = (i * SEG + j) * 8;
        const widthIdx = (i * SEG + j) * 2;
        
        if (j < maxSegIdx) {
          const screenX1 = transform.offsetX + tx[j] * transform.scaleX;
          const screenY1 = transform.offsetY + ty[j] * transform.scaleY;
          const screenX2 = transform.offsetX + tx[j + 1] * transform.scaleX;
          const screenY2 = transform.offsetY + ty[j + 1] * transform.scaleY;
          
          const wx1 = (screenX1 / viewWidth) * 2 - 1;
          const wy1 = 1 - (screenY1 / viewHeight) * 2;
          const wx2 = (screenX2 / viewWidth) * 2 - 1;
          const wy2 = 1 - (screenY2 / viewHeight) * 2;

          linePositions[posIdx] = wx1;
          linePositions[posIdx + 1] = wy1;
          linePositions[posIdx + 2] = 0;
          linePositions[posIdx + 3] = wx2;
          linePositions[posIdx + 4] = wy2;
          linePositions[posIdx + 5] = 0;

          const tailFade = sim.segmentColorsBase[j];
          
          // Градиент толщины через альфа-канал: заостренный конус от головки к хвосту
          const normalizedPos = j / Math.max(1, maxSegIdx);
          // Хвост как заостренный конус: толще у головки (1.0), резко сужается к концу (0.0)
          // У головки (j=0) альфа = 1.0, у конца хвоста (j=maxSegIdx) альфа = 0.0
          const headAlpha = 1.0 - normalizedPos; // Линейный переход от 1.0 до 0.0 для заостренного хвоста
          const normalizedPos2 = Math.min(1.0, (j + 1) / Math.max(1, maxSegIdx));
          const headAlpha2 = 1.0 - normalizedPos2;
          
          // Комбинируем tailFade с headAlpha для заостренного градиента
          // Хвост резко сужается от головки к концу
          const alpha1 = Math.min(1.0, tailFade * lifeFade * headAlpha); // Убрано умножение на 4.5 для нормальной ширины
          const alpha2 = Math.min(1.0, sim.segmentColorsBase[Math.min(j + 1, SEG - 1)] * lifeFade * headAlpha2);
          
          // Для темного режима: полностью черный цвет
          // Для светлого режима: белый цвет
          let r, g, b, r2, g2, b2;
          if (isDark) {
            // Полностью черный цвет для всех частей черточки
            r = baseR; // 0 (черный)
            g = baseG; // 0 (черный)
            b = baseB; // 0 (черный)
            r2 = baseR;
            g2 = baseG;
            b2 = baseB;
          } else {
            // Светлый режим: белый цвет
            r = baseR;
            g = baseG;
            b = baseB;
            r2 = baseR;
            g2 = baseG;
            b2 = baseB;
          }
          
          // Увеличиваем яркость для головы (визуально делает толще)
          // Увеличена яркость для более видимых и толстых линий
          const headBrightness = 1.0; // Максимальная яркость для всех частей хвоста
          const headBrightness2 = 1.0;
          
          lineWidths[widthIdx] = headAlpha; // Сохраняем для возможного использования в шейдере
          lineWidths[widthIdx + 1] = headAlpha2;
          
          lineColors[colorIdx] = r * headBrightness;
          lineColors[colorIdx + 1] = g * headBrightness;
          lineColors[colorIdx + 2] = b * headBrightness;
          lineColors[colorIdx + 3] = alpha1;
          
          lineColors[colorIdx + 4] = r2 * headBrightness2;
          lineColors[colorIdx + 5] = g2 * headBrightness2;
          lineColors[colorIdx + 6] = b2 * headBrightness2;
          lineColors[colorIdx + 7] = alpha2;
        } else {
          linePositions[posIdx] = HIDDEN;
          linePositions[posIdx + 1] = HIDDEN;
          linePositions[posIdx + 3] = HIDDEN;
          linePositions[posIdx + 4] = HIDDEN;
          
          lineColors[colorIdx + 3] = 0;
          lineColors[colorIdx + 7] = 0;
        }
      }

      // Отрисовка круглой головки
      if (maxSegIdx > 0 && tx.length > 0) {
        const headX = transform.offsetX + tx[0] * transform.scaleX;
        const headY = transform.offsetY + ty[0] * transform.scaleY;
        const wx = (headX / viewWidth) * 2 - 1;
        const wy = 1 - (headY / viewHeight) * 2;

        const pointIdx = i * 3;
        const pointColorIdx = i * 4;

        pointPositions[pointIdx] = wx;
        pointPositions[pointIdx + 1] = wy;
        pointPositions[pointIdx + 2] = 0;

        // Цвет головки такой же, как у черточки
        pointColors[pointColorIdx] = headR;
        pointColors[pointColorIdx + 1] = headG;
        pointColors[pointColorIdx + 2] = headB;
        pointColors[pointColorIdx + 3] = lifeFade; // Альфа зависит от возраста частицы

        // Размер головки равен ширине хвоста
        pointSizes[i] = 4.0 * lifeFade;
      } else {
        // Скрываем точку, если черточка не видна
        const pointIdx = i * 3;
        const pointColorIdx = i * 4;
        pointPositions[pointIdx] = HIDDEN;
        pointPositions[pointIdx + 1] = HIDDEN;
        pointPositions[pointIdx + 2] = HIDDEN;
        pointColors[pointColorIdx + 3] = 0;
        pointSizes[i] = 0;
      }
    }
    
    // Скрываем линии и головки только когда activeParticleCount уменьшился
    if (px.length > activeParticleCount && activeParticleCount !== prevActiveParticleCountRef.current) {
      prevActiveParticleCountRef.current = activeParticleCount;
      for (let i = activeParticleCount; i < px.length; i++) {
        // Скрываем линии
        for (let j = 0; j < SEG; j++) {
          const posIdx = (i * SEG + j) * 6;
          const colorIdx = (i * SEG + j) * 8;
          const widthIdx = (i * SEG + j) * 2;
          
          linePositions[posIdx] = HIDDEN;
          linePositions[posIdx + 1] = HIDDEN;
          linePositions[posIdx + 3] = HIDDEN;
          linePositions[posIdx + 4] = HIDDEN;
          
          lineWidths[widthIdx] = 0;
          lineWidths[widthIdx + 1] = 0;
          
          lineColors[colorIdx + 3] = 0;
          lineColors[colorIdx + 7] = 0;
        }
        
        // Скрываем головки (точки)
        const pointIdx = i * 3;
        const pointColorIdx = i * 4;
        pointPositions[pointIdx] = HIDDEN;
        pointPositions[pointIdx + 1] = HIDDEN;
        pointPositions[pointIdx + 2] = HIDDEN;
        pointColors[pointColorIdx + 3] = 0;
        pointSizes[i] = 0;
      }
    }

    sim.lineSegments.geometry.attributes.position.needsUpdate = true;
    sim.lineSegments.geometry.attributes.color.needsUpdate = true;
    if (sim.lineSegments.geometry.attributes.lineWidth) {
      sim.lineSegments.geometry.attributes.lineWidth.needsUpdate = true;
    }

    // Обновляем точки для головки
    if (sim.points) {
      sim.points.geometry.attributes.position.needsUpdate = true;
      sim.points.geometry.attributes.color.needsUpdate = true;
      sim.points.geometry.attributes.size.needsUpdate = true;
    }
  };

  const updateCanvasTransform = () => {
    if (!viewRef.current || !containerRef.current || !simRef.current) return;

    const view = viewRef.current;
    const container = containerRef.current;
    const { minLat, maxLat, minLon, maxLon } = rasterBoundsRef.current;
    const { width: gridWidth, height: gridHeight } = simRef.current;

    try {
      const p1 = view.toScreen({ x: minLon, y: maxLat, spatialReference: { wkid: 4326 } } as any);
      const p2 = view.toScreen({ x: maxLon, y: minLat, spatialReference: { wkid: 4326 } } as any);

      if (!p1 || !p2) return;

      const dataWidth = p2.x - p1.x;
      const dataHeight = p2.y - p1.y;

      if (!isFinite(dataWidth) || !isFinite(dataHeight) || dataWidth <= 0 || dataHeight <= 0) {
        return;
      }

      transformRef.current = {
        offsetX: p1.x,
        offsetY: p1.y,
        scaleX: dataWidth / gridWidth,
        scaleY: dataHeight / gridHeight
      };

      const pixelsPerGridX = dataWidth / gridWidth;
      const basePixelsPerGrid = 10;
      zoomScaleRef.current = pixelsPerGridX / basePixelsPerGrid;

      // Вычисляем активное количество частиц на основе уровня зума
      const currentZoom = view.zoom ?? MIN_ZOOM_LEVEL;
      // Для дефолтного зума (~7) показываем столько же линий, как на минимальном зуме (max zoom-out)
      const densityZoom = currentZoom <= MIN_ZOOM_LEVEL + 1 ? MIN_ZOOM_LEVEL : currentZoom;

      let activeParticleCount: number;
      // Обычный режим (оригинальная формула): zoom 6→12, частицы 4500→900
      const zoomRatio = Math.max(0, Math.min(1, (densityZoom - MIN_ZOOM_LEVEL) / (MAX_ZOOM_LEVEL - MIN_ZOOM_LEVEL)));
      activeParticleCount = Math.round(
        MIN_PARTICLE_COUNT + (MAX_PARTICLE_COUNT - MIN_PARTICLE_COUNT) * (1 - zoomRatio)
      );

      if (isEmitLockedRef.current) {
        // При zoom >= 12 и methane mode — квадратично снижаем частицы.
        // До zoom 12: оригинальное поведение (seamless).
        // zoom 12 → 900, zoom 13 → ~550, zoom 14 → ~300, zoom 15 → ~150, zoom 16+ → 100
        const EMIT_START_ZOOM = 12;
        const EMIT_MAX_ZOOM = 16;
        const EMIT_MIN_COUNT = 100;
        const emitRatio = Math.max(0, Math.min(1, (densityZoom - EMIT_START_ZOOM) / (EMIT_MAX_ZOOM - EMIT_START_ZOOM)));
        if (emitRatio > 0) {
          const reduceFactor = Math.pow(1 - emitRatio, 2); // квадратичный — резче снижает
          activeParticleCount = Math.round(EMIT_MIN_COUNT + (MIN_PARTICLE_COUNT - EMIT_MIN_COUNT) * reduceFactor);
        }
      }
      activeParticleCountRef.current = activeParticleCount;

      const screenWidth = view.width;
      const screenHeight = view.height;
      
      container.style.transform = 'translate(0, 0)';
      container.style.width = `${screenWidth}px`;
      container.style.height = `${screenHeight}px`;
      
      if (rendererRef.current) {
        const renderer = rendererRef.current;
        const canvas = renderer.domElement;
        
        if (Math.abs(canvas.width - screenWidth) > 1 || Math.abs(canvas.height - screenHeight) > 1) {
          renderer.setSize(screenWidth, screenHeight, false);
          canvas.style.width = `${screenWidth}px`;
          canvas.style.height = `${screenHeight}px`;
        }
      }

      const gridX1 = (0 - p1.x) / (dataWidth / gridWidth);
      const gridY1 = (0 - p1.y) / (dataHeight / gridHeight);
      const gridX2 = (screenWidth - p1.x) / (dataWidth / gridWidth);
      const gridY2 = (screenHeight - p1.y) / (dataHeight / gridHeight);

      visibleGridBoundsRef.current = {
        xMin: Math.max(0, Math.min(gridX1, gridX2)),
        xMax: Math.min(gridWidth - 1, Math.max(gridX1, gridX2)),
        yMin: Math.max(0, Math.min(gridY1, gridY2)),
        yMax: Math.min(gridHeight - 1, Math.max(gridY1, gridY2))
      };

    } catch (e) { 
      // Ignore errors
    }
  };

  const animate = () => {
    if (!isAnimatingRef.current) return;
    updateCanvasTransform();
    step();
    if (rendererRef.current && sceneRef.current && cameraRef.current) {
      rendererRef.current.render(sceneRef.current, cameraRef.current);
    }
    animationFrameRef.current = requestAnimationFrame(animate);
  };

  // ОПТИМИЗАЦИЯ: Приоритетная загрузка для выбранного часа - быстро и без задержек
  useEffect(() => {
    if (!enabled || !viewRef.current || !date) return;
    
    // Отменяем предыдущую загрузку
    if (mainLoadAbortRef.current) {
      mainLoadAbortRef.current.abort();
    }
    mainLoadAbortRef.current = new AbortController();
    const abortSignal = mainLoadAbortRef.current.signal;
    
    let isMounted = true;
    
    const loadData = async () => {
      setLoadingState(true);
      try {
        await checkImageServerBands(imageServerUrl);
        
        if (abortSignal.aborted || !isMounted) return;
        
        const rasterInfo = await getOriginalRasterSize(imageServerUrl);
        // Сохраняем границы растра в ref
        rasterBoundsRef.current = rasterInfo.bounds;
        
        if (abortSignal.aborted || !isMounted) return;
        
        // ОПТИМИЗАЦИЯ: Приоритетная загрузка для выбранного часа (priority = true)
        const windData = await fetchWindDataFromImageServer(
          imageServerUrl, 
          rasterInfo.bounds, 
          { width: rasterInfo.width, height: rasterInfo.height }, 
          date, 
          hour,
          true, // priority = true для быстрой загрузки
          abortSignal, // Передаем сигнал отмены
          windHeight
        );
        
        if (abortSignal.aborted || !isMounted) return;
        
        if (windData && sceneRef.current) {
          init({ 
            scene: sceneRef.current, 
            width: windData.width, 
            height: windData.height, 
            u: windData.u, 
            v: windData.v 
          });
          setLoadingState(false);
        } else {
          setLoadingState(false);
        }
      } catch (error) {
        if (isMounted && !abortSignal.aborted) {
          setLoadingState(false);
        }
      }
    };
    
    loadData();
    return () => { 
      isMounted = false;
      if (mainLoadAbortRef.current) {
        mainLoadAbortRef.current.abort();
      }
    };
  }, [enabled, date, hour, imageServerUrl, windHeight]);

  // ОПТИМИЗАЦИЯ: Отключаем предзагрузку остальных часов, чтобы избежать тысяч identify запросов
  // Предзагрузка будет включена только когда exportImage начнет работать правильно
  // useEffect(() => {
  //   // Предзагрузка отключена для предотвращения тысяч identify запросов
  // }, [enabled, date, hour, imageServerUrl, prefetchHours, viewRef, prefetchWhenDisabled]);

  useEffect(() => {
    if (simRef.current && sceneRef.current) {
      const { width, height, uArr, vArr } = simRef.current;
      init({ scene: sceneRef.current, width, height, u: uArr, v: vArr });
    }
  }, [particleCount]);

  useEffect(() => { darkThemeRef.current = darkTheme; }, [darkTheme]);
  useEffect(() => { windSpeedRef.current = windSpeed; }, [windSpeed]);
  useEffect(() => { trailLengthRef.current = trailLength; }, [trailLength]);
  useEffect(() => { isEmitLockedRef.current = isEmitLocked; }, [isEmitLocked]);

  useEffect(() => {
    if (!enabled || !viewRef.current) {
      isAnimatingRef.current = false;
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      return;
    }
    const view = viewRef.current;
    const mapContainer = view.container as HTMLElement;
    
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.pointerEvents = 'none';
    container.style.zIndex = '1';
    container.style.left = '0';
    container.style.top = '0';
    container.style.overflow = 'hidden';
    mapContainer.appendChild(container);
    containerRef.current = container;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    camera.position.z = 5;
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ 
      alpha: true, 
      antialias: true,
      powerPreference: 'high-performance'
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    isAnimatingRef.current = true;
    animate();

    const handles = [
      view.watch('extent', updateCanvasTransform),
      view.watch('rotation', updateCanvasTransform),
      view.watch('zoom', updateCanvasTransform)
    ];
    window.addEventListener('resize', updateCanvasTransform);

    return () => {
      isAnimatingRef.current = false;
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      handles.forEach(h => h.remove());
      window.removeEventListener('resize', updateCanvasTransform);
      
      if (simRef.current?.lineSegments) {
        simRef.current.lineSegments.geometry.dispose();
        (simRef.current.lineSegments.material as THREE.Material).dispose();
      }
      if (rendererRef.current) {
        rendererRef.current.dispose();
      }
      container.remove();
      
      containerRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      simRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    windVisibleRef.current = enabled;
    if (simRef.current?.lineSegments) simRef.current.lineSegments.visible = enabled;
  }, [enabled]);

  return { loading, setVisible: (v: boolean) => { windVisibleRef.current = v; } };
};
