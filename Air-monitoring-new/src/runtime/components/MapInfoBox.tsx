/** @jsx jsx */
import { jsx } from 'jimu-core';
import { useEffect, useRef } from 'react';
import { MapInfo } from '../types';

interface MapInfoBoxProps {
  info: MapInfo | null;
  loading?: boolean;
  statusText?: string;
  selectedRegion?: string;
}

const MapInfoBox = ({ info, loading = false, statusText, selectedRegion }: MapInfoBoxProps) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const prevDataKey = useRef<string>('');

  // Toggle .data-updated class on data change to trigger fadeInUp animation
  useEffect(() => {
    if (!info) return;
    const key = `${info.region}|${info.date}|${info.value}`;
    if (prevDataKey.current && prevDataKey.current !== key && boxRef.current) {
      boxRef.current.classList.add('data-updated');
      const timer = setTimeout(() => {
        boxRef.current?.classList.remove('data-updated');
      }, 400);
      return () => clearTimeout(timer);
    }
    prevDataKey.current = key;
  }, [info?.region, info?.date, info?.value]);

  // Скрываем блок, если регион не выбран
  if (selectedRegion === 'all') {
    return null;
  }

  if (loading) {
    return (
      <div className="map-info-box">
        <div className="info-line info-region skeleton-text skeleton-region"></div>
        <div className="info-line info-date skeleton-text skeleton-date"></div>
        <div className="info-value skeleton-text skeleton-value"></div>
      </div>
    );
  }

  if (!info) return null;

  return (
    <div className="map-info-box" ref={boxRef}>
      <div className="info-line info-region">{info.region}</div>
      {info.date && <div className="info-line info-date">({info.date})</div>}
      <div className="info-value" title={statusText}>{info.value}</div>
    </div>
  );
};

export default MapInfoBox;








