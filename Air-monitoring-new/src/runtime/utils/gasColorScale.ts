/**
 * Fixed color scale anchors from make_rgb.py (palette + breaks).
 * Portal renders a smooth Stretch between min..max — not discrete classes.
 */

/** dark blue → blue → cyan → green → yellow → orange → red */
export const GAS_COLOR_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [40, 0, 255],
  [0, 70, 255],
  [0, 200, 255],
  [80, 255, 120],
  [235, 255, 0],
  [255, 150, 0],
  [255, 30, 0]
]

/** 6 anchors: stretch min = breaks[0], max = breaks[5] (red threshold). */
export const GAS_COLOR_BREAKS: Record<string, number[]> = {
  CO: [0.025, 0.03, 0.035, 0.04, 0.045, 0.05],
  AERAI: [0.5, 1.0, 1.5, 2.0, 2.5, 2.75],
  NO2: [0.00004, 0.00006, 0.00008, 0.0001, 0.00014, 0.00018],
  HCHO: [0.00005, 0.0001, 0.00015, 0.00025, 0.00033, 0.00042],
  SO2: [0.0, 0.0002, 0.0005, 0.00075, 0.001, 0.0015],
  CH4: [1900, 1930, 1960, 1980, 2000, 2020],
  O3: [0.12, 0.13, 0.14, 0.155, 0.17, 0.19]
}

/** Flip off to restore dynamic API min–max stretch. */
export const USE_FIXED_GAS_COLOR_SCALE = true

export function getGasColorBreaks(parameter?: string | null): number[] | null {
  if (!parameter || !USE_FIXED_GAS_COLOR_SCALE) return null
  const breaks = GAS_COLOR_BREAKS[parameter]
  return breaks && breaks.length === 6 ? breaks : null
}

export function hasFixedGasColorScale(parameter?: string | null): boolean {
  return getGasColorBreaks(parameter) != null
}

/** Fixed Stretch Statistics range for ImageServer. */
export function getFixedStretchRange(
  parameter?: string | null
): { min: number; max: number } | null {
  const breaks = getGasColorBreaks(parameter)
  if (!breaks) return null
  return { min: breaks[0], max: breaks[5] }
}

export function paletteToCssHex(
  palette: ReadonlyArray<readonly [number, number, number]> = GAS_COLOR_PALETTE
): string[] {
  return palette.map(([r, g, b]) => {
    const hex = (n: number) => n.toString(16).padStart(2, '0')
    return `#${hex(r)}${hex(g)}${hex(b)}`
  })
}

/** Smooth CSS gradient top(red) → bottom(dark blue). */
export function getFixedScaleGradientCSS(): string {
  const colors = paletteToCssHex().slice().reverse()
  const stops = colors.map((c, i) => {
    const pct = (i / (colors.length - 1)) * 100
    return `${c} ${pct}%`
  })
  return `linear-gradient(to bottom, ${stops.join(', ')})`
}

export type GasColorTick = {
  value: number
  position: number // 0% top (max) … 100% bottom (min)
}

function formatBreakNumber(value: number): string {
  if (!Number.isFinite(value)) return '-'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 1) return String(value)
  return value.toFixed(8).replace(/\.?0+$/, '')
}

export function formatGasScaleValue(value: number): string {
  return formatBreakNumber(value)
}

/** Tick marks for continuous legend (high → low): только max, середина, min. */
export function getGasColorScaleTicks(parameter: string): GasColorTick[] | null {
  const breaks = getGasColorBreaks(parameter)
  if (!breaks) return null

  const min = breaks[0]
  const max = breaks[5]
  // середина шкалы = середина полосы (Stretch линейный)
  const mid = Number(((min + max) / 2).toPrecision(6))

  return [
    { value: max, position: 0 },
    { value: mid, position: 50 },
    { value: min, position: 100 }
  ]
}
