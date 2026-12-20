import {useEffect, useMemo, useState} from 'react';
import {
  buildDayGraph,
  moveLocalDays,
  type DayGraphModel,
  type DayGraphDataSource,
} from '../../../modules/dayGraph';
import {hour, timeline} from './timeline';

interface History {
  source: DayGraphDataSource;
  start: number;
  days: DayGraphModel[];
  pending: boolean;
  partial: boolean;
}
export function useHistory(
  source: DayGraphDataSource,
  model: DayGraphModel,
  limit: number,
  history: number,
  compare: boolean,
  interval: number,
  refresh: number,
) {
  const start = model.period.dayStartMs;
  const oldest = limit - history - (compare ? 24 * hour : 0);
  let count = 0;
  while (moveLocalDays(start, -count) > oldest) {
    count++;
  }
  const [cache, setCache] = useState<History>();
  useEffect(() => {
    let active = true;
    const next: History = {
      source,
      start,
      days: [],
      pending: true,
      partial: false,
    };
    setCache({...next});
    async function fetchDays() {
      for (let n = 1; n <= count; n++) {
        const period = {
          dayStartMs: moveLocalDays(start, -n),
          dayEndMs: moveLocalDays(start, 1 - n),
        };
        try {
          const snapshot = await source.loadDayGraph(
            period,
            ...(refresh ? [{forceRefresh: true}] : []),
          );
          if (!active) {
            return;
          }
          const day = buildDayGraph({
            ...snapshot,
            period,
            expectedSampleIntervalMs: interval,
          });
          next.days = [...next.days, day];
          next.partial ||=
            snapshot.freshness.kind === 'stale' ||
            Object.values(day.dataAvailability).some(v => v !== 'available');
        } catch {
          next.partial = true;
        }
        if (!active) {
          return;
        }
        setCache({...next, pending: n < count});
      }
      if (!count && active) {
        setCache({...next, pending: false});
      }
    }
    fetchDays();
    return () => {
      active = false;
    };
  }, [source, start, count, interval, refresh]);
  const matching =
    cache?.source === source && cache.start === start ? cache : undefined;
  const data = useMemo(
    () => timeline([model, ...(matching?.days ?? [])], limit),
    [model, matching, limit],
  );
  return {data, pending: matching?.pending ?? true, partial: matching?.partial};
}
