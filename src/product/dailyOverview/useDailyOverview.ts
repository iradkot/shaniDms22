import {useEffect, useMemo, useState} from 'react';
import {
  buildDailyOverview,
  createDailySummaryCache,
  getDailyInsulinComparisonWindows,
  type DailyInsulinComparisonPresentation,
  type DailyOverview,
  type DailyOverviewDataSource,
  type DailyOverviewPeriod,
  type DailySummaryQuery,
} from '../../modules/dailyOverview';
import type {TrendsRangeThresholds} from '../../modules/trends';

type Request = DailySummaryQuery & {
  readonly dataSource: DailyOverviewDataSource;
};
type Result = {
  readonly request: Request;
  readonly status: 'pending' | 'success' | 'failed';
  readonly overview?: DailyOverview;
};
type History = {
  readonly request: Request;
  readonly comparison: DailyInsulinComparisonPresentation;
};

/** A date and its values change together, including the render before effects run. */
export function useDailyOverview({
  dataSource,
  period,
  thresholds,
  expectedSampleIntervalMs,
  now,
}: {
  readonly dataSource: DailyOverviewDataSource;
  readonly period: DailyOverviewPeriod;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
  readonly now: () => number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const [history, setHistory] = useState<History>();
  const cache = useMemo(
    () => dataSource.summaryCache ?? createDailySummaryCache(),
    [dataSource],
  );
  const request = useMemo(
    () => ({
      dataSource,
      period,
      thresholds,
      expectedSampleIntervalMs,
      asOfMs: now(),
      attempt,
    }),
    [dataSource, period, thresholds, expectedSampleIntervalMs, now, attempt],
  );

  useEffect(() => {
    let active = true;
    const {asOfMs} = request;
    const windows = getDailyInsulinComparisonWindows(request);
    const metadata = {
      weekDays: 0,
      cutoffTimestampMs: windows.current.endMs,
      isPartialDay: windows.isPartialDay,
    };
    // Restore in parallel. Neither storage nor historical comparisons gate live data.
    if (!cache.peek(request)) {
      cache.restore(request).then(saved => {
        if (active && saved) {
          setResult(current =>
            current?.request !== request
              ? {request, status: 'pending', overview: saved}
              : current.status === 'failed'
              ? {...current, overview: saved}
              : current,
          );
        }
      });
    }
    const load = async () => {
      try {
        const source = await dataSource.loadDailyOverview(period, {asOfMs});
        if (!active) {
          return;
        }
        const overview = buildDailyOverview({
          period,
          thresholds,
          expectedSampleIntervalMs,
          source,
          asOfMs,
        });
        // Offline transports may resolve with cached glucose alone. Prefer the
        // same day's saved snapshot, without mixing it with a different cutoff.
        if (
          overview.glucoseFreshness.kind === 'stale' &&
          overview.insulinSummary.quality === 'unavailable'
        ) {
          setResult({
            request,
            status: 'failed',
            overview: cache.peek(request) ?? overview,
          });
          return;
        }
        setResult({request, status: 'success', overview});
        cache.save(overview, expectedSampleIntervalMs, asOfMs);
      } catch {
        if (active) {
          setResult({request, status: 'failed'});
        }
      }
    };
    load();
    if (dataSource.loadDailyInsulinComparison) {
      const update = (comparison: DailyInsulinComparisonPresentation) => {
        if (active) {
          setHistory({request, comparison});
        }
      };
      update({...metadata, status: 'loading'});
      dataSource
        .loadDailyInsulinComparison({period, asOfMs})
        .then(update, () => update({...metadata, status: 'unavailable'}));
    }
    return () => {
      active = false;
    };
  }, [
    cache,
    request,
    dataSource,
    period,
    thresholds,
    expectedSampleIntervalMs,
  ]);

  const current = result?.request === request ? result : undefined;
  const overview = current?.overview ?? cache.peek(request);
  const failed = current?.status === 'failed';
  return {
    overview,
    failed,
    refreshing: Boolean(overview) && !failed && current?.status !== 'success',
    // A live comparison must never be paired with an older cached cutoff.
    insulinComparison:
      current?.status === 'success' && history?.request === request
        ? history.comparison
        : undefined,
    retry: () => setAttempt(n => n + 1),
  };
}
