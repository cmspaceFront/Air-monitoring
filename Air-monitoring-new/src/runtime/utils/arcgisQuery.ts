import { fetchImageServer } from './imageServerSessionAuth';
/**
 * ArcGIS REST query reliability helpers. No retries on a normal successful response.
 * The ArcGIS Server sometimes returns {error: ...} with HTTP 200.
 */
export interface ArcgisJsonOptions {
  retries?: number;
  timeoutMs?: number;
  retryEmptyFeatures?: boolean;
  signal?: AbortSignal;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function fetchArcgisJson(
  url: string,
  options: ArcgisJsonOptions = {},
): Promise<any> {
  const retries = options.retries ?? 1;
  const timeoutMs = options.timeoutMs ?? 10000;

  for (let attempt = 0; ; attempt++) {
    if (options.signal?.aborted) throw new Error('ArcGIS request aborted');
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImageServer(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`ArcGIS HTTP ${response.status}`);
      const data = await response.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('ArcGIS JSON response has invalid shape');
      }
      if (data.error) {
        const error = new Error(`ArcGIS ${data.error.code ?? 'error'}: ${data.error.message ?? 'Request failed'}`) as Error & { arcgisCode?: number };
        error.arcgisCode = Number(data.error.code);
        throw error;
      }
      if (options.retryEmptyFeatures && Array.isArray(data.features) &&
          data.features.length === 0 && attempt < retries) {
        // Some backends return a transient empty catalog even for populated mosaics.
        await sleep(120 * (attempt + 1));
        continue;
      }
      return data;
    } catch (error) {
      // An expired/absent token needs a valid EXB login, not retrying with the same token.
      const arcgisCode = (error as Error & { arcgisCode?: number })?.arcgisCode;
      if (options.signal?.aborted || arcgisCode === 498 || arcgisCode === 499 || attempt >= retries) throw error;
      await sleep(120 * (attempt + 1));
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Page through ArcGIS catalog queries (maxRecordCount normally 1000).
 * Small concurrent batches keep the wind/temperature calendar responsive without
 * flooding a service. Shared in-flight / success caches belong to the callers.
 */
export async function queryRasterNamesPaged(
  imageServerUrl: string,
  where = 'Category = 1',
  pageSize = 1000,
  concurrency = 3,
): Promise<string[]> {
  const names = new Set<string>();
  const fetchPage = async (offset: number) => {
    const params = new URLSearchParams({
      where, outFields: 'Name', returnGeometry: 'false',
      resultRecordCount: String(pageSize), resultOffset: String(offset),
      orderByFields: 'Name DESC', f: 'json',
    });
    const json = await fetchArcgisJson(`${imageServerUrl}/query?${params.toString()}`, {
      retries: 2, retryEmptyFeatures: offset === 0,
    });
    if (!Array.isArray(json.features)) {
      throw new Error('ArcGIS query returned no features array');
    }
    return json.features as Array<{ attributes?: { Name?: string } }>;
  };
  const addPage = (page: Array<{ attributes?: { Name?: string } }>) => {
    for (const feature of page) {
      const name = feature.attributes?.Name;
      if (typeof name === 'string' && name) names.add(name);
    }
  };

  // Common case (gas mosaics have <1000 items): exactly ONE HTTP request.
  const firstPage = await fetchPage(0);
  addPage(firstPage);
  if (firstPage.length < pageSize) return Array.from(names);

  // Large wind/temperature catalogs: fetch subsequent pages in limited parallel batches.
  for (let base = pageSize; base < 120 * pageSize; base += pageSize * concurrency) {
    const pages = await Promise.all(Array.from({ length: concurrency }, (_, i) =>
      fetchPage(base + i * pageSize)
    ));
    // Unexpected early-short pages may be transient (different ArcGIS backend).
    // Retry only a suspicious page with a later full page, never a true final page.
    for (let i = 0; i < pages.length - 1; i++) {
      if (pages[i].length < pageSize && pages.slice(i + 1).some(page => page.length === pageSize)) {
        pages[i] = await fetchPage(base + i * pageSize);
      }
    }
    pages.forEach(addPage);
    const firstShort = pages.findIndex(page => page.length < pageSize);
    if (firstShort >= 0 && pages.slice(firstShort + 1).every(page => page.length < pageSize)) break;
  }
  return Array.from(names);
}
