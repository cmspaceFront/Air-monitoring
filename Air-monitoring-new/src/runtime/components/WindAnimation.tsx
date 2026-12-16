import { fetchImageServer } from '../utils/imageServerSessionAuth';
/** @jsx jsx */
/** @jsxFrag React.Fragment */
import { jsx, React } from 'jimu-core';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useWindAnimation } from '../hooks/useWindAnimation';
import { useSceneWind } from '../globe/wind';
import { useLocale } from '../hooks/useLocale';
import { getAvailableDatesAndHours, fetchWindDataFromImageServer, WindHeight } from '../utils/imageServerWindLoader';
import WindHeightSwitch from './WindHeightSwitch';
import NoDataPopup from './NoDataPopup';
import { DEFAULT_API_BASE_URL, WIND_IMAGE_SERVER_URL } from '../serviceUrls';
import './WindAnimation.css';

interface WindAnimationProps {
  mapReady?: boolean;
  forecastSuspended?: boolean;
  scene?: __esri.SceneView | null;
  viewRef: React.RefObject<__esri.MapView | null>;
  apiBaseUrl?: string;
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  currentDate: string;
  currentHour: number;
  onHourChange?: (hour: number) => void;
  onDateChange?: (date: string) => void;
  darkTheme?: boolean;
  onDarkThemeChange?: (darkTheme: boolean) => void;
  hideTogglesInFullscreen?: boolean;
  /** Высота ветра: 10 м или 100 м */
  windHeight?: WindHeight;
  onWindHeightChange?: (height: WindHeight) => void;
  /** Залочен zoom на конкретный EMIT источник — уменьшаем частицы при приближении */
  isEmitLocked?: boolean;
}

const WindAnimation = ({
  scene, mapReady, forecastSuspended = false,
  viewRef,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  enabled: externalEnabled,
  onEnabledChange,
  currentDate,
  currentHour: externalHour,
  onHourChange,
  onDateChange,
  darkTheme: externalDarkTheme,
  onDarkThemeChange,
  hideTogglesInFullscreen = false,
  windHeight = '10m',
  onWindHeightChange,
  isEmitLocked = false,
}: WindAnimationProps) => {
  // Получаем текущий час
  const getCurrentHour = () => new Date().getHours();
  
  const [internalEnabled, setInternalEnabled] = useState(false);
  const [internalHour, setInternalHour] = useState<number>(getCurrentHour());
  const [hourSliderValue, setHourSliderValue] = useState<number>(getCurrentHour()); // Индекс 0–23 (целые часы)
  const [selectedHourValue, setSelectedHourValue] = useState<number>(getCurrentHour());
  const [availableHours, setAvailableHours] = useState<number[]>([]);
  const [internalDarkTheme, setInternalDarkTheme] = useState(false);
  
  const darkTheme = externalDarkTheme !== undefined ? externalDarkTheme : internalDarkTheme;
  const [hasWindData, setHasWindData] = useState(true);
  const [isHourPlaying, setIsHourPlaying] = useState(false);
  const [showNoWindDataPopup, setShowNoWindDataPopup] = useState(false);
  const playTimeoutRef = useRef<number | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  
  // === ТОЧНЫЕ ПАРАМЕТРЫ ИЗ wind-sim.js ===
  const [windSpeed, setWindSpeed] = useState<number>(1.0); // Множитель скорости (1.0 = реальная скорость из растра)


  // Локализованное пояснение отсутствия ветровых данных
  const { locale } = useLocale();
  const windNoDataText = useMemo(() => {
    const messages: Record<string, string> = {
      en: "Satellite wind data for the selected area and time period is unavailable due to limitations related to data collection and/or processing, including issues with data availability and quality (cloud cover, orbital coverage, or processing failures).",
      'uz-Latn': "Sun’iy yo‘ldosh ma’lumotlari belgilangan hudud va vaqt oralig‘i uchun ma’lumotlarni yig‘ish va/yoki qayta ishlashdagi cheklovlar, jumladan ma’lumotlarning mavjudligi va sifati bilan bog‘liq muammolar (bulutlilik, orbital qamrov yoki qayta ishlashdagi nosozliklar) sababli mavjud emas.",
      'uz-Cyrl': "Сунъий йўлдош маълумотлари белгиланган ҳудуд ва вақт оралиғи учун маълумотларни йиғиш ва/ёки қайта ишлашдаги чекловлар, жумладан маълумотларнинг мавжудлиги ва сифати билан боғлиқ муаммолар (булутлилик, орбитал қамров ёки қайта ишлашдаги носозликлар) сабабли мавжуд эмас.",
      'ru': "Спутниковые данные для указанной территории и временного периода отсутствуют по причине ограничений, связанных со сбором и/или обработкой данных, включая проблемы с доступностью и качеством данных (облачность, орбитальное покрытие или сбои при обработке).",
    };
    return messages[locale] || messages['ru'];
  }, [locale]);

  const enabled = externalEnabled !== undefined ? externalEnabled : internalEnabled;
  const currentHour = externalHour !== undefined ? externalHour : internalHour;
  const windEnabled = !forecastSuspended && enabled && hasWindData;

  const { t } = useLocale();

  // Часы по 1 часу: 0, 1, 2, ..., 23 (24 позиции)
  const hoursWithHalves = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);

  // Для предзагрузки: если API вернул доступные часы — используем их, иначе все 24
  const hoursToUse = useMemo(
    () => (availableHours.length > 0 ? availableHours : Array.from({ length: 24 }, (_, i) => i)),
    [availableHours]
  );

  // Используем canvas для анимации с точными параметрами из wind-sim.js
  const windLoading = useSceneWind(scene || (mapReady ? viewRef.current : null),
    windEnabled,currentDate,currentHour,windHeight,windSpeed,darkTheme);



  const {
    loading,
    availableDates,
    fetchAvailableDates,
    fetchAvailableHours,
  } = useWindAnimation({
    viewRef,
    apiBaseUrl,
    enabled: false,
    date: currentDate,
    hour: currentHour,
    skipApiRequests: true,
    darkTheme,
  });

  // Отслеживаем предыдущую дату для определения, когда она действительно изменилась
  const prevDateRef = useRef<string>(currentDate);
  
  // Инициализация: загружаем доступные часы из ImageServer
  useEffect(() => {
    if (forecastSuspended) return;
    const loadAvailableHours = async () => {
      try {
        const imageServerUrl = WIND_IMAGE_SERVER_URL;
        const { hoursByDate } = await getAvailableDatesAndHours(imageServerUrl, windHeight);
        
        // Сбрасываем флаг пользовательского выбора ТОЛЬКО при изменении даты, а не часа
        const dateChanged = prevDateRef.current !== currentDate;
        if (dateChanged) {
          userSelectedValueRef.current = null;
          prevDateRef.current = currentDate;
        }
        
        // Если пользователь выбрал конкретное значение и дата не изменилась, не перезаписываем его
        if (!dateChanged && userSelectedValueRef.current !== null) {
          const userSelectedWholeHour = Math.floor(userSelectedValueRef.current);
          if (userSelectedWholeHour === currentHour) {
            // Пользователь выбрал значение, и оно соответствует текущему часу - не трогаем
            return;
          }
        }
        
        if (currentDate && hoursByDate[currentDate]) {
          const hours = hoursByDate[currentDate];
          setAvailableHours(hours);
        } else {
          setAvailableHours([]);
        }
        // Слайдер 0..23; позиция = текущий час
        const safeHour = Math.max(0, Math.min(23, currentHour));
        setHourSliderValue(safeHour);
        setSelectedHourValue(safeHour);
      } catch (error) {
        setAvailableHours([]);
        const safeHour = Math.max(0, Math.min(23, currentHour));
        setHourSliderValue(safeHour);
        setSelectedHourValue(safeHour);
      }
    };

    loadAvailableHours();
  }, [currentDate, currentHour, windHeight, forecastSuspended]);

  // Синхронизируем слайдер с currentHour при изменении извне
  // НЕ перезаписываем значение, если пользователь уже выбрал конкретное время (например, 16:30)
  useEffect(() => {
    // ВАЖНО: Если пользователь выбрал конкретное значение (например, 16:30), НИКОГДА не перезаписываем его
    // Проверяем, что выбранное значение соответствует целому часу для загрузки данных
    if (userSelectedValueRef.current !== null) {
      const userSelectedWholeHour = Math.floor(userSelectedValueRef.current);
      // Если целый час из выбранного пользователем значения соответствует currentHour, оставляем как есть
      if (userSelectedWholeHour === currentHour) {
        // Проверяем, что selectedHourValue соответствует userSelectedValueRef
        // Используем функциональное обновление для получения актуального значения
        setSelectedHourValue(prevValue => {
          if (prevValue !== userSelectedValueRef.current) {
            const targetIdx = hoursWithHalves.findIndex(h => h === userSelectedValueRef.current);
            if (targetIdx >= 0) {
              setHourSliderValue(targetIdx);
              return userSelectedValueRef.current;
            }
          }
          return prevValue;
        });
        return; // ВАЖНО: Выходим, не перезаписывая значение
      }
    }
    
    // Используем функциональное обновление для получения актуального значения
    setSelectedHourValue(prevValue => {
      const selectedWholeHour = Math.floor(prevValue);
      
    // Если выбранное значение уже соответствует currentHour, не обновляем
    if (selectedWholeHour === currentHour) {
        return prevValue;
    }
    
    // Находим индекс текущего часа в массиве с половинами
    // Предпочитаем целый час, если он доступен
    const targetIdx = currentHour >= 0 && currentHour < 24 ? currentHour : -1;
    if (targetIdx >= 0) {
      const newValue = hoursWithHalves[targetIdx];
      setHourSliderValue(targetIdx);
      userSelectedValueRef.current = null;
      return newValue;
    }
      
      return prevValue;
    });
  }, [currentHour, hoursWithHalves]);

  // Проверяем наличие данных по дате через быстрый count-запрос
  useEffect(() => {
    if (forecastSuspended) return;
    const checkWindData = async () => {
      try {
        const imageServerUrl = WIND_IMAGE_SERVER_URL;
        const dateStr = currentDate.replace(/-/g, '');
        // 100 м — только растры с суффиксом _100m, 10 м — все остальные
        const heightFilter = windHeight === '100m'
          ? `Name LIKE '%_100m'`
          : `Name NOT LIKE '%_100m'`;
        const params = new URLSearchParams({
          where: `Name LIKE '${dateStr}_%' AND ${heightFilter}`,
          returnCountOnly: 'true',
          f: 'json'
        });
        const url = `${imageServerUrl}/query?${params.toString()}`;
        const resp = await fetchImageServer(url);
        if (!resp.ok) {
          setHasWindData(true); // не блокируем UI попапом при ошибке
          return;
        }
        const data = await resp.json();
        const count = data.count ?? data.featureCount ?? 0;
        setHasWindData(count > 0);
      } catch (error) {
        // При ошибке не показываем попап, чтобы не раздражать пользователя
        setHasWindData(true);
      }
    };

    checkWindData();
  }, [currentDate, windHeight, forecastSuspended]);

  // Показываем попап, когда нет данных ветра и анимация включена
  useEffect(() => {
    if (enabled && !hasWindData) {
      setShowNoWindDataPopup(true);
    } else {
      setShowNoWindDataPopup(false);
    }
  }, [enabled, hasWindData]);

  const disableWind = () => {
    if (onEnabledChange) {
      onEnabledChange(false);
    } else {
      setInternalEnabled(false);
    }
  };

  const handleToggle = () => {
    const newEnabled = !enabled;
    if (onEnabledChange) {
      onEnabledChange(newEnabled);
    } else {
      setInternalEnabled(newEnabled);
    }
  };

  const isDraggingRef = useRef(false);
  const pendingHourChangeRef = useRef<number | null>(null);
  const userSelectedValueRef = useRef<number | null>(null); // Отслеживаем значение, выбранное пользователем

  // Обработчик для визуального обновления слайдера (без запросов)
  const handleHourSliderInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const idx = parseInt(e.target.value, 10);
    setHourSliderValue(idx); // Мгновенное визуальное обновление
    pendingHourChangeRef.current = idx; // Сохраняем для применения при отпускании
  };

  // Обработчик начала перетаскивания
  const handleHourSliderMouseDown = () => {
    isDraggingRef.current = true;
  };

  // Обработчик окончания перетаскивания - делаем запрос только здесь
  const handleHourSliderMouseUp = () => {
    isDraggingRef.current = false;
    const idx = pendingHourChangeRef.current;
    
    if (idx !== null && idx >= 0 && idx < hoursWithHalves.length) {
      const selectedValue = hoursWithHalves[idx]; // уже целый час 0..23
      setSelectedHourValue(selectedValue);
      userSelectedValueRef.current = selectedValue;
      const hour = selectedValue;
      
      // Вызываем onHourChange только если час действительно изменился
      // Это предотвращает лишние обновления и повторные синхронизации
      if (hour !== currentHour) {
      if (onHourChange) {
        onHourChange(hour);
      } else {
        setInternalHour(hour);
        }
      }
      pendingHourChangeRef.current = null;
    }
  };

  const formatHour = (hour: number): string => String(Math.floor(hour));

  const handleThemeToggle = () => {
    const newDarkTheme = !darkTheme;
    if (onDarkThemeChange) {
      onDarkThemeChange(newDarkTheme);
    } else {
      setInternalDarkTheme(newDarkTheme);
    }
  };

  const stopHourPlayback = () => {
    setIsHourPlaying(false);
    if (playTimeoutRef.current !== null) {
      window.clearTimeout(playTimeoutRef.current);
      playTimeoutRef.current = null;
    }
  };

  const toggleHourPlayback = () => {
    if (isHourPlaying) {
      stopHourPlayback();
    } else {
      setIsHourPlaying(true);
    }
  };

  // Автовоспроизведение: каждые 5 сек переключаем на следующий целый час (слайдер идёт вправо по 1 часу)
  useEffect(() => {
    if (!isHourPlaying || forecastSuspended) {
      if (playTimeoutRef.current !== null) {
        window.clearTimeout(playTimeoutRef.current);
        playTimeoutRef.current = null;
      }
      return;
    }

    if (enabled && windLoading) {
      return;
    }

    if (hoursWithHalves.length === 0) {
      return;
    }

    const maxIndex = Math.max(0, hoursWithHalves.length - 1);

    playTimeoutRef.current = window.setTimeout(() => {
      setHourSliderValue((prevIdx) => {
        const currentIdx = Math.min(Math.max(prevIdx, 0), maxIndex);
        const currentHourVal = hoursWithHalves[currentIdx]; // 0..23
        let nextWholeHour = currentHourVal + 1;
        if (nextWholeHour >= 24) {
          nextWholeHour = 0;
          if (onDateChange) {
            const date = new Date(currentDate);
            date.setDate(date.getDate() + 1);
            onDateChange(date.toISOString().split('T')[0]);
          }
        }
        const nextIdx = nextWholeHour;
        const nextValue = hoursWithHalves[nextIdx];

        setSelectedHourValue(nextValue);
        userSelectedValueRef.current = nextValue;

        if (onHourChange) {
          onHourChange(nextWholeHour);
        } else {
          setInternalHour(nextWholeHour);
        }

        return nextIdx;
      });
    }, 5000); // 5 секунд на каждый час

    return () => {
      if (playTimeoutRef.current !== null) {
        window.clearTimeout(playTimeoutRef.current);
        playTimeoutRef.current = null;
      }
    };
  }, [isHourPlaying, enabled, windLoading, hoursWithHalves, onHourChange, onDateChange, currentDate, forecastSuspended]);

  // ОПТИМИЗАЦИЯ: Предзагрузка следующего часа параллельно с показом текущего
  // Это уменьшает видимый лаг при переключении часов в автоплее
  useEffect(() => {
    // Предзагружаем только если:
    // 1. Автоплей включен
    // 2. Ветер включен
    // 3. Текущий час загружен (не в процессе загрузки)
    // 4. Есть доступные часы
    if (forecastSuspended || !isHourPlaying || !enabled || windLoading || hoursToUse.length === 0 || !viewRef.current) {
      // Отменяем предыдущую предзагрузку
      if (prefetchAbortRef.current) {
        prefetchAbortRef.current.abort();
        prefetchAbortRef.current = null;
      }
      return;
    }

    // Следующий целый час (как в автоплее — по 1 часу)
    const nextWholeHour = currentHour >= 23 ? 0 : currentHour + 1;
    const nextDate = currentHour >= 23 && onDateChange
      ? (() => {
          const date = new Date(currentDate);
          date.setDate(date.getDate() + 1);
          return date.toISOString().split('T')[0];
        })()
      : currentDate;
    const nextHour = nextWholeHour;

    // Отменяем предыдущую предзагрузку
    if (prefetchAbortRef.current) {
      prefetchAbortRef.current.abort();
    }
    prefetchAbortRef.current = new AbortController();
    const abortSignal = prefetchAbortRef.current.signal;

    // Предзагружаем следующий час в фоне (priority = false)
    const prefetchNextHour = async () => {
      try {
        if (abortSignal.aborted) return;

        const imageServerUrl = WIND_IMAGE_SERVER_URL;
        
        // Получаем размер и границы растра из метаданных (используем кэш)
        const response = await fetchImageServer(`${imageServerUrl}?f=json`);
        if (abortSignal.aborted) return;
        
        const metadata = await response.json();
        if (abortSignal.aborted) return;

        // Получаем границы растра
        let bounds = {
          minLat: 36.24625814623119,
          maxLat: 47.24512268715652,
          minLon: 54.99432270462663,
          maxLon: 73.99236145713401,
        };
        
        if (metadata.extent) {
          const ext = metadata.extent;
          bounds = {
            minLat: ext.ymin,
            maxLat: ext.ymax,
            minLon: ext.xmin,
            maxLon: ext.xmax,
          };
        }

        // Получаем размер растра
        let width = 200;
        let height = 200;
        if (metadata.rows && metadata.columns) {
          width = metadata.columns;
          height = metadata.rows;
        } else if (metadata.extent && metadata.pixelSizeX && metadata.pixelSizeY) {
          const ext = metadata.extent;
          width = Math.round((ext.xmax - ext.xmin) / metadata.pixelSizeX);
          height = Math.round((ext.ymax - ext.ymin) / metadata.pixelSizeY);
        }

        if (abortSignal.aborted) return;

        // Предзагружаем данные для следующего часа (priority = false, чтобы не мешать текущей анимации)
        // Используем те же границы и размер, что и основная загрузка, для консистентности кэша
        await fetchWindDataFromImageServer(
          imageServerUrl,
          bounds,
          { width, height },
          nextDate,
          nextHour,
          false, // priority = false для фоновой загрузки
          abortSignal,
          windHeight
        );
      } catch (error) {
        // Игнорируем ошибки предзагрузки (это не критично)
      }
    };

    // Небольшая задержка перед началом предзагрузки, чтобы не мешать текущей анимации
    const timeoutId = setTimeout(() => {
      prefetchNextHour();
    }, 500);

    return () => {
      clearTimeout(timeoutId);
      if (prefetchAbortRef.current) {
        prefetchAbortRef.current.abort();
        prefetchAbortRef.current = null;
      }
    };
      }, [isHourPlaying, enabled, windLoading, currentHour, currentDate, hoursWithHalves, viewRef, onDateChange, windHeight, forecastSuspended]);

  return (
    <React.Fragment>
      {/* Wind Toggle */}
      {!hideTogglesInFullscreen && (
        <label className="wind-toggle-switch">
        <input
          type="checkbox"
          checked={enabled}
          onChange={handleToggle}
          title={enabled ? t('wind.toggleOn') : t('wind.toggleOff')}
        />
        <span className="wind-toggle-slider">
          <span className="wind-toggle-thumb">
            <svg className="wind-toggle-icon" width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2" 
                    stroke="currentColor" 
                    strokeWidth="2" 
                    strokeLinecap="round" 
                    strokeLinejoin="round"/>
            </svg>
          </span>
        </span>
        {enabled && onWindHeightChange && (
          <WindHeightSwitch value={windHeight} onChange={onWindHeightChange} side="left" />
        )}
      </label>
      )}

      {/* Theme Toggle Switch */}
      {!hideTogglesInFullscreen && enabled && (
        <label className="wind-theme-toggle-switch">
          <input
            type="checkbox"
            checked={darkTheme}
            onChange={handleThemeToggle}
            title={darkTheme ? t('wind.themeDark') : t('wind.themeLight')}
          />
          <span className="wind-theme-toggle-slider">
            <span className="wind-theme-toggle-thumb">
              {darkTheme ? (
                <svg className="wind-theme-toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" 
                        fill="currentColor"/>
                </svg>
              ) : (
                <svg className="wind-theme-toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="4" fill="currentColor"/>
                  <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" 
                        stroke="currentColor" 
                        strokeWidth="2" 
                        strokeLinecap="round"/>
                </svg>
              )}
            </span>
          </span>
        </label>
      )}

      {/* Wind Control Panel - Скорость анимации */}
      {enabled && (
        <div className="wind-control-panel">
          <div className="wind-control-item">
            <label className="wind-control-label">
              <span className="wind-control-label-content">
                <svg className="wind-control-icon" width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2" 
                        stroke="currentColor" 
                        strokeWidth="2" 
                        strokeLinecap="round" 
                        strokeLinejoin="round"/>
                </svg>
                {t('wind.speed')}: {windSpeed.toFixed(2)}x

              </span>
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="range"
                min="0.01"
                max="10.0"
                step="0.01"
                value={windSpeed}
                onChange={(e) => setWindSpeed(parseFloat(e.target.value))}
                className="wind-control-slider"
                style={{ flex: 1 }}
              />
              <button
                type="button"
                onClick={() => setWindSpeed(1.0)}
                title={t('wind.resetSpeed')}
                aria-label={t('wind.resetSpeed')}
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: windSpeed === 1.0 ? 'rgba(255, 255, 255, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                  cursor: 'pointer',
                  color: 'rgba(255, 255, 255, 0.9)',
                  transition: 'all 0.2s',
                }}
                onMouseEnter={(e) => {
                  if (windSpeed !== 1.0) {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = windSpeed === 1.0 ? 'rgba(255, 255, 255, 0.15)' : 'rgba(255, 255, 255, 0.05)';
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 112.62 120.72"
                  fill="white"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M11.64,100.12l-.4-.47-1.06,8.63a5.08,5.08,0,0,1-1.92,3.41A5.11,5.11,0,0,1,0,107L2.79,84.65v-.07a3.28,3.28,0,0,1,.08-.41h0A5.09,5.09,0,0,1,9,80.39q11.22,2.53,22.42,5.15a5,5,0,0,1,3.17,2.25,5.14,5.14,0,0,1,.64,3.84v0a5,5,0,0,1-2.25,3.16,5.08,5.08,0,0,1-3.83.65c-3.31-.75-6.62-1.52-9.92-2.28a40.71,40.71,0,0,0,2.84,3,50.09,50.09,0,0,0,26.23,13.49,48.67,48.67,0,0,0,14.71.34A47.35,47.35,0,0,0,77,106h0q2.52-1.19,4.83-2.54c1.56-.93,3.07-1.92,4.51-3a50.8,50.8,0,0,0,8.56-7.88,48.92,48.92,0,0,0,6.39-9.45l.56-1.1,10,2.69-.8,1.66a58.64,58.64,0,0,1-7.9,12.24,61.28,61.28,0,0,1-10.81,10.1c-1.68,1.23-3.46,2.4-5.32,3.5s-3.73,2.07-5.74,3a58,58,0,0,1-17,5,58.56,58.56,0,0,1-17.79-.39,60.21,60.21,0,0,1-31.58-16.26c-1.2-1.16-2.26-2.31-3.24-3.45ZM101,20.6l.4.47,1-8.63a5.11,5.11,0,1,1,10.14,1.26l-2.74,22.37,0,.07c0,.13,0,.27-.07.41h0a5.09,5.09,0,0,1-6.08,3.78c-7.47-1.69-15-3.4-22.42-5.15a5,5,0,0,1-3.16-2.25,5.1,5.1,0,0,1-.65-3.84v0a5,5,0,0,1,2.25-3.16,5.1,5.1,0,0,1,3.84-.65c3.31.75,6.61,1.52,9.92,2.28-.84-1-1.77-2-2.84-3.05a50.09,50.09,0,0,0-12.13-8.73A49.49,49.49,0,0,0,64.37,11a48.6,48.6,0,0,0-14.7-.34,47.26,47.26,0,0,0-14,4.1h0q-2.53,1.18-4.83,2.54c-1.57.93-3.07,1.92-4.52,3a50.34,50.34,0,0,0-8.55,7.88,48,48,0,0,0-6.39,9.45l-.57,1.1L.76,36l.8-1.66A58.9,58.9,0,0,1,9.46,22.1,61.63,61.63,0,0,1,20.27,12q2.54-1.85,5.32-3.5c1.81-1.06,3.73-2.07,5.74-3a58,58,0,0,1,17-5A58.56,58.56,0,0,1,66.16.89a59.77,59.77,0,0,1,17,5.74A60.4,60.4,0,0,1,97.75,17.15c1.19,1.16,2.26,2.31,3.24,3.45Z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hour Slider - всегда виден для управления температурой */}
      <div className="wind-hour-wrapper">
        <div className="wind-hour-control">
          <div className="wind-hour-main-row">
            <button
              type="button"
              className={`wind-hour-play-btn ${isHourPlaying ? 'playing' : ''}`}
              onClick={toggleHourPlayback}
              title={isHourPlaying ? t('wind.pause') : t('wind.play')}
              aria-label={isHourPlaying ? t('wind.pause') : t('wind.play')}
            >
              {isHourPlaying ? (
                <svg className="wind-hour-play-icon" width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/>
                  <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>
                </svg>
              ) : (
                <svg className="wind-hour-play-icon" width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M8 5v14l11-7z" fill="currentColor"/>
                </svg>
              )}
            </button>
            <div className="wind-hour-slider-container">
              {(() => {
                const maxValue = Math.max(0, hoursWithHalves.length - 1);
                
                return (
                  <>
                    <input
                      id="wind-hour-slider"
                      type="range"
                      min="0"
                      max={maxValue}
                      value={Math.min(hourSliderValue, maxValue)}
                      onInput={handleHourSliderInput}
                      onMouseDown={handleHourSliderMouseDown}
                      onMouseUp={handleHourSliderMouseUp}
                      onTouchStart={handleHourSliderMouseDown}
                      onTouchEnd={handleHourSliderMouseUp}
                      className="wind-hour-slider"
                      disabled={loading}
                    />
                    <div className="wind-hour-labels">
                      {hoursWithHalves.map((hour, index) => {
                        const isFirst = index === 0;
                        const isLast = index === hoursWithHalves.length - 1;
                        // Активным считается точное совпадение с выбранным значением
                        const isActive = hour === selectedHourValue;
                        return (
                          <span 
                            key={`${hour}-${index}`} 
                            className={`wind-hour-tick ${isActive ? 'active' : ''} ${isFirst ? 'first' : ''} ${isLast ? 'last' : ''}`}
                            style={{ left: `${(index / Math.max(1, hoursWithHalves.length - 1)) * 100}%` }}
                          >
                            {formatHour(hour)}
                          </span>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      </div>

      {/* Loading Indicator - показываем только если есть данные */}
      {windLoading && enabled && hasWindData && (
        <div className="wind-loading-indicator" title={t('wind.dataUpdating')}>
          <span style={{ animation: 'spin 1s linear infinite' }}>⏳</span>
        </div>
      )}

      {/* No data popup for wind - показываем сразу без загрузки */}
      {enabled && !hasWindData && (
        <NoDataPopup
          show={showNoWindDataPopup}
          message={windNoDataText}
          onDismiss={() => {
            setShowNoWindDataPopup(false);
            disableWind(); // отключаем кнопку ветра после закрытия попапа
          }}
          variant="center"
        />
      )}
    </React.Fragment>
  );
};

export default WindAnimation;