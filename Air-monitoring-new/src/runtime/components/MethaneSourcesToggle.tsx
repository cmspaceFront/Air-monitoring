/** @jsx jsx */
import { jsx } from 'jimu-core';
import React from 'react';
import { useLocale } from '../hooks/useLocale';

interface MethaneSourcesToggleProps {
  active: boolean;
  onChange: (active: boolean) => void;
}

const MethaneSourcesToggle = ({ active, onChange }: MethaneSourcesToggleProps) => {
  const { t } = useLocale();

  return (
    <button
      className={`wind-toggle-button methane-sources-toggle-btn ${active ? 'active' : ''}`}
      onClick={() => onChange(!active)}
      title={active ? t('methane.toggleOff') : t('methane.toggleOn')}
      aria-label={active ? t('methane.toggleOff') : t('methane.toggleOn')}
      aria-pressed={active}
      type="button"
    >
      {/* Иконка CH4 — молекула метана */}
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="2.5" fill="currentColor" />
        <line x1="12" y1="9.5" x2="12" y2="4"   stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="12" y1="14.5" x2="12" y2="20"  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="9.5" y1="12" x2="4" y2="12"   stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="14.5" y1="12" x2="20" y2="12"  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="12" cy="3"  r="1.5" fill="currentColor" opacity="0.6" />
        <circle cx="12" cy="21" r="1.5" fill="currentColor" opacity="0.6" />
        <circle cx="3"  cy="12" r="1.5" fill="currentColor" opacity="0.6" />
        <circle cx="21" cy="12" r="1.5" fill="currentColor" opacity="0.6" />
      </svg>
    </button>
  );
};

export default MethaneSourcesToggle;
