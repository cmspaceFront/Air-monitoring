import { useState } from 'react';
import { DEFAULT_API_BASE_URL } from '../serviceUrls';

interface WindData {
  u: number[];
  v: number[];
  date?: string;
  hour?: number;
  width?: number;
  height?: number;
  bounds?: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  };
}

interface UseWindAnimationProps {
  viewRef: React.RefObject<__esri.MapView | null>;
  apiBaseUrl?: string;
  enabled?: boolean;
  date?: string;
  hour?: number;
  skipApiRequests?: boolean;
  darkTheme?: boolean;
}

export const useWindAnimation = ({
  viewRef,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  enabled = false,
  date,
  hour,
  skipApiRequests = false,
  darkTheme = false,
}: UseWindAnimationProps) => {
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [availableHours, setAvailableHours] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);

  // Загрузка доступных дат
  const fetchAvailableDates = async (): Promise<string[]> => {
    if (skipApiRequests || !apiBaseUrl) {
      setAvailableDates([]);
      return [];
    }
    try {
      const resp = await fetch(`${apiBaseUrl}/api/available_dates`);
      const data = await resp.json();
      const dates = data.dates || [];
      setAvailableDates(dates);
      return dates;
    } catch (err) {
      return [];
    }
  };

  // Загрузка доступных часов для даты
  const fetchAvailableHours = async (dateStr: string): Promise<number[]> => {
    if (!dateStr) return [];
    if (skipApiRequests || !apiBaseUrl) {
      setAvailableHours([]);
      return [];
    }
    try {
      const resp = await fetch(
        `${apiBaseUrl}/api/available_hours?date=${encodeURIComponent(dateStr)}`
      );
      const data = await resp.json();
      const hours = data.hours || [];
      setAvailableHours(hours);
      return hours;
    } catch (err) {
      return [];
    }
  };

  // Загрузка данных ветра (если понадобится)
  const loadWindData = async (dateStr: string, hourValue: number): Promise<WindData | null> => {
    if (hourValue === undefined) return null;

    setLoading(true);

    try {
      if (!dateStr || skipApiRequests || !apiBaseUrl) {
        return null;
      }
      
      const url = `${apiBaseUrl}/api/wind?date=${encodeURIComponent(dateStr)}&hour=${encodeURIComponent(hourValue)}&bg_type=SO2`;
      const resp = await fetch(url);
      const apiData = await resp.json();

      if (!apiData || !apiData.u || !apiData.v) {
        return null;
      }

      return apiData;
    } catch (err) {
      return null;
    } finally {
      setLoading(false);
    }
  };

  return {
    loading,
    availableDates,
    availableHours,
    fetchAvailableDates,
    fetchAvailableHours,
    loadWindData,
  };
};