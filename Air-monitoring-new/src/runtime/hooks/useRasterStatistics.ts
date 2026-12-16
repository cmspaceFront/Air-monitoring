import { useEffect, useState, useRef } from 'react';
import { getRasterStatistics, getRasterName } from '../utils/imageServerGasLoader';

interface UseRasterStatisticsProps {
  imageServerUrl?: string;
  parameter?: string;
  date?: string;
  region?: string;
  /** Если false — тяжёлые identify/stats не запускаются (легенда уже есть из API) */
  enabled?: boolean;
}

export const useRasterStatistics = ({
  imageServerUrl,
  parameter,
  date,
  region,
  enabled = true
}: UseRasterStatisticsProps) => {
  const [minValue, setMinValue] = useState<number | null>(null);
  const [maxValue, setMaxValue] = useState<number | null>(null);
  const [uniqueValues] = useState<number[] | null>(null);
  const [hasNoData, setHasNoData] = useState(false);
  const [loading, setLoading] = useState(false);
  const prevParamsRef = useRef<{
    imageServerUrl?: string;
    parameter?: string;
    date?: string;
    enabled?: boolean;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled || !imageServerUrl || !parameter || !date) {
      setMinValue(null);
      setMaxValue(null);
      setHasNoData(false);
      setLoading(false);
      prevParamsRef.current = { imageServerUrl, parameter, date, enabled };
      abortRef.current?.abort();
      return;
    }

    const currentParams = { imageServerUrl, parameter, date, enabled };
    const prevParams = prevParamsRef.current;

    if (
      prevParams &&
      prevParams.imageServerUrl === currentParams.imageServerUrl &&
      prevParams.parameter === currentParams.parameter &&
      prevParams.date === currentParams.date &&
      prevParams.enabled === currentParams.enabled
    ) {
      return;
    }

    prevParamsRef.current = currentParams;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    const loadStatistics = async () => {
      setLoading(true);

      try {
        const rasterName = await getRasterName(imageServerUrl, parameter, date);
        if (ac.signal.aborted) return;

        if (!rasterName) {
          setMinValue(null);
          setMaxValue(null);
          setHasNoData(false);
          return;
        }

        // uniqueValues намеренно не грузим — MapLegend их не использует, а сетка identify
        // конкурирует с тайлами ImageryLayer при смене газа
        const statistics = await getRasterStatistics(imageServerUrl, rasterName, region, ac.signal);
        if (ac.signal.aborted) return;

        if (statistics) {
          setMinValue(statistics.min);
          setMaxValue(statistics.max);
          setHasNoData(false);
        } else {
          setMinValue(null);
          setMaxValue(null);
          setHasNoData(false);
        }
      } catch {
        if (!ac.signal.aborted) {
          setMinValue(null);
          setMaxValue(null);
          setHasNoData(false);
        }
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    };

    loadStatistics();
    return () => {
      ac.abort();
    };
  }, [imageServerUrl, parameter, date, region, enabled]);

  return { minValue, maxValue, uniqueValues, hasNoData, loading };
};
