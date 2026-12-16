/** @jsx jsx */
import { jsx } from 'jimu-core';
import React from 'react';
import { useLocale } from '../hooks/useLocale';
import type { WindHeight } from '../utils/imageServerWindLoader';
import './WindHeightSwitch.css';

interface WindHeightSwitchProps {
  value: WindHeight;
  onChange: (height: WindHeight) => void;
  /** 'right' — выезжает справа от кнопки ветра, 'left' — слева (обычный режим, справа zoom) */
  side?: 'right' | 'left';
  style?: React.CSSProperties;
}

const OPTIONS: Array<{ value: WindHeight; label: string; title: string }> = [
  { value: '10m', label: 'wind.height10', title: 'wind.height10Title' },
  { value: '100m', label: 'wind.height100', title: 'wind.height100Title' },
];

/** Выбор высоты ветра 10 м / 100 м — всегда активна ровно одна */
const WindHeightSwitch = ({ value, onChange, side = 'right', style }: WindHeightSwitchProps) => {
  const { t } = useLocale();

  return (
    <div
      className={`wind-height-switch wind-height-switch--${side}${value === '100m' ? ' is-second' : ''}`}
      role="radiogroup"
      aria-label={t('wind.heightTitle')}
      style={style}
    >
      {OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          className={`wind-height-option${value === opt.value ? ' active' : ''}`}
          title={t(opt.title)}
          onClick={(e) => {
            // внутри <label> переключателя ветра клик не должен его выключать
            e.preventDefault();
            e.stopPropagation();
            if (opt.value !== value) onChange(opt.value);
          }}
        >
          {t(opt.label)}
        </button>
      ))}
    </div>
  );
};

export default WindHeightSwitch;
