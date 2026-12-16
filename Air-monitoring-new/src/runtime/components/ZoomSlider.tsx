/** @jsx jsx */
import { jsx } from 'jimu-core'
import React, { useEffect, useState } from 'react'
import ReactSlider from 'react-slider'
import './zoom-slider.css'

interface ZoomSliderProps {
  zoomRange: [number, number]
  handleSliderChange: (val: [number, number]) => void
  sortedData: any[]
  textColor: string
}

const ZoomSlider = ({
  zoomRange,
  handleSliderChange,
  sortedData,
  textColor
}: ZoomSliderProps) => {
  const [isVisible, setIsVisible] = useState(false)
  const [hasData, setHasData] = useState(false)

  useEffect(() => {
    if (sortedData && sortedData.length > 1) {
      setHasData(true)
      const timer = setTimeout(() => {
        setIsVisible(true)
      }, 100)
      return () => clearTimeout(timer)
    } else {
      setHasData(false)
      setIsVisible(false)
    }
  }, [sortedData])

  if (!hasData) {
    return null
  }

  const getCurrentTheme = () =>
    localStorage.getItem('customTheme') === 'dark' ? 'dark' : 'light'

  const THEME_PALETTE = {
    light: {
      rail: '#3C3C65',
      track: '#3C3C65',
      outside: '#3C3C65',
      thumbBorder: '#49517E',
      thumbBg: '#49517E'
    },
    dark: {
      rail: '#3C3C65',
      track: '#3C3C65',
      outside: '#3C3C65',
      thumbBorder: '#49517E',
      thumbBg: '#49517E'
    }
  }

  const theme = getCurrentTheme()
  const palette = THEME_PALETTE[theme]

  return (
    <div
      style={{
        width: '100%',
        paddingBottom: 0,
        paddingTop: '0px',
        '--slider-rail': palette.rail,
        '--slider-track': palette.track,
        '--slider-outside': palette.outside,
        '--thumb-border': palette.thumbBorder,
        '--thumb-bg': palette.thumbBg,
        opacity: isVisible ? 1 : 0,
        transform: isVisible ? 'translateY(0)' : 'translateY(20px)',
        transition: 'opacity 0.6s ease-out, transform 0.6s ease-out'
      } as React.CSSProperties}
    >
      <ReactSlider
        className="true-range-slider"
        thumbClassName="true-thumb"
        trackClassName="true-track"
        value={zoomRange}
        onChange={handleSliderChange}
        min={0}
        max={Math.max(0, sortedData.length - 1)}
        step={1}
        withTracks
        pearling
        minDistance={1}
        renderThumb={(props, state) => (
          <div
            {...props}
            className="true-thumb"
            tabIndex={0}
          >
            <div className="thumb-line left" style={{ background: textColor }} />
            <div className="thumb-line right" style={{ background: textColor }} />
          </div>
        )}
      />
    </div>
  )
}

export default ZoomSlider