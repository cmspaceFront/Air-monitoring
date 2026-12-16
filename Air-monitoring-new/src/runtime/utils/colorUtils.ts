/**
 * @param baseColor - Base color in HEX format (e.g., '#1bead9')
 * @param minValue - Minimum value
 * @param maxValue - Maximum value
 * @param steps - Number of steps in the gradient (default 9)
 * @returns Array of objects { value, color }
 */
export function generateColorGradient(
  baseColor: string,
  minValue: number,
  maxValue: number,
  steps: number = 9
): Array<{ value: number; color: string }> {
  const hex = baseColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  const gradient: Array<{ value: number; color: string }> = [];
  const range = maxValue - minValue;
  
  const effectiveRange = range < 0.00001 ? 0.00001 : range;

  for (let i = 0; i < steps; i++) {
    const stepValue = minValue + (effectiveRange * i) / (steps - 1);
    
    const colorFactor = 0.15 + (0.85 * i) / (steps - 1);
    
    const stepR = Math.max(0, Math.min(255, Math.round(r * colorFactor)));
    const stepG = Math.max(0, Math.min(255, Math.round(g * colorFactor)));
    const stepB = Math.max(0, Math.min(255, Math.round(b * colorFactor)));
    
    const color = `#${stepR.toString(16).padStart(2, '0')}${stepG.toString(16).padStart(2, '0')}${stepB.toString(16).padStart(2, '0')}`;
    
    gradient.push({
      value: stepValue,
      color: color,
    });
  }

  return gradient;
}

export function generateColorGradientV2(
  baseColor: string,
  minValue: number,
  maxValue: number,
  steps: number = 9
): Array<{ value: number; color: string }> {
  const hex = baseColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  const gradient: Array<{ value: number; color: string }> = [];
  const range = maxValue - minValue;

  for (let i = 0; i < steps; i++) {
    const stepValue = maxValue - (range * i) / (steps - 1);

    let colorFactor: number;
    if (i < steps / 2) {
      colorFactor = 0.6 + (0.4 * (steps / 2 - i)) / (steps / 2);
    } else {
      colorFactor = 0.6 - (0.5 * (i - steps / 2)) / (steps / 2);
    }
    
    colorFactor = Math.max(0.1, Math.min(1.0, colorFactor));
    
    const stepR = Math.round(r * colorFactor);
    const stepG = Math.round(g * colorFactor);
    const stepB = Math.round(b * colorFactor);
    
    const color = `#${stepR.toString(16).padStart(2, '0')}${stepG.toString(16).padStart(2, '0')}${stepB.toString(16).padStart(2, '0')}`;
    
    gradient.push({
      value: stepValue,
      color: color,
    });
  }

  return gradient;
}

/**
 * Генерирует градиент от темно-синего через желтый к красному
 * @param minValue - Минимальное значение
 * @param maxValue - Максимальное значение
 * @param steps - Количество шагов в градиенте (по умолчанию 9)
 * @returns Массив объектов { value, color }
 */
export function generateBlueYellowRedGradient(
  minValue: number,
  maxValue: number,
  steps: number = 9
): Array<{ value: number; color: string }> {
  const gradient: Array<{ value: number; color: string }> = [];
  const range = maxValue - minValue;
  const effectiveRange = range < 0.00001 ? 0.00001 : range;

  // Цвета для перехода: темно-синий -> синий -> голубой -> зеленый -> желтый -> оранжевый -> красный
  const colors = [
    { r: 0, g: 0, b: 128 },      // Темно-синий (#000080)
    { r: 0, g: 0, b: 255 },      // Синий (#0000FF)
    { r: 0, g: 128, b: 255 },    // Голубой (#0080FF)
    { r: 0, g: 255, b: 255 },   // Циан (#00FFFF)
    { r: 128, g: 255, b: 0 },   // Зеленовато-желтый (#80FF00)
    { r: 255, g: 255, b: 0 },   // Желтый (#FFFF00)
    { r: 255, g: 128, b: 0 },   // Оранжевый (#FF8000)
    { r: 255, g: 64, b: 0 },    // Красно-оранжевый (#FF4000)
    { r: 255, g: 0, b: 0 },     // Красный (#FF0000)
  ];

  for (let i = 0; i < steps; i++) {
    const stepValue = minValue + (effectiveRange * i) / (steps - 1);
    
    // Интерполируем между цветами
    const colorIndex = (i / (steps - 1)) * (colors.length - 1);
    const lowerIndex = Math.floor(colorIndex);
    const upperIndex = Math.min(Math.ceil(colorIndex), colors.length - 1);
    const fraction = colorIndex - lowerIndex;
    
    const lowerColor = colors[lowerIndex];
    const upperColor = colors[upperIndex];
    
    const r = Math.round(lowerColor.r + (upperColor.r - lowerColor.r) * fraction);
    const g = Math.round(lowerColor.g + (upperColor.g - lowerColor.g) * fraction);
    const b = Math.round(lowerColor.b + (upperColor.b - lowerColor.b) * fraction);
    
    const color = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    
    gradient.push({
      value: stepValue,
      color: color,
    });
  }

  return gradient;
}

/**
 * Вычисляет цвет для конкретного значения на основе градиента от синего к красному
 * @param value - Значение для которого нужно вычислить цвет
 * @param minValue - Минимальное значение диапазона
 * @param maxValue - Максимальное значение диапазона
 * @returns HEX цвет в формате #RRGGBB
 */
export function getColorForValue(
  value: number,
  minValue: number,
  maxValue: number
): string {
  const range = maxValue - minValue;
  const effectiveRange = range < 0.00001 ? 0.00001 : range;
  
  // Линейная нормализация с высокой точностью
  let normalized = (value - minValue) / effectiveRange;
  normalized = Math.max(0, Math.min(1, normalized));
  
  // Для узких диапазонов используем более агрессивное растяжение
  // Это гарантирует, что даже небольшие различия в значениях дадут разные цвета
  // Используем квадратичную функцию для лучшего распределения
  normalized = normalized * normalized * (3 - 2 * normalized); // Smoothstep функция
  
  // Цвета для перехода: темно-синий -> синий -> голубой -> циан -> зеленый -> желтый -> оранжевый -> красный
  // Увеличиваем количество ключевых точек для более плавного перехода
  const keyColors = [
    { r: 0, g: 0, b: 128 },      // Темно-синий (#000080)
    { r: 0, g: 0, b: 192 },      // Синий-темный (#0000C0)
    { r: 0, g: 0, b: 255 },      // Синий (#0000FF)
    { r: 0, g: 64, b: 255 },     // Сине-голубой (#0040FF)
    { r: 0, g: 128, b: 255 },    // Голубой (#0080FF)
    { r: 0, g: 192, b: 255 },    // Светло-голубой (#00C0FF)
    { r: 0, g: 255, b: 255 },    // Циан (#00FFFF)
    { r: 64, g: 255, b: 192 },   // Циан-зеленый (#40FFC0)
    { r: 128, g: 255, b: 128 },  // Зеленый (#80FF80)
    { r: 192, g: 255, b: 64 },   // Желто-зеленый (#C0FF40)
    { r: 255, g: 255, b: 0 },    // Желтый (#FFFF00)
    { r: 255, g: 224, b: 0 },    // Желто-оранжевый светлый (#FFE000)
    { r: 255, g: 192, b: 0 },    // Желто-оранжевый (#FFC000)
    { r: 255, g: 160, b: 0 },    // Оранжевый светлый (#FFA000)
    { r: 255, g: 128, b: 0 },    // Оранжевый (#FF8000)
    { r: 255, g: 96, b: 0 },      // Красно-оранжевый (#FF6000)
    { r: 255, g: 64, b: 0 },     // Красно-оранжевый темный (#FF4000)
    { r: 255, g: 32, b: 0 },     // Красно-оранжевый очень темный (#FF2000)
    { r: 255, g: 16, b: 0 },     // Красный темный (#FF1000)
    { r: 255, g: 0, b: 0 },      // Красный (#FF0000)
  ];
  
  // Находим между какими ключевыми цветами находится наше значение
  const position = normalized * (keyColors.length - 1);
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.min(Math.ceil(position), keyColors.length - 1);
  const fraction = position - lowerIndex;
  
  const lowerColor = keyColors[lowerIndex];
  const upperColor = keyColors[upperIndex];
  
  // Линейная интерполяция RGB компонентов с высокой точностью
  const r = Math.round(lowerColor.r + (upperColor.r - lowerColor.r) * fraction);
  const g = Math.round(lowerColor.g + (upperColor.g - lowerColor.g) * fraction);
  const b = Math.round(lowerColor.b + (upperColor.b - lowerColor.b) * fraction);
  
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Проверяет, являются ли два цвета визуально одинаковыми
 * @param color1 - Первый цвет в формате #RRGGBB
 * @param color2 - Второй цвет в формате #RRGGBB
 * @param threshold - Порог различия (по умолчанию 5 для каждого RGB компонента)
 * @returns true если цвета визуально одинаковые
 */
export function areColorsSimilar(color1: string, color2: string, threshold: number = 5): boolean {
  const hex1 = color1.replace('#', '');
  const hex2 = color2.replace('#', '');
  
  const r1 = parseInt(hex1.substring(0, 2), 16);
  const g1 = parseInt(hex1.substring(2, 4), 16);
  const b1 = parseInt(hex1.substring(4, 6), 16);
  
  const r2 = parseInt(hex2.substring(0, 2), 16);
  const g2 = parseInt(hex2.substring(2, 4), 16);
  const b2 = parseInt(hex2.substring(4, 6), 16);
  
  // Проверяем разницу в каждом RGB компоненте
  const diffR = Math.abs(r1 - r2);
  const diffG = Math.abs(g1 - g2);
  const diffB = Math.abs(b1 - b2);
  
  // Цвета считаются одинаковыми, если все компоненты отличаются не более чем на threshold
  return diffR <= threshold && diffG <= threshold && diffB <= threshold;
}

