/** @jsx jsx */
/** @jsxFrag React.Fragment */
import React from 'react';
import { jsx } from 'jimu-core';
import plusIcon from '../assets/Plus.svg';
import minusIcon from '../assets/Minus.svg';
import maximizeIcon from '../assets/Maximize.svg';
import minimizeIcon from '../assets/Minimize.svg';
import LanguageSelector from './LanguageSelector';
import ProfileSelector from './ProfileSelector';
import { useLocale } from '../hooks/useLocale';

interface MapControlsProps {
  maxar?: boolean;
  onMaxar?: ()=>void;
  sceneActive?: boolean;
  atmosphereControlRef?: React.Ref<HTMLDivElement>;
  onGlobe?: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onInfoClick?: () => void;
  onToggleFullscreen: () => void;
  isFullscreen: boolean;
  onOpenChartModal?: () => void;
  showChartButton?: boolean;

  // 1:1 for both Sentinel-5 and ADS
  onToggleOneToOne?: () => void;
  oneToOneEnabled?: boolean;
  showOneToOneButton?: boolean;

  // Wind toggles — рендерятся слева от zoom-controls
  windEnabled?: boolean;
  onWindToggle?: () => void;
  darkTheme?: boolean;
  onThemeToggle?: () => void;
}

const MapControls = ({
  sceneActive, onGlobe, maxar, onMaxar, atmosphereControlRef,
  onZoomIn,
  onZoomOut,
  onInfoClick,
  onToggleFullscreen,
  isFullscreen,
  onOpenChartModal,
  showChartButton,

  onToggleOneToOne,
  oneToOneEnabled = false,
  showOneToOneButton = true,

  windEnabled = false,
  onWindToggle,
  darkTheme = false,
  onThemeToggle,
}: MapControlsProps) => {
  const { t } = useLocale();

  const oneToOneLabel =
    (typeof t === 'function' ? t('buttons.oneToOne') : '') || '1:1';

  return (
    <div className="zoom-controls">
      {isFullscreen && (
        <>
          <LanguageSelector />
          <ProfileSelector />
        </>
      )}

      {maxar !== undefined && <button type="button" className="zoom-btn" aria-pressed={maxar} title="Maxar" style={{fontWeight:700,background:maxar?'#4b53c6':undefined}} onClick={onMaxar}>MX</button>}
      {onGlobe && <button type="button" className="zoom-btn" style={{fontWeight:700}} aria-pressed={sceneActive} onClick={onGlobe}>{sceneActive ? "2D" : "3D"}</button>}
      {sceneActive && atmosphereControlRef && <div className="air-control-anchor" ref={atmosphereControlRef} />}
      {/* ✅ 1:1 button */}
      {showOneToOneButton && typeof onToggleOneToOne === 'function' && (
        <button
          className={`map-control-btn one-to-one-btn ${oneToOneEnabled ? 'is-active' : ''}`}
          onClick={onToggleOneToOne}
          aria-label={oneToOneLabel}
          title={oneToOneLabel}
          type="button"
        >
          1:1
        </button>
      )}

      <button className="zoom-btn" onClick={onZoomIn} aria-label={t('buttons.zoomIn')}>
        <img src={plusIcon} alt={t('buttons.zoomIn')} width="20" height="20" />
      </button>

      <button className="zoom-btn" onClick={onZoomOut} aria-label={t('buttons.zoomOut')}>
        <img src={minusIcon} alt={t('buttons.zoomOut')} width="20" height="20" />
      </button>

      <button
        className="map-control-btn"
        title={isFullscreen ? t('buttons.fullscreenExit') : t('buttons.fullscreenEnter')}
        onClick={onToggleFullscreen}
        aria-label={isFullscreen ? t('buttons.fullscreenExit') : t('buttons.fullscreenEnter')}
        type="button"
      >
        <img
          src={isFullscreen ? minimizeIcon : maximizeIcon}
          alt={isFullscreen ? t('buttons.fullscreenExit') : t('buttons.fullscreenEnter')}
          width={24}
          height={24}
        />
      </button>
    </div>
  );
};

export default MapControls;