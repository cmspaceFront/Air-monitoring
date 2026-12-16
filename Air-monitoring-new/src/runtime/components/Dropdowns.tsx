/** @jsx jsx */
import { jsx } from 'jimu-core';
import { useEffect, useMemo } from 'react';
import { PARAMETERS, GAS_COLORS } from '../constants';
import { useLocale } from '../hooks/useLocale';
import CustomDropdown from './CustomDropdown';
import { AtomIcon, MapPinIcon } from './Icons';
import MethaneSourcesToggle from './MethaneSourcesToggle';
import regionsData from '../regions.json';
import countriesData from '../countries.json';
import './Dropdowns.css';

interface DropdownsProps {
  selectedParameter: string;
  selectedRegion: string;
  selectedCountry?: string;
  onParameterChange: (value: string) => void;
  onRegionChange: (value: string) => void;
  onCountryChange?: (value: string) => void;
  satelliteType?: 'all' | 'type2';
  methaneMode?: boolean;
  onMethaneModeChange?: (active: boolean) => void;
  /** When set, region/country dropdowns are disabled and cannot be changed */
  lockedRegion?: string | null;
}

const Dropdowns = ({
  selectedParameter,
  selectedRegion,
  selectedCountry = 'uz',
  onParameterChange,
  onRegionChange,
  onCountryChange,
  satelliteType = 'all',
  methaneMode = false,
  onMethaneModeChange,
  lockedRegion = null,
}: DropdownsProps) => {
  const { t, locale } = useLocale();
  
  // Получаем базовый цвет для выбранного параметра
  const parameterBaseColor = GAS_COLORS[selectedParameter] || GAS_COLORS['CO'];

  // Фильтруем параметры: при выборе ADS (type2) исключаем CH4 и AERAI
  const filteredParameters = useMemo(() => {
    return satelliteType === 'type2' 
      ? PARAMETERS.filter(param => param.value !== 'CH4' && param.value !== 'AERAI')
      : PARAMETERS;
  }, [satelliteType]);

  // Автоматически переключаем параметр, если выбранный недоступен при переключении спутника
  useEffect(() => {
    // Пользователь явно снял выбор газа — не переключаем автоматически
    if (!selectedParameter) return;
    // Проверяем, доступен ли выбранный параметр для текущего типа спутника
    const isSelectedParameterAvailable = filteredParameters.some(param => param.value === selectedParameter);

    // Если параметр недоступен и есть доступные параметры, переключаем на первый доступный
    if (!isSelectedParameterAvailable && filteredParameters.length > 0) {
      // Переключаем на первый доступный параметр (обычно CO)
      const firstAvailableParameter = filteredParameters[0].value;
      if (firstAvailableParameter !== selectedParameter) {
        onParameterChange(firstAvailableParameter);
      }
    }
  }, [satelliteType, selectedParameter, filteredParameters, onParameterChange]);

  // Prepare options for custom dropdowns
  const parameterOptions = filteredParameters.map(param => ({
    value: param.value,
    label: `${t(`parameters.${param.value}`)} (${param.formula})`,
    icon: <AtomIcon />
  }));

  // Страны (государства)
  const countryOptions = useMemo(() => 
    countriesData.map(country => ({
      value: country.code,
      label: country[locale as 'uz-Cyrl' | 'uz-Latn' | 'ru' | 'en'] || country.ru,
      icon: <MapPinIcon />
    })),
    [locale]
  );

  // Регионы только для выбранной страны
  const regionOptions = useMemo(() => [
    {
      value: 'all',
      label: t('allRegions'),
      icon: <MapPinIcon />
    },
    ...regionsData
      .filter(region => region.countryId === selectedCountry)
      .map(region => ({
        value: region.region_soato,
        label: region[locale as 'uz-Cyrl' | 'uz-Latn' | 'ru' | 'en'] || region.ru,
        icon: <MapPinIcon />
      }))
  ], [selectedCountry, locale, t]);

  // Wrapper handlers with logging
  const handleParameterChange = (value: string) => {
    onParameterChange(value);
  };

  const handleRegionChange = (value: string) => {
    onRegionChange(value);
  };

  // Get tooltip text for selected parameter
  // Use the same approach as InfoModal
  const parameterTooltipText = t(`parameters.${selectedParameter}.description`) || '';

  return (
    <div className="header-dropdowns">
      {/* Gas dropdown + EMIT toggle: взаимно эксклюзивные */}
      <div className="header-gas-mode-group">
        {/* Parameter Dropdown — заблокирован когда methane mode активен */}
        <div style={{ opacity: methaneMode ? 0.45 : 1, pointerEvents: methaneMode ? 'none' : 'auto', transition: 'opacity 0.2s' }}>
          <CustomDropdown
            value={selectedParameter}
            options={parameterOptions}
            onChange={handleParameterChange}
            icon={<AtomIcon />}
            selectedColor={methaneMode ? 'rgba(255,255,255,0.3)' : parameterBaseColor}
            tooltipText=""
            allowDeselect={true}
          />
        </div>
        {/* EMIT toggle — dimmed когда methane mode не активен */}
        {onMethaneModeChange && (
          <div style={{ opacity: methaneMode ? 1 : 0.45, transition: 'opacity 0.2s' }}>
            <MethaneSourcesToggle
              active={methaneMode}
              onChange={onMethaneModeChange}
            />
          </div>
        )}
      </div>

      {/* Country (State) Dropdown */}
      {onCountryChange && (
        <div style={lockedRegion ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
          <CustomDropdown
            value={selectedCountry}
            options={countryOptions}
            onChange={onCountryChange}
            icon={<MapPinIcon />}
            selectedColor="#4A90E2"
            placeholder={t('selectCountry') || 'Select Country'}
          />
        </div>
      )}

      {/* Region Dropdown */}
      <div style={lockedRegion ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
        <CustomDropdown
          value={selectedRegion}
          options={regionOptions}
          onChange={handleRegionChange}
          icon={<MapPinIcon />}
          selectedColor={parameterBaseColor}
        />
      </div>
    </div>
  );
};

export default Dropdowns;

