/** @jsx jsx */
import React, { useState, useCallback, useMemo, useRef } from 'react';
import { jsx } from 'jimu-core';
import { useLocale } from '../hooks/useLocale';
import { PARAMETERS } from '../constants';
import regionsData from '../regions.json';
import countriesData from '../countries.json';
import DatePicker from './DatePicker';
import CustomDropdown from './CustomDropdown';
import './DownloadForm.css';

interface DownloadFormProps {
  onCancel: () => void;
  onSubmit: (data: DownloadFormData) => void;
  lastDate?: string | null;
  selectedParameter?: string;
  /** Country pre-selected in the widget header */
  selectedCountry?: string;
  /** Region pre-selected in the widget header */
  initialRegion?: string;
  onGasesChange?: (gases: string[]) => void;
  onRegionChange?: (region: string) => void;
}

export interface DownloadFormData {
  selectedGases: string[];
  selectedDate: string;
  selectedPeriod: number; // 7, 15, or 30 days
  selectedCountry: string;
  selectedRegion: string;
}

/**
 * Returns the best default region SOATO code for a country.
 * Keeps `hint` if it actually belongs to that country; otherwise returns the first region.
 */
function getDefaultRegion(country: string, hint?: string): string {
  const regions = regionsData.filter(r => r.countryId === country);
  if (hint && hint !== 'all' && hint !== '0') {
    if (regions.some(r => r.region_soato === hint)) return hint;
  }
  return regions[0]?.region_soato ?? '';
}

const getTodayDate = (): string => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const DownloadForm = ({
  onCancel,
  onSubmit,
  lastDate,
  selectedParameter,
  selectedCountry: initialCountry = 'uz',
  initialRegion,
  onGasesChange,
  onRegionChange,
}: DownloadFormProps) => {
  const { t, locale } = useLocale();

  const [selectedCountry, setSelectedCountry] = useState<string>(initialCountry);
  const [selectedGases, setSelectedGases] = useState<string[]>(() =>
    selectedParameter ? [selectedParameter] : []
  );
  const [selectedDate, setSelectedDate] = useState(() => lastDate || getTodayDate());
  const lastDateInitRef = useRef(false);
  const [selectedPeriod, setSelectedPeriod] = useState<number>(7);
  const [selectedRegion, setSelectedRegion] = useState<string>(() =>
    getDefaultRegion(initialCountry, initialRegion)
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Set selectedDate to lastDate once when it arrives async (e.g. fetched after mount)
  React.useEffect(() => {
    if (lastDate && !lastDateInitRef.current) {
      lastDateInitRef.current = true;
      setSelectedDate(lastDate);
    }
  }, [lastDate]);

  // Sync country and region when the parent widget changes its selection
  React.useEffect(() => {
    setSelectedCountry(initialCountry);
    setSelectedRegion(prev => {
      const regions = regionsData.filter(r => r.countryId === initialCountry);
      // Keep current region if it already belongs to the new country
      if (prev && regions.some(r => r.region_soato === prev)) return prev;
      return getDefaultRegion(initialCountry, initialRegion);
    });
  }, [initialCountry, initialRegion]);

  // Regions filtered to the currently selected country
  const regionsForCountry = useMemo(
    () => regionsData.filter(r => r.countryId === selectedCountry),
    [selectedCountry]
  );

  // Name helpers — recreated only when locale changes so memoized options stay in sync
  const getRegionName = useCallback(
    (region: any): string => region[locale] || region['ru'] || region['en'] || '',
    [locale]
  );

  const getCountryName = useCallback(
    (country: any): string => country[locale] || country['ru'] || country['en'] || '',
    [locale]
  );

  // Memoized options — recompute when locale changes (getCountryName / getRegionName change)
  const countryOptions = useMemo(
    () => countriesData.map(c => ({ value: c.code, label: getCountryName(c) })),
    [getCountryName]
  );

  const regionOptions = useMemo(
    () => regionsForCountry.map(r => ({ value: r.region_soato, label: getRegionName(r) })),
    [regionsForCountry, getRegionName]
  );

  // When the user switches country inside the form, reset to the first region of that country
  const handleCountryChange = (country: string) => {
    setSelectedCountry(country);
    // Pass current selectedRegion as hint — if it happens to belong to the new country, keep it
    const nextRegion = getDefaultRegion(country, selectedRegion);
    setSelectedRegion(nextRegion);
    if (onRegionChange) onRegionChange(nextRegion);
  };

  const handleGasChange = (gasValue: string) => {
    setSelectedGases(prev => {
      const newGases = prev.includes(gasValue)
        ? prev.filter(g => g !== gasValue)
        : [...prev, gasValue];
      if (onGasesChange) onGasesChange(newGases);
      return newGases;
    });
  };

  const handleRegionChange = (region: string) => {
    setSelectedRegion(region);
    if (onRegionChange) onRegionChange(region);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const nativeEvent = e.nativeEvent as any;
    const submitter = nativeEvent.submitter as HTMLElement | null;
    if (submitter) {
      const isSubmitButton =
        submitter.classList.contains('download-form-button-submit') ||
        !!submitter.closest('.download-form-button-submit');
      if (!isSubmitButton) return;
    }

    if (isSubmitting || selectedGases.length === 0) return;

    setIsSubmitting(true);
    try {
      onSubmit({ selectedGases, selectedDate, selectedPeriod, selectedCountry, selectedRegion });
    } finally {
      setTimeout(() => setIsSubmitting(false), 1000);
    }
  };

  return (
    <form
      className="download-form"
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          const target = e.target as HTMLElement;
          if (target.tagName !== 'BUTTON' || !target.classList.contains('download-form-button-submit')) {
            e.preventDefault();
            e.stopPropagation();
          }
        }
      }}
    >
      {/* Gas selection */}
      <div className="download-form-section">
        <label className="download-form-label">{t('download.selectGases')}</label>
        <div className="download-gases-grid">
          {PARAMETERS.map((gas, index) => (
            <label
              key={gas.value}
              className={`download-gas-checkbox ${index === PARAMETERS.length - 1 ? 'download-gas-checkbox-full-width' : ''}`}
            >
              <input
                type="checkbox"
                checked={selectedGases.includes(gas.value)}
                onChange={() => handleGasChange(gas.value)}
              />
              <span className="download-gas-label">
                {t(`parameters.${gas.value}`)} ({gas.formula})
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Country, Region, Date — three columns */}
      <div className="download-form-row download-form-row-three">
        <div className="download-form-section download-form-section-third">
          <label className="download-form-label">{t('download.selectCountry')}</label>
          <div className="download-region-dropdown-wrapper">
            <CustomDropdown
              value={selectedCountry}
              options={countryOptions}
              onChange={handleCountryChange}
              placeholder={t('download.selectCountry')}
            />
          </div>
        </div>

        <div className="download-form-section download-form-section-third">
          <label className="download-form-label">{t('download.selectRegion')}</label>
          <div className="download-region-dropdown-wrapper">
            <CustomDropdown
              value={selectedRegion}
              options={regionOptions}
              onChange={handleRegionChange}
              placeholder={t('download.selectRegion')}
            />
          </div>
        </div>

        <div className="download-form-section download-form-section-third">
          <label className="download-form-label">{t('download.selectDate')}</label>
          <div
            className="download-date-picker-wrapper"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <DatePicker
              selectedDate={selectedDate}
              onDateChange={setSelectedDate}
              lastDate={lastDate}
              hideDataIndicators={false}
            />
          </div>
        </div>
      </div>

      {/* Period */}
      <div className="download-form-section">
        <label className="download-form-label">{t('download.selectPeriod')}</label>
        <div className="download-period-options">
          {([7, 15, 30] as const).map(days => (
            <label key={days} className="download-period-option">
              <input
                type="radio"
                name="period"
                value={String(days)}
                checked={selectedPeriod === days}
                onChange={() => setSelectedPeriod(days)}
              />
              <span>{t(`download.period${days}Days`)}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Actions */}
      <div className="download-form-actions">
        <button
          type="button"
          onClick={onCancel}
          className="download-form-button download-form-button-cancel"
        >
          {t('buttons.cancel')}
        </button>
        <button
          type="submit"
          className="download-form-button download-form-button-submit"
          disabled={selectedGases.length === 0}
          onClick={(e) => e.stopPropagation()}
        >
          {t('buttons.submit')}
        </button>
      </div>
    </form>
  );
};

export default DownloadForm;
