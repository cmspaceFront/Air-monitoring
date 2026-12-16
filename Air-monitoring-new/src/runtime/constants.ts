import { LegendItem } from './types';

export const LEGEND_VALUES: LegendItem[] = [
  { value: 0.00000, color: '#000080' },
  { value: 0.00025, color: '#0000FF' },
  { value: 0.00050, color: '#0080FF' },
  { value: 0.00075, color: '#00FFFF' },
  { value: 0.00100, color: '#80FF00' },
  { value: 0.00125, color: '#FFFF00' },
  { value: 0.00150, color: '#FF8000' },
  { value: 0.00175, color: '#FF4000' },
  { value: 0.00200, color: '#FF0000' },
];

export const PARAMETERS = [
  { value: 'CH4', label: 'CH4', formula: 'CH₄', icon: '⚛' },
  { value: 'CO', label: 'CO', formula: 'CO', icon: '⚛' },
  { value: 'NO2', label: 'NO2', formula: 'NO₂', icon: '⚛' },
  { value: 'SO2', label: 'SO2', formula: 'SO₂', icon: '⚛' },
  { value: 'HCHO', label: 'HCHO', formula: 'HCHO', icon: '⚛' },
  { value: 'O3', label: 'O3', formula: 'O₃', icon: '⚛' },
  { value: 'AERAI', label: 'AERAI', formula: 'AERAI', icon: '⚛' },
];

export const GAS_COLORS: Record<string, string> = {
  'CO': '#1bead9',
  'CH4': '#FFA550',
  'NO2': '#FFC0CB',
  'SO2': '#efbbff',
  'HCHO': '#4169E1',
  'O3': '#9B59B6',
  'AERAI': '#E67E22',
};

export const REGIONS: string[] = [];

export const PERIODS = [
  'Ежемесячный',
  'Ежедневный',
  'Ежегодный',
];

export const DEFAULT_MAP_CENTER: [number, number] = [69.2401, 41.2995]; // Tashkent
export const DEFAULT_MAP_ZOOM = 6;

/** Справочные оверлеи с Portal (не влияют на газ / метан / Maxar / ветер) */
export type OverlayLayerKey =
  | 'gisht'
  | 'teplitsa'
  | 'yongin'
  | 'texnogen'
  | 'sanoat'
  | 'geology'
  | 'ies'
  | 'eko';

export interface OverlayLayerDef {
  key: OverlayLayerKey;
  portalItemId: string;
  serviceUrl: string;
  /** ключ локали overlays.<key> */
  labelKey: string;
  /** fallback title на карте / popup */
  titleFallback: string;
  /** акцентный цвет UI (#hex) */
  accent: string;
  /** fill / outline / marker для GraphicsLayer (RGBA 0–255 + alpha 0–1) */
  fill: number[];
  line: number[];
  marker: number[];
  /** лимит объектов (плотные слои вроде теплиц) */
  maxRecords?: number;
  /**
   * full — загрузить целиком в GraphicsLayer (по умолчанию).
   * viewport — только экран (GraphicsLayer).
   * featureLayer — все объекты как в Map Viewer (сервер сам отдаёт тайлы).
   * mapImage — сервер рисует картинку (MapServer/<id>), как Map Viewer портала: ~1 с на любое число объектов.
   */
  loadMode?: 'full' | 'viewport' | 'featureLayer' | 'mapImage';
  /** false — скрыть из Qatlamlar (сервис недоступен / URL мёртв) */
  enabled?: boolean;
  /** false — без popup атрибутов при выборе (теплицы: вместо него карточка выбросов справа) */
  popup?: boolean;
}

export const OVERLAY_LAYERS: OverlayLayerDef[] = [
  {
    key: 'gisht',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_gisht_zavod/FeatureServer/0',
    labelKey: 'overlays.gisht',
    titleFallback: "G'isht zavodlar",
    // кирпич / тёплый taupe
    accent: '#8B6F5C',
    fill: [139, 111, 92, 0.42],
    line: [232, 228, 220, 0.9],
    marker: [139, 111, 92, 0.95],
    enabled: false,
  },
  {
    key: 'teplitsa',
    portalItemId: '',
    // Ecology/air_database: слой 4 = greenhouse
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Ecology/air_database/MapServer/4',
    labelKey: 'overlays.teplitsa',
    titleFallback: 'Issiqxonalar',
    // шалфей / olive
    accent: '#5F7A66',
    fill: [95, 122, 102, 0.4],
    line: [220, 228, 222, 0.88],
    marker: [95, 122, 102, 0.95],
    maxRecords: 25000,
    loadMode: 'mapImage',
    popup: false,
  },
  {
    // Hosted/dala_yongin на sgm отсутствует (404). Пока скрыт — подставить живой URL и enabled:true.
    key: 'yongin',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_dala_yongin/FeatureServer/0',
    labelKey: 'overlays.yongin',
    titleFallback: "Dala yong'in",
    // ржавый / burnt sienna
    accent: '#A65D3F',
    fill: [166, 93, 63, 0.42],
    line: [236, 228, 220, 0.9],
    marker: [166, 93, 63, 0.95],
    enabled: false,
  },
  {
    key: 'texnogen',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_texnogen/FeatureServer/5',
    labelKey: 'overlays.texnogen',
    titleFallback: "Texnogen xavfi yuqori bo'lgan hududlar",
    // slate indigo
    accent: '#5C6B8A',
    fill: [92, 107, 138, 0.42],
    line: [226, 230, 236, 0.9],
    marker: [92, 107, 138, 0.95],
    enabled: false,
  },
  {
    key: 'sanoat',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_sanoat_chiqindilari/FeatureServer/28',
    labelKey: 'overlays.sanoat',
    titleFallback: 'Sanoat chiqindilari hududi',
    // бронза / khaki
    accent: '#7A6E55',
    fill: [122, 110, 85, 0.42],
    line: [232, 228, 218, 0.9],
    marker: [122, 110, 85, 0.95],
    enabled: false,
  },
  {
    key: 'eko',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Ecology/ecology_database/FeatureServer/1',
    labelKey: 'overlays.eko',
    titleFallback: 'Chiqindi saqlash joylari',
    // холодный teal-gray
    accent: '#4F6F68',
    fill: [79, 111, 104, 0.42],
    line: [222, 232, 228, 0.9],
    marker: [79, 111, 104, 0.95],
    enabled: false,
  },
  {
    key: 'ies',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_TES/FeatureServer/30',
    labelKey: 'overlays.ies',
    titleFallback: 'IES',
    // стальной navy
    accent: '#3D5A80',
    fill: [61, 90, 128, 0.42],
    line: [220, 228, 236, 0.9],
    marker: [61, 90, 128, 0.95],
    enabled: false,
  },
  {
    key: 'geology',
    portalItemId: '',
    serviceUrl: 'https://sgm.uzspace.uz/server/rest/services/Hosted/air_monitoring_karyer/FeatureServer/9',
    labelKey: 'overlays.geology',
    titleFallback: 'Geologik qazilmalar',
    // сине-серый камень
    accent: '#6E7C87',
    fill: [110, 124, 135, 0.4],
    line: [226, 230, 234, 0.88],
    marker: [110, 124, 135, 0.95],
    enabled: false,
  },
];

export const OVERLAY_LAYER_BY_KEY: Record<OverlayLayerKey, OverlayLayerDef> =
  OVERLAY_LAYERS.reduce((acc, def) => {
    acc[def.key] = def;
    return acc;
  }, {} as Record<OverlayLayerKey, OverlayLayerDef>);

/** Слои, доступные в Qatlamlar (без disabled / мёртвых URL) */
/**
 * Таблица «Qatlam jadvali» для справочных слоёв — отключена по запросу.
 * false: нет таблицы, кнопки и загрузки атрибутов (~25k записей теплиц) для неё.
 */
export const OVERLAY_TABLE_ENABLED = false;

export const ACTIVE_OVERLAY_LAYERS: OverlayLayerDef[] =
  OVERLAY_LAYERS.filter((d) => d.enabled !== false);

export const DEFAULT_OVERLAY_VISIBILITY: Record<OverlayLayerKey, boolean> =
  OVERLAY_LAYERS.reduce((acc, def) => {
    acc[def.key] = false;
    return acc;
  }, {} as Record<OverlayLayerKey, boolean>);

export const OVERLAY_ACCENTS: Record<OverlayLayerKey, string> =
  OVERLAY_LAYERS.reduce((acc, def) => {
    acc[def.key] = def.accent;
    return acc;
  }, {} as Record<OverlayLayerKey, string>);


export const MOCK_CHART_DATA = [
  { month: 'Январь', value: 0.05 },
  { month: 'Февраль', value: 0.08 },
  { month: 'Март', value: 0.12 },
  { month: 'Апрель', value: 0.15 },
  { month: 'Май', value: 0.18 },
  { month: 'Июнь', value: 0.20 },
  { month: 'Июль', value: 0.10 },
  { month: 'Август', value: 0.09 },
  { month: 'Сентябрь', value: 0.07 },
  { month: 'Октябрь', value: 0.06 },
  { month: 'Ноябрь', value: 0.05 },
  { month: 'Декабрь', value: 0.04 },
];

// Мок данные с датами для тестирования (как в примере API)
export const MOCK_CHART_DATA_WITH_DATES = [
  { period: '3-11-2025', value: 1.91, date: '03-11-2025' },
  { period: '10-11-2025', value: 1.98, date: '10-11-2025' },
  { period: '18-11-2025', value: 2.05, date: '18-11-2025' },
  { period: '25-11-2025', value: 2.12, date: '25-11-2025' },
  { period: '2-12-2025', value: 1.87, date: '02-12-2025' },
  { period: '9-12-2025', value: 2.26, date: '09-12-2025' },
  { period: '16-12-2025', value: 2.33, date: '16-12-2025' },
  { period: '23-12-2025', value: 2.40, date: '23-12-2025' },
  { period: '30-12-2025', value: 1.95, date: '30-12-2025' },
];


// ============================================================================
// GAS THRESHOLD CONSTANTS
// ============================================================================
// Пороговые значения для каждого параметра
// Значения выше порога считаются повышенными/критическими

export const GAS_THRESHOLDS: Record<string, {
  value: number;
  unit: string;
  label: string;
  description: string;
}> = {
  'CH4': {
    value: 1920,
    unit: 'ppm',
    label: 'Повышенное значение',
    description: 'Метан — концентрация выше нормы'
  },
  'NO2': {
    value: 0.0001,
    unit: 'mol/m²',
    label: 'Повышенное значение',
    description: 'Диоксид азота — концентрация выше нормы'
  },
  'CO': {
    value: 0.03,
    unit: 'mol/m²',
    label: 'Повышенное значение',
    description: 'Угарный газ — концентрация выше нормы'
  },
  'SO2': {
    value: 0.0001,
    unit: 'mol/m²',
    label: 'Повышенное значение',
    description: 'Диоксид серы — концентрация выше нормы'
  },
  'O3': {
    value: 0.014,
    unit: 'mol/m²',
    label: 'Повышенное значение',
    description: 'Озон (полный столб) — концентрация выше нормы'
  },
  'HCHO': {
    value: 0.00005,
    unit: 'mol/m²',
    label: 'Повышенное значение',
    description: 'Формальдегид — концентрация выше нормы'
  },
  'AER_AI': {
    value: 1.0,
    unit: '',
    label: 'Повышенное значение',
    description: 'Индекс поглощающих аэрозолей — значение выше нормы'
  }
};

// ============================================================================
// HELPER FUNCTION
// ============================================================================

/**
 * Получить пороговое значение для параметра
 * @param parameter - Код параметра (NO2, SO2, CO, etc.)
 * @returns Пороговое значение или null если не определено
 */
export const getThresholdValue = (parameter: string): number | null => {
  const threshold = GAS_THRESHOLDS[parameter];
  return threshold ? threshold.value : null;
};

/**
 * Проверить, превышает ли значение порог
 * @param parameter - Код параметра
 * @param value - Значение для проверки
 * @returns true если значение превышает порог
 */
export const isAboveThreshold = (parameter: string, value: number): boolean => {
  const threshold = getThresholdValue(parameter);
  return threshold !== null && value > threshold;
};

/**
 * Получить полную информацию о пороге
 * @param parameter - Код параметра
 * @returns Объект с информацией о пороге или null
 */
export const getThresholdInfo = (parameter: string) => {
  return GAS_THRESHOLDS[parameter] || null;
};

// ============================================================================
// GAS COLORS (Existing constants from your project)
// ============================================================================

// export const GAS_COLORS: Record<string, string> = {
//   'NO2': '#E63946',
//   'SO2': '#F77F00',
//   'CO': '#06AED5',
//   'O3': '#8338EC',
//   'CH4': '#2A9D8F',
//   'HCHO': '#E76F51',
//   'AER_AI': '#264653'
// };

// ============================================================================
// THRESHOLD LINE COLOR
// ============================================================================

export const THRESHOLD_LINE_COLOR = '#DC2626'; // Красный цвет для пороговой линии
export const THRESHOLD_LINE_STROKE_WIDTH = 2;
export const THRESHOLD_LINE_STROKE_DASHARRAY = '5 5'; // Пунктирная линия