/** @jsx jsx */
import { jsx } from 'jimu-core'
import { useMemo } from 'react'
import { generateBlueYellowRedGradient } from '../utils/colorUtils'
import {
  getFixedScaleGradientCSS,
  getGasColorScaleTicks,
  formatGasScaleValue,
  hasFixedGasColorScale
} from '../utils/gasColorScale'
import { getGasUnit } from '../utils/gasUtils'
import { PARAMETERS } from '../constants'
import './MapLegend.css'

interface MapLegendProps {
  minValue?: number | null
  maxValue?: number | null
  baseColor: string
  parameter?: string
  unit?: string | null

  steps?: number
  loading?: boolean
  uniqueValues?: number[] | null
  hasNoData?: boolean
  satelliteType?: 'all' | 'type2'
}

const MapLegend = ({
  minValue,
  maxValue,
  baseColor, // (оставил для совместимости, даже если не используется)
  parameter,
  unit: unitFromApi,
  steps = 16,
  loading = false,
  uniqueValues,
  hasNoData = false,
  satelliteType = 'all'
}: MapLegendProps) => {
  const gasInfo = useMemo(() => {
    if (!parameter) return { formula: '', unit: '' }
    const paramInfo = PARAMETERS.find(p => p.value === parameter)
    const formula = paramInfo?.formula || parameter
    const unit = unitFromApi || getGasUnit(parameter, satelliteType) || ''
    return { formula, unit }
  }, [parameter, satelliteType, unitFromApi])

  const useFixedScale = Boolean(parameter && hasFixedGasColorScale(parameter))

  const convertedMinValue = minValue
  const convertedMaxValue = maxValue

  const gradientCSS = useMemo(() => {
    if (useFixedScale) return getFixedScaleGradientCSS()

    const gradientSteps = generateBlueYellowRedGradient(0, 1, steps)
    const colorStops = gradientSteps
      .slice()
      .reverse()
      .map((step, index) => {
        const percent = (index / (gradientSteps.length - 1)) * 100
        return `${step.color} ${percent}%`
      })
      .join(', ')
    return `linear-gradient(to bottom, ${colorStops})`
  }, [steps, useFixedScale])

  const valuePositions = useMemo(() => {
    if (useFixedScale && parameter) {
      const ticks = getGasColorScaleTicks(parameter)
      if (!ticks) return []

      // Spread labels that collide (same as before)
      const positions = ticks.map((t) => ({
        value: t.value,
        position: t.position
      }))

      const minGap = 5
      for (let i = 1; i < positions.length; i++) {
        if (positions[i].position - positions[i - 1].position < minGap) {
          positions[i].position = Math.min(98, positions[i - 1].position + minGap)
        }
      }
      for (let i = 0; i < positions.length; i++) {
        positions[i].position = Math.max(2, Math.min(98, positions[i].position))
      }
      return positions
    }

    if (loading) return []
    if (convertedMinValue === null || convertedMinValue === undefined) return []
    if (convertedMaxValue === null || convertedMaxValue === undefined) return []

    const dataMin = convertedMinValue
    const dataMax = convertedMaxValue

    const range = dataMax - dataMin
    const effectiveRange = Math.abs(range) < 0.000001 ? 0.000001 : range
    const dataMid = (dataMin + dataMax) / 2

    const getPosition = (value: number): number => {
      const normalized = (value - dataMin) / effectiveRange
      return (1 - Math.max(0, Math.min(1, normalized))) * 100
    }

    const positions = [
      { value: dataMax, position: getPosition(dataMax) },
      { value: dataMid, position: getPosition(dataMid) },
      { value: dataMin, position: getPosition(dataMin) }
    ].sort((a, b) => a.position - b.position)

    const minGap = 4
    for (let i = 1; i < positions.length; i++) {
      const prev = positions[i - 1]
      const curr = positions[i]
      const gap = curr.position - prev.position

      if (gap < minGap) {
        const needed = minGap - gap
        const half = needed / 2
        prev.position = Math.max(2, prev.position - half)
        curr.position = Math.min(98, curr.position + half)
      }
    }

    for (let i = 0; i < positions.length; i++) {
      positions[i].position = Math.max(2, Math.min(98, positions[i].position))
    }
    for (let i = 1; i < positions.length; i++) {
      if (positions[i].position - positions[i - 1].position < minGap) {
        positions[i].position = Math.min(98, positions[i - 1].position + minGap)
      }
    }

    return positions
  }, [convertedMinValue, convertedMaxValue, loading, useFixedScale, parameter])

  const formatValue = (value: number): string => {
    if (useFixedScale) return formatGasScaleValue(value)
    if (!Number.isFinite(value)) return '-'
    const abs = Math.abs(value)
    if (abs < 0.0001) return value.toExponential(2)
    if (abs < 0.01) return value.toFixed(5)
    if (abs < 1) return value.toFixed(4)
    if (abs < 100) return value.toFixed(2)
    if (abs < 10000) return value.toFixed(1)
    return value.toFixed(0)
  }

  // Fixed continuous scale — no class boxes, no API wait
  if (useFixedScale) {
    return (
      <div className={`map-legend-gradient${hasNoData ? ' map-legend-nodata' : ''}`}>
        <div className="legend-gradient-bar" style={{ background: gradientCSS }} />
        <div className="legend-values-positioned">
          {valuePositions.map((item, index) => (
            <span
              key={index}
              className="legend-value-positioned"
              style={{ top: `${item.position}%`, transform: 'translateY(-50%)' }}
            >
              {formatValue(item.value)}
              {gasInfo.unit && <span className="legend-unit"> {gasInfo.unit}</span>}
            </span>
          ))}
        </div>
        {gasInfo.formula && <div className="legend-gas-name">{gasInfo.formula}</div>}
        {hasNoData && (
          <div className="legend-gas-name" style={{ marginTop: 6, opacity: 0.7 }}>
            No data
          </div>
        )}
      </div>
    )
  }

if (loading) {
  return (
    <div className="map-legend-gradient">
      <div className="legend-gradient-bar legend-gradient-skeleton" />
      <div className="legend-values-positioned">
        <span className="legend-value-positioned skeleton-value" style={{ top: '5%', transform: 'translateY(-50%)' }}>
          <span className="skeleton-text-animated"></span>
        </span>
        <span className="legend-value-positioned skeleton-value" style={{ top: '50%', transform: 'translateY(-50%)' }}>
          <span className="skeleton-text-animated"></span>
        </span>
        <span className="legend-value-positioned skeleton-value" style={{ top: '95%', transform: 'translateY(-50%)' }}>
          <span className="skeleton-text-animated"></span>
        </span>
      </div>
      {gasInfo.formula && <div className="legend-gas-name">{gasInfo.formula}</div>}
    </div>
  )
}

const noMinMax =
  convertedMinValue === null ||
  convertedMinValue === undefined ||
  convertedMaxValue === null ||
  convertedMaxValue === undefined

if (hasNoData || noMinMax) {
  return (
    <div className="map-legend-gradient">
      <div className="legend-gradient-bar" style={{ background: gradientCSS, opacity: 0.25 }} />
      <div className="legend-values-positioned">
        <span className="legend-value-positioned" style={{ top: '50%', transform: 'translateY(-50%)', opacity: 0.8 }}>
          No data
        </span>
      </div>
      {gasInfo.formula && <div className="legend-gas-name">{gasInfo.formula}</div>}
    </div>
  )
}


  return (
    <div className="map-legend-gradient">
      <div className="legend-gradient-bar" style={{ background: gradientCSS }} />

      <div className="legend-values-positioned">
        {valuePositions.map((item, index) => (
          <span
            key={index}
            className="legend-value-positioned"
            style={{ top: `${item.position}%`, transform: 'translateY(-50%)' }}
          >
            {formatValue(item.value)}
            {gasInfo.unit && <span className="legend-unit"> {gasInfo.unit}</span>}
          </span>
        ))}
      </div>

      {gasInfo.formula && <div className="legend-gas-name">{gasInfo.formula}</div>}

      {hasNoData && !loading && (
        <div className="legend-gas-name" style={{ marginTop: 6, opacity: 0.7 }}>
          No data
        </div>
      )}
    </div>
  )
}

export default MapLegend
