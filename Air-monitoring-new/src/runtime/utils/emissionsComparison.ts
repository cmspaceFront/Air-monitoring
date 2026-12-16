/**
 * GET /api/emissions/comparison?language=… — сравнение выбросов NO₂ / SO₂:
 * спутниковая оценка vs расчётная (теплицы, ТЭЦ). Без авторизации.
 */

export type EmissionValue = { value?: number | null; min?: number | null; max?: number | null };

export interface EmissionGasEstimate {
  satellite?: EmissionValue;
  calculated?: EmissionValue;
}

export interface EmissionSource {
  label: string;
  gases: Record<string, EmissionGasEstimate>;
}

export interface EmissionsComparison {
  language: string;
  unit: string;
  unit_label: string;
  sources: Record<string, EmissionSource>;
  labels: { satellite?: string; calculated?: string };
  comment?: string;
  method_version?: string;
  data_status?: string;
}

/** Локаль виджета → язык API (API принимает uz, ru, cyrl, en) */
const API_LANGUAGE: Record<string, string> = {
  ru: 'ru',
  en: 'en',
  'uz-Latn': 'uz',
  'uz-Cyrl': 'cyrl',
};

export const toEmissionsApiLanguage = (locale: string): string => API_LANGUAGE[locale] ?? 'ru';

/** Данные справочные и меняются редко — кэш по языку на время жизни страницы */
const cache = new Map<string, EmissionsComparison>();
const inflight = new Map<string, Promise<EmissionsComparison>>();

export const peekEmissionsComparison = (apiBaseUrl: string, locale: string): EmissionsComparison | null =>
  cache.get(`${apiBaseUrl}|${toEmissionsApiLanguage(locale)}`) ?? null;

export const fetchEmissionsComparison = (
  apiBaseUrl: string,
  locale: string,
): Promise<EmissionsComparison> => {
  const language = toEmissionsApiLanguage(locale);
  const key = `${apiBaseUrl}|${language}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;

  const base = apiBaseUrl.trim().replace(/\/+$/, '');
  const request = fetch(
    `${base}/api/emissions/comparison?language=${encodeURIComponent(language)}`,
    { headers: { accept: 'application/json' } },
  )
    .then(async (resp) => {
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as EmissionsComparison;
      if (!data?.sources) throw new Error('emissions comparison: empty response');
      cache.set(key, data);
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, request);
  return request;
};
