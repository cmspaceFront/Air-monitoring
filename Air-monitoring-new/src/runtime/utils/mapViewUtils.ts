export type MapPadding = { top: number; right: number; bottom: number; left: number };

/** Границы Узбекистана (WGS84) — N/S как красные линии на скрине */
export const UZBEKISTAN_EXTENT = {
  xmin: 55.98,
  ymin: 37.18,
  xmax: 73.15,
  ymax: 45.59,
} as const;

export const COUNTRY_EXTENTS: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number }> = {
  uz: { ...UZBEKISTAN_EXTENT },
  ae: { xmin: 51.5, ymin: 22.5, xmax: 56.5, ymax: 26.5 },
  om: { xmin: 52.0, ymin: 16.0, xmax: 60.0, ymax: 26.5 },
};

/**
 * Калиброванный кадр страны (center + zoom).
 * uz: по консоли пользователя — стоп ~zoom 6.85 (value ≈ 4.9).
 */
export const COUNTRY_LANDING_VIEW: Record<string, {
  center: [number, number];
  zoom: number;
  startZoom: number;
}> = {
  // 6.5 — чуть дальше 6.85: сверху/снизу запас, границы не касаются UI
  uz: { center: [64.55, 41.35], zoom: 6.5, startZoom: 3.35 },
  ae: { center: [54.0, 24.0], zoom: 7.4, startZoom: 4.0 },
  om: { center: [56.0, 21.0], zoom: 6.5, startZoom: 3.5 },
};

const UI_GAP = 24;
const TOP_CLEAR_GAP = 68;
const BOTTOM_CLEAR_GAP = 72;

/** Отмена устаревших параллельных goTo */
let countryViewGeneration = 0;
let countryViewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Отменить отложенный/текущий zoom на страну (debounce + generation) */
export const cancelPendingCountryView = (): void => {
  countryViewGeneration += 1;
  if (countryViewDebounceTimer) {
    clearTimeout(countryViewDebounceTimer);
    countryViewDebounceTimer = null;
  }
};

export const expandExtentBox = (
  box: { xmin: number; ymin: number; xmax: number; ymax: number },
  ratio = 0.06,
) => {
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  return {
    xmin: box.xmin - w * ratio,
    ymin: box.ymin - h * ratio,
    xmax: box.xmax + w * ratio,
    ymax: box.ymax + h * ratio,
  };
};

const mergePadding = (a: MapPadding, b: MapPadding): MapPadding => ({
  top: Math.max(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
  left: Math.max(a.left, b.left),
});

const defaultContainerRect = (): DOMRect =>
  ({ height: 900, width: 1400, top: 0, left: 0, right: 1400, bottom: 900 } as DOMRect);

const readCssPx = (name: string, fallback: number): number => {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  } catch {
    return fallback;
  }
};

/** Минимальные отступы с учётом высоты экрана (desktop / iPad / portrait) */
const getResponsiveMinPadding = (cr: DOMRect): MapPadding => {
  const h = cr.height;
  const w = cr.width;
  const isPortrait = h > w;
  const isCompact = h <= 820;
  const isTablet = w <= 1400 || h <= 900;

  if (isPortrait && isTablet) {
    return { top: 124, right: 40, bottom: 158, left: 96 };
  }
  if (isCompact) {
    return { top: 128, right: 44, bottom: 162, left: 108 };
  }
  if (isTablet) {
    return { top: 118, right: 48, bottom: 144, left: 116 };
  }
  return { top: 110, right: 52, bottom: 134, left: 128 };
};

/** Процентные «полы» для вертикали */
const getVerticalPaddingFloors = (cr: DOMRect): { top: number; bottom: number } => ({
  top: Math.round(cr.height * 0.142 + 32),
  bottom: Math.round(cr.height * 0.162 + 36),
});

/** Небольшой запас сверху/снизу у границ страны (красные линии) */
export const getCountryOverviewMargin = (cr: DOMRect): number => {
  const h = cr.height;
  if (h <= 700) return 0.06;
  if (h <= 860) return 0.05;
  if (h <= 1080) return 0.04;
  return 0.035;
};

/**
 * Кадр, где север/юг страны заполняют usable-высоту карты
 * (ширина подгоняется под aspect в метрах у центра — без letterbox по вертикали).
 */
export const buildCountryVerticalFitBox = (
  box: { xmin: number; ymin: number; xmax: number; ymax: number },
  cr: DOMRect,
  padding: MapPadding,
  vMargin = 0.04,
) => {
  const usableW = Math.max(240, cr.width - padding.left - padding.right);
  const usableH = Math.max(200, cr.height - padding.top - padding.bottom);
  const aspect = usableW / usableH;

  const countryH = box.ymax - box.ymin;
  const centerX = (box.xmin + box.xmax) / 2;
  const centerY = (box.ymin + box.ymax) / 2;

  // На ~41°N 1° lon короче 1° lat — считаем в метрах, иначе кадр слишком широкий
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((centerY * Math.PI) / 180);
  const geoHDeg = countryH * (1 + 2 * vMargin);
  const geoH_m = geoHDeg * mPerDegLat;
  const geoW_m = geoH_m * aspect;
  const geoWDeg = geoW_m / mPerDegLon;

  return {
    xmin: centerX - geoWDeg / 2,
    xmax: centerX + geoWDeg / 2,
    ymin: centerY - geoHDeg / 2,
    ymax: centerY + geoHDeg / 2,
  };
};

const measureTopZone = (container: HTMLElement, cr: DOMRect): number => {
  let maxBottom = 0;
  container.querySelectorAll(
    '.fullscreen-header-right, .map-info-container, .ads-interpolation-note',
  ).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 && r.height < 2) return;
    maxBottom = Math.max(maxBottom, r.bottom - cr.top);
  });
  return maxBottom > 0 ? maxBottom + UI_GAP + TOP_CLEAR_GAP : 0;
};

const measureBottomZone = (container: HTMLElement, cr: DOMRect): number => {
  let maxUp = 0;
  container.querySelectorAll(
    '.wind-hour-wrapper, .wind-hour-control, .map-progress-wrapper',
  ).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 && r.height < 2) return;
    maxUp = Math.max(maxUp, cr.bottom - r.top);
  });

  const bottomRow = readCssPx('--bottom-controls-row', 16);
  const timelineEstimate = 78;
  maxUp = Math.max(maxUp, bottomRow + timelineEstimate);

  return maxUp + UI_GAP + BOTTOM_CLEAR_GAP;
};

/** Измеряет отступы карты по реальным overlay-элементам UI */
export const measureMapUiPadding = (container: HTMLElement | null): MapPadding => {
  let pad: MapPadding = { top: 32, right: 28, bottom: 32, left: 28 };
  const cr = container?.getBoundingClientRect() ?? defaultContainerRect();

  if (container && cr.width >= 1 && cr.height >= 1) {
    const bump = (side: keyof MapPadding, value: number) => {
      pad[side] = Math.max(pad[side], value);
    };

    const measure = (selector: string, side: keyof MapPadding) => {
      container.querySelectorAll(selector).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 && r.height < 2) return;
        if (side === 'left') bump('left', r.right - cr.left + UI_GAP);
        if (side === 'right') bump('right', cr.right - r.left + UI_GAP);
      });
    };

    const vertFloors = getVerticalPaddingFloors(cr);
    bump('top', Math.max(measureTopZone(container, cr), vertFloors.top));
    bump('bottom', Math.max(measureBottomZone(container, cr), vertFloors.bottom));

    measure('.fullscreen-gas-info', 'left');
    measure('.fullscreen-satellite-toggle, .fullscreen-layer-toggle', 'left');
    measure('.fullscreen-controls-left', 'left');
    measure('.map-legend-gradient, .map-legend-no-data, .map-legend', 'left');
    measure('.map-progress-wrapper', 'right');
    measure('.zoom-controls', 'right');
    measure('.wind-control-panel', 'right');
    measure('.map-info-container', 'right');

    container.querySelectorAll('.map-legend-gradient, .map-legend').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.height > 40) bump('bottom', cr.bottom - r.top + UI_GAP + 16);
    });
  }

  pad = mergePadding(pad, getResponsiveMinPadding(cr));
  pad.left += 10;

  return pad;
};

/** Padding для zoom региона — без легенды и блока выбранного газа (как «Выберите газ») */
export const measureRegionFitPadding = (container: HTMLElement | null): MapPadding => {
  let pad: MapPadding = { top: 32, right: 28, bottom: 32, left: 28 };
  const cr = container?.getBoundingClientRect() ?? defaultContainerRect();

  if (container && cr.width >= 1 && cr.height >= 1) {
    const bump = (side: keyof MapPadding, value: number) => {
      pad[side] = Math.max(pad[side], value);
    };

    const measure = (selector: string, side: keyof MapPadding) => {
      container.querySelectorAll(selector).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 && r.height < 2) return;
        if (side === 'left') bump('left', r.right - cr.left + UI_GAP);
        if (side === 'right') bump('right', cr.right - r.left + UI_GAP);
      });
    };

    const vertFloors = getVerticalPaddingFloors(cr);
    bump('top', Math.max(measureTopZone(container, cr), vertFloors.top));
    bump('bottom', Math.max(measureBottomZone(container, cr), vertFloors.bottom));

    measure('.fullscreen-satellite-toggle, .fullscreen-layer-toggle', 'left');
    measure('.fullscreen-controls-left', 'left');
    measure('.map-progress-wrapper', 'right');
    measure('.zoom-controls', 'right');
    measure('.wind-control-panel', 'right');
    measure('.map-info-container', 'right');
  }

  pad = mergePadding(pad, getResponsiveMinPadding(cr));
  pad.left += 10;
  return pad;
};

/** Ждёт стабильной отрисовки шапки и таймлайна */
export const waitForStableUiPadding = async (
  container: HTMLElement | null,
  opts?: { stableMs?: number; maxWaitMs?: number },
): Promise<MapPadding> => {
  const stableMs = opts?.stableMs ?? 280;
  const maxWaitMs = opts?.maxWaitMs ?? 4000;
  const start = Date.now();
  let last: MapPadding | null = null;
  let stableAt = 0;

  while (Date.now() - start < maxWaitMs) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const pad = measureMapUiPadding(container);
    const headerReady = !container || pad.top >= 95;
    const bottomReady = !container || pad.bottom >= 105;

    if (headerReady && bottomReady && last) {
      const stable =
        Math.abs(pad.top - last.top) < 4 &&
        Math.abs(pad.bottom - last.bottom) < 4;
      if (stable) {
        if (!stableAt) stableAt = Date.now();
        if (Date.now() - stableAt >= stableMs) return pad;
      } else {
        stableAt = 0;
      }
    }
    last = pad;
  }

  return measureMapUiPadding(container);
};

/** Стабильный padding для zoom региона — без легенды газа */
export const waitForStableRegionFitPadding = async (
  container: HTMLElement | null,
  opts?: { stableMs?: number; maxWaitMs?: number },
): Promise<MapPadding> => {
  const stableMs = opts?.stableMs ?? 80;
  const maxWaitMs = opts?.maxWaitMs ?? 2200;
  const start = Date.now();
  let last: MapPadding | null = null;
  let stableAt = 0;

  while (Date.now() - start < maxWaitMs) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const pad = measureRegionFitPadding(container);
    const headerReady = !container || pad.top >= 95;
    const bottomReady = !container || pad.bottom >= 105;

    if (headerReady && bottomReady && last) {
      const stable =
        Math.abs(pad.top - last.top) < 4 &&
        Math.abs(pad.bottom - last.bottom) < 4 &&
        Math.abs(pad.left - last.left) < 4;
      if (stable) {
        if (!stableAt) stableAt = Date.now();
        if (Date.now() - stableAt >= stableMs) return pad;
      } else {
        stableAt = 0;
      }
    }
    last = pad;
  }

  return measureRegionFitPadding(container);
};

/** Padding для zoom региона — ждёт легенду газа слева */
export const waitForRegionMapPadding = async (
  container: HTMLElement | null,
  opts?: { expectGasLegend?: boolean; stableMs?: number; maxWaitMs?: number },
): Promise<MapPadding> => {
  const expectLegend = opts?.expectGasLegend ?? false;
  const stableMs = opts?.stableMs ?? 80;
  const maxWaitMs = opts?.maxWaitMs ?? 2200;
  const start = Date.now();
  let last: MapPadding | null = null;
  let stableAt = 0;

  while (Date.now() - start < maxWaitMs) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    if (expectLegend && container) {
      const legend = container.querySelector('.map-legend-gradient, .map-legend, .map-legend-no-data');
      if (!legend) continue;
    }

    const pad = measureMapUiPadding(container);
    const headerReady = !container || pad.top >= 95;
    const bottomReady = !container || pad.bottom >= 105;
    const leftReady = !expectLegend || pad.left >= 140;

    if (headerReady && bottomReady && leftReady && last) {
      const stable =
        Math.abs(pad.top - last.top) < 4 &&
        Math.abs(pad.bottom - last.bottom) < 4 &&
        Math.abs(pad.left - last.left) < 4;
      if (stable) {
        if (!stableAt) stableAt = Date.now();
        if (Date.now() - stableAt >= stableMs) return pad;
      } else {
        stableAt = 0;
      }
    }
    last = pad;
  }

  return measureMapUiPadding(container);
};

export const getMapPaddingContainer = (view: __esri.MapView): HTMLElement | null =>
  (view.container?.closest('.map-section') as HTMLElement | null)
  ?? (view.container?.closest('.map-container-wrapper') as HTMLElement | null);

export const goToCountryOverview = async (
  view: __esri.MapView,
  countryCode: string,
  opts?: {
    padding?: MapPadding;
    duration?: number;
    margin?: number;
    container?: HTMLElement | null;
    animate?: boolean;
    generation?: number;
    easing?: string;
  },
) => {
  const gen = opts?.generation ?? countryViewGeneration;
  if (gen !== countryViewGeneration) return;

  const landing = COUNTRY_LANDING_VIEW[countryCode] || COUNTRY_LANDING_VIEW.uz;
  const wrapper = opts?.container
    ?? (view.container?.closest('.map-container-wrapper') as HTMLElement | null);
  const padding = opts?.padding ?? measureMapUiPadding(wrapper);
  const animate = opts?.animate !== false && (opts?.duration ?? 800) > 0;
  const duration = animate ? (opts?.duration ?? 800) : 0;
  const easing = opts?.easing
    ?? (duration >= 1200 ? 'cubic-in-out' : 'ease-out');

  view.padding = padding;

  await view.goTo(
    { center: landing.center, zoom: landing.zoom },
    {
      duration,
      easing,
      padding,
      animate,
      animationMode: animate ? 'always' : undefined,
    } as any,
  );
};

/** Вписать страну между шапкой и таймлайном */
export const ensureCountryEntryView = async (
  view: __esri.MapView,
  countryCode: string,
  container: HTMLElement | null,
  opts?: { animate?: boolean; duration?: number; easing?: string },
): Promise<void> => {
  const gen = ++countryViewGeneration;
  const padding = await waitForStableUiPadding(container);
  if (gen !== countryViewGeneration) return;

  view.padding = padding;

  await goToCountryOverview(view, countryCode, {
    padding,
    container,
    animate: opts?.animate ?? false,
    duration: opts?.duration ?? 0,
    easing: opts?.easing,
    generation: gen,
  });
};

/** Отменить отложенный/текущий zoom на регион */
let regionViewGeneration = 0;

export const cancelPendingRegionView = (): number => {
  regionViewGeneration += 1;
  return regionViewGeneration;
};

/** Вписать bbox региона в usable-область (без country-style vertical fill) */
const buildRegionFitBox = (
  box: { xmin: number; ymin: number; xmax: number; ymax: number },
  cr: DOMRect,
  padding: MapPadding,
  margin = 0.12,
) => {
  const usableW = Math.max(240, cr.width - padding.left - padding.right);
  const usableH = Math.max(200, cr.height - padding.top - padding.bottom);
  const viewAspect = usableW / usableH;

  const expanded = expandExtentBox(box, margin);
  const w = expanded.xmax - expanded.xmin;
  const h = expanded.ymax - expanded.ymin;
  const centerX = (expanded.xmin + expanded.xmax) / 2;
  const centerY = (expanded.ymin + expanded.ymax) / 2;

  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((centerY * Math.PI) / 180);
  const geoW_m = w * mPerDegLon;
  const geoH_m = h * mPerDegLat;
  const boxAspect = geoW_m / Math.max(geoH_m, 1);

  let fitW = w;
  let fitH = h;
  if (boxAspect > viewAspect) {
    fitH = (geoW_m / viewAspect) / mPerDegLat;
  } else {
    fitW = (geoH_m * viewAspect) / mPerDegLon;
  }

  return {
    xmin: centerX - fitW / 2,
    xmax: centerX + fitW / 2,
    ymin: centerY - fitH / 2,
    ymax: centerY + fitH / 2,
  };
};

/** Вписать регион в usable-область карты с учётом легенды/газа слева */
export const goToRegionOverview = async (
  view: __esri.MapView,
  box: { xmin: number; ymin: number; xmax: number; ymax: number },
  container: HTMLElement | null,
  opts?: {
    duration?: number;
    easing?: string;
    margin?: number;
    generation?: number;
  },
): Promise<void> => {
  const gen = opts?.generation ?? regionViewGeneration;
  if (gen !== regionViewGeneration) return;

  const padding = await waitForStableUiPadding(container, {
    stableMs: 90,
    maxWaitMs: 1400,
  });
  if (gen !== regionViewGeneration) return;

  const cr = container?.getBoundingClientRect() ?? defaultContainerRect();
  const margin = opts?.margin ?? 0.12;
  const fitBox = buildRegionFitBox(box, cr, padding, margin);

  view.padding = padding;

  const duration = opts?.duration ?? 900;
  const animate = duration > 0;

  await view.goTo(
    {
      ...fitBox,
      spatialReference: { wkid: 4326 },
    },
    {
      duration,
      easing: opts?.easing ?? 'cubic-in-out',
      animate,
      animationMode: animate ? 'always' : undefined,
      padding,
    } as any,
  );
};

/** Быстрый переход на страну — короткий wait padding (без долгого stall) */
export const flyToCountryOverviewFast = async (
  view: __esri.MapView,
  countryCode: string,
  container: HTMLElement | null,
  opts?: { duration?: number; easing?: string },
): Promise<void> => {
  const gen = ++countryViewGeneration;
  let padding = measureMapUiPadding(container);
  try {
    padding = await waitForStableUiPadding(container, {
      stableMs: 60,
      maxWaitMs: 280,
    });
  } catch {
    // keep measured
  }
  if (gen !== countryViewGeneration) return;
  view.padding = padding;
  await goToCountryOverview(view, countryCode, {
    padding,
    container,
    animate: true,
    duration: opts?.duration ?? 1000,
    easing: opts?.easing ?? 'cubic-in-out',
    generation: gen,
  });
};

/**
 * Первый вход: старт с высоты → плавный zoom-in → СТОП на полном контуре (extent из JSON).
 */
export const playCountryEntranceZoom = async (
  view: __esri.MapView,
  countryCode: string,
  container: HTMLElement | null,
  opts?: { landingExtent?: __esri.Extent | null },
): Promise<void> => {
  const landing = COUNTRY_LANDING_VIEW[countryCode] || COUNTRY_LANDING_VIEW.uz;
  const extentTarget = opts?.landingExtent
    ? (typeof (opts.landingExtent as any).expand === 'function'
      ? (opts.landingExtent as any).expand(1.12)
      : opts.landingExtent)
    : null;

  await new Promise((r) => setTimeout(r, 180));
  const padding = await waitForStableUiPadding(container, { stableMs: 160, maxWaitMs: 2000 });
  view.padding = padding;

  try {
    await view.goTo(
      { center: landing.center, zoom: landing.startZoom },
      { duration: 0, animate: false, padding } as any,
    );
  } catch {
    // ignore
  }

  const gen = ++countryViewGeneration;
  if (countryViewDebounceTimer) {
    clearTimeout(countryViewDebounceTimer);
    countryViewDebounceTimer = null;
  }

  const target = extentTarget || { center: landing.center, zoom: landing.zoom };

  await view.goTo(target as any, {
    duration: 1600,
    easing: 'cubic-in-out',
    padding,
    animate: true,
    animationMode: 'always',
  } as any);

  if (gen !== countryViewGeneration) return;

  const finalPad = measureMapUiPadding(container);
  view.padding = finalPad;
  try {
    await view.goTo(target as any, {
      duration: 0,
      animate: false,
      padding: finalPad,
    } as any);
  } catch {
    // ignore
  }
};

/** Debounced вызов — один финальный zoom без «прыжков» */
export const scheduleEnsureCountryView = (
  view: __esri.MapView,
  countryCode: string,
  container: HTMLElement | null,
  opts?: { animate?: boolean; duration?: number; delayMs?: number; easing?: string },
): void => {
  if (countryViewDebounceTimer) clearTimeout(countryViewDebounceTimer);
  countryViewDebounceTimer = setTimeout(() => {
    countryViewDebounceTimer = null;
    void ensureCountryEntryView(view, countryCode, container, {
      animate: opts?.animate ?? true,
      duration: opts?.duration ?? 500,
      easing: opts?.easing,
    }).catch(() => { });
  }, opts?.delayMs ?? 280);
};

/** @deprecated используй scheduleEnsureCountryView */
export const refitCountryOverview = async (
  view: __esri.MapView,
  countryCode: string,
  container: HTMLElement | null,
  duration = 500,
) => {
  await ensureCountryEntryView(view, countryCode, container, { animate: duration > 0, duration });
};
