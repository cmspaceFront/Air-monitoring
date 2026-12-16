/** @jsx jsx */
import React, { useState, useEffect, useRef } from 'react';
import { jsx } from 'jimu-core';
import { useLocale } from '../hooks/useLocale';
import DownloadForm, { DownloadFormData } from './DownloadForm';
import regionsData from '../regions.json';
import { normalizeDownloadApiBase } from '../utils/performWordDownload';
import './DownloadModal.css';

export interface DownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiBaseUrl?: string;
  selectedParameter?: string;
  selectedCountry?: string;
  selectedRegion?: string;
  /** Called after modal closes; parent runs download + UI (toast, button state). */
  onWordDownloadRequest: (data: DownloadFormData) => void;
}

interface LastDateResponse {
  lastdate: string;
}

/** Returns the first region SOATO code for a country, or the hint if it belongs there */
function getFirstRegionForCountry(country: string, hint?: string): string {
  const regions = regionsData.filter(r => r.countryId === country);
  if (hint && hint !== 'all' && hint !== '0' && regions.some(r => r.region_soato === hint)) {
    return hint;
  }
  return regions[0]?.region_soato ?? '';
}

const DownloadModal: React.FC<DownloadModalProps> = ({
  isOpen,
  onClose,
  apiBaseUrl,
  selectedParameter,
  selectedCountry = 'uz',
  selectedRegion,
  onWordDownloadRequest,
}) => {
  const { t } = useLocale();
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [currentSelectedGases, setCurrentSelectedGases] = useState<string[]>([]);
  const [currentSelectedRegion, setCurrentSelectedRegion] = useState<string>(() =>
    getFirstRegionForCountry(selectedCountry, selectedRegion)
  );
  const prevGasesRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen && currentSelectedGases.length === 0 && selectedParameter) {
      setCurrentSelectedGases([selectedParameter]);
    }
  }, [isOpen, selectedParameter]);

  useEffect(() => {
    if (!isOpen) {
      setLastDate(null);
      setCurrentSelectedGases([]);
      setCurrentSelectedRegion(getFirstRegionForCountry(selectedCountry, selectedRegion));
      prevGasesRef.current = null;
      return;
    }
    setCurrentSelectedRegion(getFirstRegionForCountry(selectedCountry, selectedRegion));
  }, [isOpen, selectedCountry, selectedRegion]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const gasesForRequest = currentSelectedGases.length > 0
      ? currentSelectedGases
      : selectedParameter ? [selectedParameter] : ['CO'];

    const gasesString = gasesForRequest.join(',');

    if (prevGasesRef.current === gasesString) {
      return;
    }

    prevGasesRef.current = gasesString;

    const loadLastDate = async () => {
      const baseUrl = normalizeDownloadApiBase(apiBaseUrl);

      try {
        const url = new URL(`${baseUrl}/api/lastdate`);
        url.searchParams.append('gas', gasesString);

        const headers: HeadersInit = {
          accept: 'application/json',
        };

        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data: LastDateResponse = await response.json();

        if (data && data.lastdate) {
          setLastDate(data.lastdate);
        } else {
          setLastDate(null);
        }
      } catch {
        setLastDate(null);
      }
    };

    loadLastDate();
  }, [isOpen, apiBaseUrl, selectedParameter, currentSelectedGases]);

  if (!isOpen) return null;

  const handleSubmit = (data: DownloadFormData) => {
    onClose();
    onWordDownloadRequest(data);
  };

  const handleCancel = () => {
    onClose();
  };

  return (
    <div
      className="download-modal-overlay"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="download-modal-content"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          className="download-modal-close"
          onClick={onClose}
          aria-label={t('buttons.close')}
          title={t('buttons.close')}
        >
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
        <div className="download-modal-body">
          <p className="download-modal-description">
            {t('download.description')}
          </p>
          <DownloadForm
            onCancel={handleCancel}
            onSubmit={handleSubmit}
            lastDate={lastDate}
            selectedParameter={selectedParameter}
            selectedCountry={selectedCountry}
            initialRegion={selectedRegion}
            onGasesChange={setCurrentSelectedGases}
            onRegionChange={setCurrentSelectedRegion}
          />
        </div>
      </div>
    </div>
  );
};

export default DownloadModal;
