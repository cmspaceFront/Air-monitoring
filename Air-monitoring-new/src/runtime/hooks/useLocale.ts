import { useState, useEffect, useCallback } from "react";
import localesData from "../locales.json";

export type Locale = "uz-Cyrl" | "uz-Latn" | "ru" | "en";

/** Собственный ключ: общий `customLocal` на портале перезаписывается другими виджетами (часто uz). */
export const LOCALE_STORAGE_KEY = "atmosphere-monitoring-widget.locale";
const DEFAULT_LOCALE: Locale = "ru";
/** Подстраховка, если язык поменяли без события (другой виджет в этой же вкладке) */
const POLL_MS = 300;

export function getCurrentLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;

  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored && (stored === "uz-Cyrl" || stored === "uz-Latn" || stored === "ru" || stored === "en")) {
      return stored as Locale;
    }
  } catch (e) {
  }

  return DEFAULT_LOCALE;
}

// ── Общий наблюдатель за языком: один таймер и одни слушатели на все компоненты
//    (раньше — таймер + 4 слушателя в каждом из ~20 компонентов) ──
const listeners = new Set<(locale: Locale) => void>();
let sharedLocale: Locale = getCurrentLocale();
let stopWatching: (() => void) | null = null;

const syncLocale = () => {
  const next = getCurrentLocale();
  if (next === sharedLocale) return;
  sharedLocale = next;
  listeners.forEach((notify) => notify(next));
};

const startWatching = (): (() => void) => {
  const intervalId = window.setInterval(syncLocale, POLL_MS);
  const onStorage = (e: Event) => {
    // LanguageSelector шлёт простой Event('storage') без key — тоже синхронизируем
    const key = (e as StorageEvent).key;
    if (key == null || key === LOCALE_STORAGE_KEY) syncLocale();
  };
  const onVisibility = () => {
    if (!document.hidden) syncLocale();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", syncLocale);
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    window.clearInterval(intervalId);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", syncLocale);
    document.removeEventListener("visibilitychange", onVisibility);
  };
};

export function useLocale() {
  const [locale, setLocale] = useState<Locale>(getCurrentLocale);

  useEffect(() => {
    listeners.add(setLocale);
    if (!stopWatching) stopWatching = startWatching();
    // язык мог смениться между рендером и подпиской
    syncLocale();
    setLocale(sharedLocale);

    return () => {
      listeners.delete(setLocale);
      if (listeners.size === 0 && stopWatching) {
        stopWatching();
        stopWatching = null;
      }
    };
  }, []);

  const t = useCallback((key: string, params?: Record<string, any>): string => {
    try {
      const keys = key.split(".");
      let value: any = localesData;

      for (const k of keys) {
        value = value[k];
        if (value === undefined) {
          return key;
        }
      }

      if (typeof value === "object" && value !== null) {
        return value[locale] || value[DEFAULT_LOCALE] || key;
      }

      return String(value);
    } catch (e) {
      return key;
    }
  }, [locale]);

  return {
    locale,
    t
  };
}
