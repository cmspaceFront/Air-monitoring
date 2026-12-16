/** @jsx jsx */
import React from 'react';
import { jsx } from 'jimu-core';
import { useLocale } from '../hooks/useLocale';
import { PARAMETERS } from '../constants';
import windInfoData from '../windInfo.json';
import './InfoModal.css';

interface InfoModalProps {
  parameter: string; // CO, CH4, NO2, SO2, HCHO, O3, AERAI
  isOpen: boolean;
  onClose: () => void;
  satelliteType?: 'all' | 'type2';
  /** Ветер включён — показываем справку о ветре (ERA5 / NOAA GFS) вместо газа */
  windEnabled?: boolean;
}

/** Языки виджета → ключи windInfo.json */
const WIND_INFO_LANG: Record<string, keyof typeof windInfoData> = {
  ru: 'ru',
  en: 'en',
  'uz-Latn': 'uz',
  'uz-Cyrl': 'cyrl',
};

// Функция для преобразования текста с ссылками в JSX элементы
const renderDescriptionWithLinks = (text: string) => {
  if (!text) return null;
  
  // Регулярное выражение для поиска URL
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);
  
  return parts.map((part, index) => {
    if (urlRegex.test(part)) {
      return (
        <a
          key={index}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="info-modal-link"
        >
          {part}
        </a>
      );
    }
    return <span key={index}>{part}</span>;
  });
};

const InfoModal = ({ parameter, isOpen, onClose, satelliteType = 'all', windEnabled = false }: InfoModalProps) => {
  const { t, locale } = useLocale();

  if (!isOpen) return null;

  const closeButton = (
    <button className="info-modal-close" onClick={onClose} aria-label={t('buttons.close')} title={t('buttons.close')}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path
          d="M15 5L5 15M5 5L15 15"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );

  if (windEnabled) {
    const windInfo = windInfoData[WIND_INFO_LANG[locale] ?? 'ru'];
    return (
      <div className="info-modal-overlay">
        <div className="info-modal-content">
          {closeButton}
          <div className="info-modal-body">
            <h3 className="info-modal-title">{windInfo.title}</h3>
            <h4 className="info-modal-subtitle">ERA5</h4>
            <div className="info-modal-description">{windInfo.info_era5}</div>
            <h4 className="info-modal-subtitle">NOAA GFS</h4>
            <div className="info-modal-description">{windInfo.info_noaa}</div>
            <h4 className="info-modal-subtitle">{t('info.sources')}</h4>
            <div className="info-modal-sources">
              {windInfo.sources.map((url) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="info-modal-link">
                  {url}
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Газ не выбран — показываем подсказку
  if (!parameter) {
    return (
      <div className="info-modal-overlay">
        <div className="info-modal-content">
          {closeButton}
          <div className="info-modal-body">
            <h3 className="info-modal-title">{t('selectGas')}</h3>
            <div className="info-modal-description" style={{ whiteSpace: 'pre-line' }}>
              {t('info.noGasSelectedDescription')}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const parameterName = t(`parameters.${parameter}`) || parameter;
  const paramInfo = PARAMETERS.find(p => p.value === parameter);
  const formula = paramInfo?.formula || parameter;

  // Получаем описание в зависимости от типа спутника (descriptionS5 для Sentinel 5P, descriptionADS для ADS)
  const descriptionKey = satelliteType === 'type2'
    ? `parameters.${parameter}.descriptionADS`
    : `parameters.${parameter}.descriptionS5`;
  let description = t(descriptionKey);
  // Если ключ отсутствует, t() возвращает сам ключ — тогда используем общее описание
  if (!description || description === descriptionKey) {
    description = t(`parameters.${parameter}.description`) || '';
  }

  return (
    <div className="info-modal-overlay">
      <div className="info-modal-content">
        {closeButton}
        <div className="info-modal-body">
          <h3 className="info-modal-title">
            {parameterName} ({formula})
          </h3>
          <div className="info-modal-description" style={{ whiteSpace: 'pre-line' }}>
            {renderDescriptionWithLinks(description)}
          </div>
        </div>
      </div>
    </div>
  );
};

export default InfoModal;

