/** @jsx jsx */
import { jsx } from 'jimu-core';
import { useEffect, useState } from 'react';
import { useLocale } from '../hooks/useLocale';
import './NoDataPopup.css';

interface NoDataPopupProps {
  show: boolean;
  message?: string;
  onDismiss?: () => void;
  variant?: 'center' | 'compact' | 'row';
}

/**
 * Красивый popup для отображения сообщения о отсутствии данных
 * с поддержкой различных вариантов отображения
 */
const NoDataPopup = ({
  show,
  message = 'Нет данных для этого района',
  onDismiss,
  variant = 'center',
}: NoDataPopupProps) => {
  const { t } = useLocale();
  const [isVisible, setIsVisible] = useState(show);

  // Управление видимостью
  useEffect(() => {
    setIsVisible(show);
  }, [show]);

  const handleClose = () => {
    setIsVisible(false);
    onDismiss?.();
  };

  const popupClass = [
    'nodata-popup',
    isVisible ? 'visible' : 'hidden',
    variant === 'compact' && 'nodata-popup--compact',
    variant === 'row' && 'nodata-popup--row',
  ].filter(Boolean).join(' ');

  if (!show) return null;

  return (
    <div>
      {/* Backdrop только для центрального варианта */}
      {variant === 'center' && (
        <div 
          className={`nodata-popup-backdrop ${isVisible ? 'visible' : ''}`}
          aria-hidden={!isVisible}
        />
      )}
      
      {/* Основной popup */}
      <div 
        className={popupClass}
        role="alert"
        aria-live="polite"
        aria-hidden={!isVisible}
      >
        {/* Кнопка закрытия */}
        <button
          className="nodata-popup-close"
          onClick={handleClose}
          aria-label={t('buttons.close')}
          title={t('buttons.close')}
          type="button"
        >
          <svg 
            viewBox="0 0 24 24" 
            width="16" 
            height="16" 
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>

        {/* Иконка */}
        <div className="nodata-popup-icon">
          <svg 
            viewBox="0 0 24 24" 
            width="20" 
            height="20" 
            fill="currentColor"
          >
            {/* Иконка информации */}
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
          </svg>
        </div>

        {/* Текст сообщения */}
        <div className="nodata-popup-content">
          <p className="nodata-popup-message">{message}</p>
        </div>
      </div>
    </div>
  );
};

export default NoDataPopup;