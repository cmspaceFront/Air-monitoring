import type { OverlayLayerKey } from '../constants';

/** Строка таблицы справочного оверлея (как MethaneRasterRecord для EMIT) */
export interface OverlayFeatureRecord {
  objectId: number;
  layerKey: OverlayLayerKey;
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  date: string | null;
  year: string | number | null;
  viloyat: string | null;
  oblast: string | null;
  rayon: string | null;
  tur: string | null;
  /** IES / справочники: название объекта (nomi) */
  nomi: string | null;
  /** IES: назначение (vazifasi) */
  vazifasi: string | null;
  area: number | null;
  latitude: number | null;
  longitude: number | null;
  /** Сырые атрибуты сервиса */
  attrs: Record<string, unknown>;
}

const pick = (attrs: Record<string, any>, ...keys: string[]): unknown => {
  for (const k of keys) {
    if (attrs[k] != null && String(attrs[k]).trim() !== '') return attrs[k];
    const found = Object.keys(attrs).find((ak) => ak.toLowerCase() === k.toLowerCase());
    if (found && attrs[found] != null && String(attrs[found]).trim() !== '') return attrs[found];
  }
  return null;
};

const toNum = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const toStr = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s || null;
};

const formatDateVal = (v: unknown): string | null => {
  if (v == null) return null;
  if (typeof v === 'number' && v > 1e11) {
    try { return new Date(v).toISOString().slice(0, 10); } catch { return String(v); }
  }
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{12,13}$/.test(s)) {
    try { return new Date(Number(s)).toISOString().slice(0, 10); } catch { return s; }
  }
  return s.length >= 10 ? s.slice(0, 10) : s;
};

export const getOverlayObjectId = (attrs: Record<string, any>, fallbackIndex: number): number => {
  const raw = pick(attrs, 'OBJECTID', 'objectid', 'ObjectID', 'FID', 'fid', 'id');
  const n = toNum(raw);
  return n != null ? n : fallbackIndex + 1;
};

export const extentFromGeometryJson = (
  g: any,
): { xmin: number; ymin: number; xmax: number; ymax: number } | null => {
  if (!g) return null;
  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  const push = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < xmin) xmin = x;
    if (y < ymin) ymin = y;
    if (x > xmax) xmax = x;
    if (y > ymax) ymax = y;
  };
  if (Array.isArray(g.rings)) {
    for (const ring of g.rings) {
      for (const pt of ring) push(Number(pt[0]), Number(pt[1]));
    }
  } else if (Array.isArray(g.paths)) {
    for (const path of g.paths) {
      for (const pt of path) push(Number(pt[0]), Number(pt[1]));
    }
  } else if (g.x != null && g.y != null) {
    push(Number(g.x), Number(g.y));
    const pad = 0.005;
    return { xmin: xmin - pad, ymin: ymin - pad, xmax: xmax + pad, ymax: ymax + pad };
  } else {
    return null;
  }
  if (!Number.isFinite(xmin) || xmin === Infinity) return null;
  if (xmin === xmax) { xmin -= 0.002; xmax += 0.002; }
  if (ymin === ymax) { ymin -= 0.002; ymax += 0.002; }
  return { xmin, ymin, xmax, ymax };
};

/**
 * Площадь → м².
 * Приоритет:
 * 1) maydoni / area — гектары (колонка в сервисах)
 * 2) Shape__Area — м² (проекция), если атрибута area нет
 *
 * teplitsa: крошечный `area` (~1e-4) + нормальный `maydoni` (га) — берём maydoni.
 */
export const resolveOverlayAreaM2 = (attrs: Record<string, any>): number | null => {
  const maydoni = toNum(pick(attrs, 'maydoni', 'Maydoni', 'MAYDONI'));
  if (maydoni != null && maydoni > 0) {
    return maydoni * 10_000; // ha → m²
  }

  // air_database отдаёт area с префиксом таблицы: ecogis.sde.air_greenhouse.area
  const qualifiedAreaKey = Object.keys(attrs).find((k) => k.toLowerCase().endsWith('.area'));
  const areaHa = toNum(
    pick(attrs, 'area', 'AREA', 'Area') ?? (qualifiedAreaKey ? attrs[qualifiedAreaKey] : null),
  );
  // гектары: от сотых долей; отсекаем мусор вроде 0.0002 у теплиц
  if (areaHa != null && areaHa >= 0.001) {
    return areaHa * 10_000;
  }

  const shapeM2 = toNum(pick(
    attrs,
    'Shape__Area',
    'SHAPE__Area',
    'SHAPE_Area',
    'shape_area',
    'shape__are',
  ));
  if (shapeM2 != null && shapeM2 > 0) {
    return Math.abs(shapeM2);
  }

  if (areaHa != null && areaHa > 0) {
    return areaHa * 1e6; // крошечный area как км² → м²
  }
  return null;
};

export const buildOverlayFeatureRecord = (
  attrs: Record<string, any>,
  geometryJson: any,
  layerKey: OverlayLayerKey,
  index: number,
): OverlayFeatureRecord | null => {
  const extent = extentFromGeometryJson(geometryJson) || {
    // без геометрии (таблица FeatureLayer) — зум только через geometry hit / query по OID
    xmin: Number.NaN,
    ymin: Number.NaN,
    xmax: Number.NaN,
    ymax: Number.NaN,
  };
  const objectId = getOverlayObjectId(attrs, index);
  return {
    objectId,
    layerKey,
    ...extent,
    date: formatDateVal(pick(attrs, 'date', 'sana', 'last_edited_date', 'created_date')),
    year: toStr(pick(attrs, 'yil', 'year', 'Yil')) ?? toNum(pick(attrs, 'yil', 'year')),
    viloyat: toStr(pick(attrs, 'viloyat', 'Viloyat', 'viloyat_no', 'viloyat_nomi')),
    oblast: toStr(pick(attrs, 'область', 'oblast', 'region', 'hudud_nomi')),
    rayon: toStr(pick(attrs, 'район', 'rayon', 'tuman', 'district', 'tuman_nomi')),
    tur: toStr(pick(attrs, 'tur', 'type', 'TYPE', 'analiz', 'issiq_turi')),
    nomi: toStr(pick(attrs, 'nomi', 'Nomi', 'name', 'Name', 'NAME')),
    vazifasi: toStr(pick(attrs, 'vazifasi', 'Vazifasi', 'vazifa', 'purpose', 'function')),
    /** Всегда м² (см. resolveOverlayAreaM2) */
    area: resolveOverlayAreaM2(attrs),
    latitude: toNum(pick(attrs, 'latitude', 'lat', 'y')),
    longitude: toNum(pick(attrs, 'longitude', 'lon', 'x')),
    attrs: { ...attrs },
  };
};

/**
 * area в OverlayFeatureRecord уже в м² после resolveOverlayAreaM2.
 */
export const overlayAreaM2 = (raw: number | null | undefined): number | null => {
  if (raw == null || !Number.isFinite(raw)) return null;
  return Math.abs(raw);
};

export const overlayAreaToKm2 = (raw: number | null | undefined): number => {
  const m2 = overlayAreaM2(raw);
  return m2 == null ? 0 : m2 / 1e6;
};

/** Формат одной записи — всегда гектары (как атрибут area в сервисах) */
export const formatOverlayArea = (raw: number | null | undefined): string => {
  const m2 = overlayAreaM2(raw);
  if (m2 == null) return '—';
  const ha = m2 / 10_000;
  if (ha < 0.01) return `${ha.toFixed(4)} ha`;
  if (ha < 10) return `${ha.toFixed(2)} ha`;
  if (ha < 1000) return `${ha.toFixed(2)} ha`;
  return `${ha.toLocaleString('en-US', { maximumFractionDigits: 2 })} ha`;
};

/** Сумма (вход — km²) — тоже всегда в гектарах */
export const formatOverlayAreaSumKm2 = (km2: number): string => {
  if (!Number.isFinite(km2) || km2 <= 0) return '0 ha';
  const ha = km2 * 100; // 1 km² = 100 ha
  if (ha < 0.01) return `${ha.toFixed(4)} ha`;
  if (ha < 10) return `${ha.toFixed(2)} ha`;
  return `${ha.toLocaleString('en-US', { maximumFractionDigits: 2 })} ha`;
};

/** Валидный bbox для goTo (не «пустые» 0/NaN и не перепутанные метры как градусы без проверки). */
export const hasValidOverlayExtent = (
  xmin: number | null | undefined,
  ymin: number | null | undefined,
  xmax: number | null | undefined,
  ymax: number | null | undefined,
): boolean => {
  if (xmin == null || ymin == null || xmax == null || ymax == null) return false;
  if (![xmin, ymin, xmax, ymax].every((v) => Number.isFinite(v))) return false;
  if (xmin === 0 && ymin === 0 && xmax === 0 && ymax === 0) return false;
  // lon/lat
  if (
    Math.abs(xmin) <= 180 && Math.abs(xmax) <= 180 &&
    Math.abs(ymin) <= 90 && Math.abs(ymax) <= 90
  ) {
    return xmax >= xmin && ymax >= ymin;
  }
  // Web Mercator / projected meters
  return Math.abs(xmin) > 1000 || Math.abs(xmax) > 1000;
};

/** wkid для bbox: градусы → 4326, иначе 3857 */
export const overlayExtentWkid = (xmin: number, xmax: number): number =>
  Math.abs(xmin) <= 180 && Math.abs(xmax) <= 180 ? 4326 : 3857;

/** Нормализация названий регионов для сравнения */
const normalizeRegionText = (value: unknown): string => {
  if (value == null) return '';
  return String(value)
    .toLowerCase()
    .replace(/[''`ʻʼʹ]/g, '')
    .replace(/o[ʻ'`]|ў|ö/g, 'o')
    .replace(/g[ʻ'`]|ғ|ğ/g, 'g')
    .replace(/sh/g, 'sh')
    .replace(/\s+/g, ' ')
    .trim();
};

/** SOATO: город Ташкент / Ташкентская область */
export const TASHKENT_CITY_SOATO = '1726';
export const TASHKENT_VILOYAT_SOATO = '1727';

/** bbox: город Ташкент + Ташкентская область (WGS84) — для query/фильтрации.
 * ymin опущен до 40.20, чтобы включить Sirdaryo IES (~40.25) у южной границы.
 */
export const TASHKENT_OVERLAY_EXTENT = {
  xmin: 68.35,
  ymin: 40.20,
  xmax: 70.35,
  ymax: 41.95,
};

/** Только город Ташкент (для zoom out после клика по строке) */
export const TASHKENT_CITY_EXTENT = {
  xmin: 69.05,
  ymin: 41.15,
  xmax: 69.45,
  ymax: 41.45,
};

/** Только Ташкентская область */
export const TASHKENT_VILOYAT_EXTENT = {
  xmin: 68.45,
  ymin: 40.45,
  xmax: 70.25,
  ymax: 41.85,
};

export const getTashkentZoomExtent = (soato: string | null | undefined) => {
  if (soato === TASHKENT_CITY_SOATO) return TASHKENT_CITY_EXTENT;
  if (soato === TASHKENT_VILOYAT_SOATO) return TASHKENT_VILOYAT_EXTENT;
  return TASHKENT_OVERLAY_EXTENT;
};

/**
 * Только Тошкент шаҳар / Тошкент вилояти.
 * Остальные регионы для справочных оверлеев скрываем.
 */
export const isTashkentOverlayFeature = (
  attrs: Record<string, any>,
  geometryJson?: any,
): boolean => {
  const regionFields = [
    pick(attrs, 'viloyat', 'Viloyat'),
    pick(attrs, 'область', 'oblast', 'region', 'REGION'),
    pick(attrs, 'admin1', 'ADM1_NAME', 'province'),
  ]
    .map(normalizeRegionText)
    .filter(Boolean);

  const blob = regionFields.join(' | ');

  if (blob) {
    const isCity =
      /toshkent\s*shah/.test(blob) ||
      /gorod\s*tashkent/.test(blob) ||
      /город\s*ташкент/.test(blob) ||
      /tashkent\s*city/.test(blob) ||
      /тошкент\s*шаҳ?ар/.test(blob);

    const isViloyat =
      /toshkent\s*viloyat/.test(blob) ||
      /ташкентск\w*\s*област/.test(blob) ||
      /тошкент\s*вилоят/.test(blob) ||
      /tashkent\s*(region|province|oblast)/.test(blob);

    // в данных часто просто "Toshkent" / "Тошкент"
    const isBareToshkent = regionFields.some((f) =>
      f === 'toshkent' ||
      f === 'ташкент' ||
      f === 'tashkent' ||
      f === 'тошкент' ||
      f.startsWith('toshkent ') ||
      f.startsWith('ташкент') ||
      f.startsWith('тошкент')
    );

    // исключаем ложные совпадения вроде других областей, если явно другой регион
    const isOtherRegion =
      /(andijon|namangan|fargona|samarqand|buxoro|navoiy|xorazm|jizzax|sirdaryo|qashqadaryo|surxondaryo|qoraqalpog|каракалпак|ферган|самарканд|бухар|навои|хорезм|джизак|сырдар|кашкадар|сурхандар|андижан|наманган)/.test(blob)
      && !/toshkent|ташкент|тошкент|tashkent/.test(blob);

    if (isOtherRegion) return false;
    if (isCity || isViloyat || isBareToshkent) return true;
    // есть поле региона, но это не Ташкент
    return false;
  }

  // нет атрибута региона — fallback по геометрии
  const ext = extentFromGeometryJson(geometryJson);
  if (!ext) return false;
  const cx = (ext.xmin + ext.xmax) / 2;
  const cy = (ext.ymin + ext.ymax) / 2;
  const e = TASHKENT_OVERLAY_EXTENT;
  return cx >= e.xmin && cx <= e.xmax && cy >= e.ymin && cy <= e.ymax;
};

/** По атрибутам оверлея выбрать soato города или вилоята */
export const resolveTashkentSoatoFromOverlay = (
  row?: { viloyat?: string | null; oblast?: string | null; rayon?: string | null; attrs?: Record<string, unknown> } | null,
): string => {
  if (!row) return TASHKENT_VILOYAT_SOATO;

  // иногда в область/oblast лежит сам SOATO
  const soatoHint = [
    row.oblast,
    row.attrs?.oblast,
    row.attrs?.['область'],
    row.attrs?.region_soato,
    row.attrs?.REGION_SOATO,
  ]
    .map((v) => (v == null ? '' : String(v).trim()))
    .find((v) => v === TASHKENT_CITY_SOATO || v === TASHKENT_VILOYAT_SOATO);
  if (soatoHint) return soatoHint;

  const blob = [
    row.viloyat,
    row.oblast,
    row.rayon,
    row.attrs?.viloyat,
    row.attrs?.['область'],
    row.attrs?.oblast,
    row.attrs?.район,
    row.attrs?.tuman,
  ]
    .map(normalizeRegionText)
    .filter(Boolean)
    .join(' | ');

  if (
    /toshkent\s*shah/.test(blob) ||
    /gorod\s*tashkent/.test(blob) ||
    /город\s*ташкент/.test(blob) ||
    /tashkent\s*city/.test(blob) ||
    /тошкент\s*шаҳ?ар/.test(blob) ||
    /тошкент\s*шахар/.test(blob)
  ) {
    return TASHKENT_CITY_SOATO;
  }

  // Bekobod и др. туманы вилоята, либо явное "viloyat"
  if (
    /toshkent\s*viloyat/.test(blob) ||
    /ташкентск\w*\s*област/.test(blob) ||
    /тошкент\s*вилоят/.test(blob) ||
    /bekobod|бекабад|бекobod|yangiyol|янгийул|angren|ангрен|chirchiq|чирчик|nurafshon|нурафшон/.test(blob)
  ) {
    return TASHKENT_VILOYAT_SOATO;
  }

  // по умолчанию — вилоят (если попали в tashkent-фильтр оверлея)
  return TASHKENT_VILOYAT_SOATO;
};

/** Строка таблицы относится к выбранному сверху региону (город/вилоят) */
export const overlayRowMatchesSelectedRegion = (
  row: { viloyat?: string | null; oblast?: string | null; rayon?: string | null; attrs?: Record<string, unknown> },
  selectedRegion: string | null | undefined,
): boolean => {
  if (!selectedRegion || selectedRegion === 'all' || selectedRegion === '' || selectedRegion === '0') {
    return true;
  }
  if (selectedRegion !== TASHKENT_CITY_SOATO && selectedRegion !== TASHKENT_VILOYAT_SOATO) {
    // другой регион сверху — для оверлея Ташкента строк нет
    return false;
  }
  return resolveTashkentSoatoFromOverlay(row) === selectedRegion;
};
