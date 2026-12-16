/**
 * Methane Plume Visual Renderer
 *
 * Цель: показать всё распределение CH4 в растре на максимально возможной площади.
 * Убираем только реальный nodata (чёрный/белый), всё остальное показываем.
 * Чем темнее пиксель (выше концентрация) — тем он виднее.
 * Слабые края (светлые) — почти прозрачны, но присутствуют → большой плюм.
 */

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const lerp = (a: number, b: number, t: number): number =>
  Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));

export const createEmitPixelFilter = (): ((pixelData: any) => void) => {
  return (pixelData: any): void => {
    if (!pixelData?.pixelBlock) return;

    const pb     = pixelData.pixelBlock;
    const px     = pb.pixels as Array<Uint8Array>;
    if (!px || px.length === 0) return;

    const count  = (pb.width as number) * (pb.height as number);
    const nBands = px.length;

    if (!pb.mask) pb.mask = new Uint8Array(count).fill(255);

    const rBand = px[0];
    const gBand = nBands > 1 ? px[1] : px[0];
    const bBand = nBands > 2 ? px[2] : px[0];
    const mask  = pb.mask as Uint8Array;

    for (let i = 0; i < count; i++) {
      if (mask[i] === 0) continue;

      const rv = rBand[i];
      const gv = gBand[i];
      const bv = bBand[i];

      // ── Nodata: чёрный или почти белый ──────────────────────────────
      if (rv <= 4 && gv <= 4 && bv <= 4) { mask[i] = 0; continue; }

      const lum = (rv * 0.299 + gv * 0.587 + bv * 0.114) / 255;

      // Очень яркие пиксели — пустая заливка сервера
      if (lum > 0.97) { mask[i] = 0; continue; }

      // ── Alpha: весь диапазон данных видим ───────────────────────────
      // lum=0.95 → почти прозрачный (самый слабый край плюма)
      // lum=0.70 → слегка виден (внешняя зона распределения)
      // lum=0.40 → полупрозрачный (основное тело плюма)
      // lum=0.15 → хорошо виден (ядро, максимальная концентрация)
      //
      // Используем 1-lum как "сигнал" — тёмный = высокая концентрация.
      // Степень 0.45 сильно «вытягивает» слабые значения вверх →
      // даже бледные края дают ненулевой alpha → большая площадь плюма.
      const signal = Math.pow(1.0 - lum, 0.45);

      // Только совсем пустые (lum>0.97) уже срезаны выше.
      // Минимальный порог очень низкий (0.01) — показываем максимум данных.
      const alpha = smoothstep(0.01, 0.95, signal);
      mask[i] = Math.min(215, Math.round(alpha * 215));

      // ── Цвет: плавный сдвиг в сторону синего плюма ──────────────────
      // Не меняем цвет полностью — делаем мягкий «grade»:
      //   красный канал — подавляем (убираем тёплые артефакты)
      //   синий — усиливаем
      //   зелёный — мягкий сдвиг
      // Сила сдвига пропорциональна signal → сильный сдвиг только в ядре,
      // края остаются ближе к оригиналу.
      const grade = Math.min(1, signal * 1.4);

      const tR = Math.round(rv * 0.10);                         // подавить красный
      const tG = Math.round(gv * 0.50 + bv * 0.20);            // умеренный зелёный
      const tB = Math.min(255, Math.round(bv * 1.05 + 40));     // усилить синий

      rBand[i] = lerp(rv, tR, grade * 0.75);
      gBand[i] = lerp(gv, tG, grade * 0.60);
      bBand[i] = lerp(bv, tB, grade * 0.50);
    }
  };
};
