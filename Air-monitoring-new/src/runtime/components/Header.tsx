/** @jsx jsx */
import { jsx } from 'jimu-core';
import Dropdowns from './Dropdowns';
import DatePicker from './DatePicker';
import LanguageSelector from './LanguageSelector';
import ProfileSelector from './ProfileSelector';
import { useLocale } from '../hooks/useLocale';
import { GAS_COLORS } from '../constants';
import sphereImage from '../assets/Sphere Image.svg';
import './Header.css';

interface HeaderProps {
  sceneActive?: boolean;
  selectedParameter: string;
  selectedRegion: string;
  selectedCountry?: string;
  selectedDate: string;
  availableDates?: string[];
  onParameterChange: (value: string) => void;
  onRegionChange: (value: string) => void;
  onCountryChange?: (value: string) => void;
  onDateChange: (value: string) => void;
  satelliteType?: 'all' | 'type2';
  methaneMode?: boolean;
  onMethaneModeChange?: (active: boolean) => void;
  lockedRegion?: string | null;
}

const Header = ({
  sceneActive = false,
  selectedParameter,
  selectedRegion,
  selectedCountry = 'uz',
  selectedDate,
  availableDates = [],
  onParameterChange,
  onRegionChange,
  onCountryChange,
  onDateChange,
  satelliteType = 'all',
  methaneMode = false,
  onMethaneModeChange,
  lockedRegion = null,
}: HeaderProps) => {
  const { t } = useLocale();
  
  // Получаем базовый цвет для выбранного параметра
  const parameterBaseColor = GAS_COLORS[selectedParameter] || GAS_COLORS['CO'];

  return (
    <div className="widget-header">
      <img src={sphereImage} alt="" className="widget-title-background" />
      <div className="widget-title-wrapper">
        <h1 className="widget-title">{t('title')}{sceneActive && <span className="air-beta">3D BETA</span>}</h1>
      </div>
      <div className="header-right-section">
        <DatePicker
          selectedDate={selectedDate}
          onDateChange={onDateChange}
          availableDates={availableDates}
        />
        <Dropdowns
          selectedParameter={selectedParameter}
          selectedRegion={selectedRegion}
          selectedCountry={selectedCountry}
          onParameterChange={onParameterChange}
          onRegionChange={onRegionChange}
          onCountryChange={onCountryChange}
          satelliteType={satelliteType}
          methaneMode={methaneMode}
          onMethaneModeChange={onMethaneModeChange}
          lockedRegion={lockedRegion}
        />
        <LanguageSelector selectedColor={parameterBaseColor} />
        <ProfileSelector />
      </div>
    </div>
  );
};

export default Header;








