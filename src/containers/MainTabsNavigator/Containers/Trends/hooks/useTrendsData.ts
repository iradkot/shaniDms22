// /Trends/hooks/useTrendsData.ts

import {useState, useEffect, useMemo, useRef} from 'react';
import {differenceInCalendarDays} from 'date-fns';
import type {BgSample} from 'app/types/day_bgs.types';
import {fetchBgDataForDateRange} from 'app/api/apiRequests';
import {calculateTrendsMetrics} from '../utils/trendsCalculations';
import {
  loadingSteps,
  CHUNK_SIZE,
  WARNING_TIME,
  MAX_LOADING_TIME,
} from '../Trends.constants';
import {isE2E} from 'app/utils/e2e';
import {makeE2EBgSamplesForRange} from 'app/utils/e2eFixtures';
import {buildDateRangeChunks, type DateRange} from '../utils/comparisonRanges';

interface UseTrendsDataProps extends DateRange {
  rangeDays: number;
}

export const fetchTrendsRange = async (
  range: DateRange,
  isCurrent: () => boolean,
  onProgress?: (samples: BgSample[], days: number) => void,
): Promise<BgSample[] | undefined> => {
  let samples: BgSample[] = [];
  for (const chunk of buildDateRangeChunks(range, CHUNK_SIZE)) {
    if (!isCurrent()) return undefined;
    const data = isE2E
      ? makeE2EBgSamplesForRange(chunk.start, chunk.end)
      : await fetchBgDataForDateRange(chunk.start, chunk.end);
    // Native requests can finish after cancellation or a range change.
    if (!isCurrent()) return undefined;
    samples = samples.concat(data);
    onProgress?.(samples, differenceInCalendarDays(chunk.end, range.start) + 1);
  }
  return samples;
};

export function useTrendsData({rangeDays, start, end}: UseTrendsDataProps) {
  const [bgData, setBgData] = useState<BgSample[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [daysFetched, setDaysFetched] = useState(0);
  const [fetchCancelled, setFetchCancelled] = useState(false);

  const requestId = useRef(0);

  // For rotating "fetching" messages
  const [loadingStepIndex, setLoadingStepIndex] = useState(0);
  const loadingStartTime = useRef<number | null>(null);

  useEffect(() => {
    const id = ++requestId.current;
    const isCurrent = () => id === requestId.current;
    setIsLoading(true);
    setFetchError(null);
    setBgData([]);
    setDaysFetched(0);
    setFetchCancelled(false);
    loadingStartTime.current = Date.now();

    fetchTrendsRange({start, end}, isCurrent, (samples, days) => {
      setBgData(samples);
      setDaysFetched(Math.min(days, rangeDays));
    })
      .catch((error: unknown) => {
        if (isCurrent()) {
          setFetchError(
            error instanceof Error && error.message
              ? error.message
              : 'Failed to fetch data',
          );
        }
      })
      .finally(() => {
        if (isCurrent()) setIsLoading(false);
      });
    return () => {
      requestId.current += 1;
    };
  }, [rangeDays, start, end]);

  // Rotate the loading step index
  useEffect(() => {
    if (isLoading) {
      const interval = setInterval(() => {
        setLoadingStepIndex(prev => (prev + 1) % loadingSteps.length);
      }, 2000);
      return () => clearInterval(interval);
    } else {
      setLoadingStepIndex(0);
    }
  }, [isLoading]);

  // Cancel button
  const cancelFetch = () => {
    requestId.current += 1;
    setFetchCancelled(true);
    setIsLoading(false);
  };

  // Some computed states
  const loadingTime = loadingStartTime.current
    ? Date.now() - loadingStartTime.current
    : 0;
  const showLongWaitWarning =
    isLoading &&
    !fetchCancelled &&
    !fetchError &&
    loadingTime > WARNING_TIME &&
    loadingTime < MAX_LOADING_TIME;
  const showMaxWaitReached =
    isLoading &&
    !fetchCancelled &&
    !fetchError &&
    loadingTime >= MAX_LOADING_TIME;

  const finalMetrics = useMemo(() => calculateTrendsMetrics(bgData), [bgData]);

  return {
    bgData,
    isLoading,
    fetchError,
    daysFetched,
    fetchCancelled,
    loadingStepIndex,
    cancelFetch,
    showLongWaitWarning,
    showMaxWaitReached,
    finalMetrics,
  };
}
