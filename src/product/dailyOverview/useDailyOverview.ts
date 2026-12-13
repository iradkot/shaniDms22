import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  buildDailyOverview,
  createDailySummaryCache,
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

/** No disk access, historical calculation or network request while browsing. */
export function useDailyOverview({
  dataSource,
  period,
  browsing,
  thresholds,
  expectedSampleIntervalMs,
  now,
}: {
  readonly dataSource: DailyOverviewDataSource;
  readonly period: DailyOverviewPeriod;
  readonly browsing: boolean;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
  readonly now: () => number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const cache = useMemo(
    () => dataSource.summaryCache ?? createDailySummaryCache(),
    [dataSource],
  );
  const query = useMemo(
    () => ({
      dataSource,
      period,
      thresholds,
      expectedSampleIntervalMs,
      asOfMs: now(),
      browsing,
      attempt,
    }),
    [
      dataSource,
      period,
      thresholds,
      expectedSampleIntervalMs,
      now,
      browsing,
      attempt,
    ],
  );
  // A memory hit is ready to paint, even during a burst of navigation.
  // Suspending the request immediately invalidates previous asynchronous work.
  const request = query.browsing ? null : query;

  useEffect(() => {
    if (!request) {
      return;
    }
    const controller = new AbortController();
    const {signal} = controller;
    const {asOfMs} = request;
    // Restore in parallel. A live reply always wins over a late disk read.
    if (!cache.peek(request)) {
      cache.restore(request).then(saved => {
        if (!signal.aborted && saved) {
          startTransition(() =>
            setResult(current =>
              current?.request !== request
                ? {request, status: 'pending', overview: saved}
                : current.status === 'failed'
                ? {...current, overview: saved}
                : current,
            ),
          );
        }
      });
    }
    const load = async () => {
      try {
        const source = await request.dataSource.loadDailyOverview(
          request.period,
          {
            asOfMs,
            signal,
          },
        );
        if (signal.aborted) {
          return;
        }
        const overview = buildDailyOverview({
          period: request.period,
          thresholds: request.thresholds,
          expectedSampleIntervalMs: request.expectedSampleIntervalMs,
          source,
          asOfMs,
        });
        // Offline transports may resolve with cached glucose alone. Prefer the
        // same day's saved snapshot, without mixing it with a different cutoff.
        if (
          overview.glucoseFreshness.kind === 'stale' &&
          overview.insulinSummary.quality === 'unavailable'
        ) {
          startTransition(() =>
            setResult({
              request,
              status: 'failed',
              overview: cache.peek(request) ?? overview,
            }),
          );
          return;
        }
        startTransition(() =>
          setResult({request, status: 'success', overview}),
        );
        cache.save(overview, request.expectedSampleIntervalMs, asOfMs);
      } catch {
        if (!signal.aborted) {
          startTransition(() => setResult({request, status: 'failed'}));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [cache, request]);

  const current = request && result?.request === request ? result : undefined;
  const overview = current?.overview ?? cache.peek(query);
  const failed = current?.status === 'failed';
  const insulinComparison = useDailyHistory(
    current?.status === 'success' ? current : undefined,
  );
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return {
    overview,
    failed,
    refreshing: Boolean(overview) && !failed && current?.status !== 'success',
    insulinComparison,
    retry,
  };
}

// Start the weekly comparison only once the matching live day is on screen.
// Reuse its observed cutoff, including on partial days and at midnight.
function useDailyHistory(current: Result | undefined) {
  const [history, setHistory] = useState<History>();
  const request = current?.request;
  const overview = current?.overview;
  const loading = useMemo<DailyInsulinComparisonPresentation | undefined>(
    () =>
      request?.dataSource.loadDailyInsulinComparison && overview
        ? {
            status: 'loading',
            weekDays: 0,
            cutoffTimestampMs:
              overview.observedPeriod?.endMs ?? request.period.endMs,
            isPartialDay: overview.isPartialDay ?? false,
          }
        : undefined,
    [request, overview],
  );

  useEffect(() => {
    if (!loading || !request?.dataSource.loadDailyInsulinComparison) {
      return;
    }
    const controller = new AbortController();
    const {signal} = controller;
    const update = (comparison: DailyInsulinComparisonPresentation) => {
      if (!signal.aborted) {
        startTransition(() => setHistory({request, comparison}));
      }
    };
    request.dataSource
      .loadDailyInsulinComparison({
        period: request.period,
        asOfMs: request.asOfMs,
        signal,
      })
      .then(update, () => update({...loading, status: 'unavailable'}));
    return () => controller.abort();
  }, [request, loading]);
  return history && history.request === request ? history.comparison : loading;
}
