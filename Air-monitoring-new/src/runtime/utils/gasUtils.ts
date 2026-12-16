/**
 * Утилиты для работы с газовыми параметрами
 */

// Коэффициенты конвертации для ADS спутника
const ADS_MULTIPLIERS: Record<string, number> = {
  'CO': 35.7015,
  'NO2': 21.73,
  'SO2': 15.6,
  'HCHO': 33.3,
  'O3': 20.83,
};

/**
 * Получить единицу измерения для газа
 * @param parameter - код газа (CH4, CO, NO2, SO2, HCHO, O3, AERAI)
 * @param satelliteType - тип спутника ('all' = S5, 'type2' = ADS)
 * @returns единица измерения или пустая строка
 */
export const getGasUnit = (parameter: string, satelliteType: 'all' | 'type2' = 'all'): string => {
  if (!parameter) return '';
  
  // AERAI - без единицы измерения
  if (parameter === 'AERAI') return '';
  
  // CH4 - всегда ppm
  if (parameter === 'CH4') return 'ppm';
  
  // Все остальные (CO, NO2, SO2, HCHO, O3) - mol/m²
  return 'mol/m²';
};

/**
 * Конвертировать значение газа с учетом спутника
 * Для ADS спутника применяем коэффициенты конвертации для CO, NO2, SO2, HCHO, O3
 * @param value - исходное значение
 * @param parameter - код газа
 * @param satelliteType - тип спутника
 * @returns конвертированное значение
 */
export const convertGasValue = (
  value: number | null | undefined, 
  parameter: string, 
  satelliteType: 'all' | 'type2' = 'all'
): number | null | undefined => {
  if (value === null || value === undefined || isNaN(value)) return value;
  
  // Конвертация только для ADS (type2)
  if (satelliteType === 'type2') {
    const multiplier = ADS_MULTIPLIERS[parameter];
    if (multiplier) {
      return value * multiplier;
    }
  }
  
  return value;
};

/**
 * Конвертировать массив значений газа
 * @param values - массив значений
 * @param parameter - код газа
 * @param satelliteType - тип спутника
 * @returns конвертированный массив
 */
export const convertGasValues = (
  values: number[] | null | undefined,
  parameter: string,
  satelliteType: 'all' | 'type2' = 'all'
): number[] | null | undefined => {
  if (!values || values.length === 0) return values;
  
  // Конвертация только для ADS (type2)
  if (satelliteType === 'type2') {
    const multiplier = ADS_MULTIPLIERS[parameter];
    if (multiplier) {
      return values.map(v => v * multiplier);
    }
  }
  
  return values;
};

/**
 * Проверить, нужна ли конвертация для данного газа и спутника
 * @param parameter - код газа
 * @param satelliteType - тип спутника
 * @returns true если нужна конвертация
 */
export const needsConversion = (parameter: string, satelliteType: 'all' | 'type2'): boolean => {
  return satelliteType === 'type2' && parameter in ADS_MULTIPLIERS;
};

/**
 * Получить коэффициент конвертации
 * @param parameter - код газа
 * @param satelliteType - тип спутника
 * @returns коэффициент или 1
 */
export const getConversionMultiplier = (parameter: string, satelliteType: 'all' | 'type2'): number => {
  if (satelliteType === 'type2') {
    return ADS_MULTIPLIERS[parameter] || 1;
  }
  return 1;
};

const trimTrailingZeros = (s: string): string =>
  s.includes('.') ? s.replace(/\.?0+$/, '') : s;

/** Компактная подпись для UI/оси — без «0,00014252350721272733». */
export const formatGasDisplayValue = (value: number): string => {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  if (abs >= 100) return String(Math.round(value));
  if (abs >= 10) return trimTrailingZeros(value.toFixed(1));
  if (abs >= 1) return trimTrailingZeros(value.toFixed(2));
  if (abs >= 0.1) return trimTrailingZeros(value.toFixed(3));
  if (abs >= 0.001) return trimTrailingZeros(value.toFixed(4));
  if (abs >= 1e-5) return trimTrailingZeros(value.toFixed(5));
  return value.toExponential(1).replace(/e\+?/, 'e');
};

