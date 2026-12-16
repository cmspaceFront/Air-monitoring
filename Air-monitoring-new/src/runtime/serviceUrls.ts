/**
 * Адреса сервисов, которые раньше были продублированы по нескольким файлам.
 * Справочные слои (Qatlamlar) — в constants.ts → OVERLAY_LAYERS,
 * границы регионов — utils/adminBoundaries.ts.
 */
const SGM_IMAGE = 'https://sgm.uzspace.uz/image/rest/services';

/** API виджета по умолчанию (переопределяется apiBaseUrl в настройках виджета) */
export const DEFAULT_API_BASE_URL = 'https://api-airmonitoring.sgm.uzspace.uz';

export const WIND_IMAGE_SERVER_URL = `${SGM_IMAGE}/Winds_2025_all/ImageServer`;
export const TEMPERATURE_IMAGE_SERVER_URL = `${SGM_IMAGE}/Temperature_2025_all/ImageServer`;
export const EMIT_CH4_IMAGE_SERVER_URL = `${SGM_IMAGE}/emit_ch4/ImageServer`;
export const MAXAR_IMAGE_SERVER_URL = `${SGM_IMAGE}/AdminRaster/republic_maxar_2025_year_1_monitoring/ImageServer`;
export const METHANE_POLYGON_FEATURE_SERVER_URL =
  'https://sgm.uzspace.uz/server/rest/services/AIRemit_2025_2026_polygon/FeatureServer';
