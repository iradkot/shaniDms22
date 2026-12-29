import {useEffect, useMemo, useState} from 'react';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  buildMatchedPeriodComparison,
  buildOvernightPattern,
  buildRecurringPatterns,
  buildTrendsEvidenceMetadata,
  previousMatchedPeriod,
  type MatchedPeriodComparison,
  type OvernightPattern,
  type RecurringPatterns,
  type TrendsDataSource,
  type TrendsEvidenceMetadata,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import {buildDailyTrends, type TrendsDaySummary} from './buildDailyTrends';

export const RANGE_DAYS = [7, 14, 30] as const;
type RangeDays = (typeof RANGE_DAYS)[number];

export const useTrendsPeriod = (now: () => number = Date.now) => {
  const [rangeDays, setRangeDays] = useState<RangeDays>(14);
  const currentPeriod = useMemo(() => {
    const endMs = now();
    return {startMs: endMs - rangeDays * 86_400_000, endMs};
  }, [now, rangeDays]);

  return {rangeDays, setRangeDays, currentPeriod};
};

export interface MatchedPeriodOptions {
  readonly dataSource: TrendsDataSource;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs?: number;
  readonly now?: () => number;
  readonly timeZoneOffsetMinutes?: number;
}

type LoadState =
  | {readonly kind: 'loading'}
  | {readonly kind: 'error'; readonly message: string}
  | {
      readonly kind: 'ready';
      readonly comparison: MatchedPeriodComparison;
      readonly evidence: TrendsEvidenceMetadata;
      readonly days: readonly TrendsDaySummary[];
      readonly recurring:
        | {
            readonly patterns: RecurringPatterns;
            readonly overnight: OvernightPattern;
          }
        | undefined;
    };

/** Overview and Compare use the same cutoff, sample windows and evidence. */
export const useMatchedPeriods = ({
  dataSource,
  thresholds,
  expectedSampleIntervalMs = DEFAULT_DAILY_CGM_INTERVAL_MS,
  now,
  timeZoneOffsetMinutes = -new Date().getTimezoneOffset(),
  errorMessage,
  includeDailyTrends = false,
  includePatterns = false,
}: MatchedPeriodOptions & {
  readonly errorMessage: string;
  readonly includeDailyTrends?: boolean;
  readonly includePatterns?: boolean;
}) => {
  const {rangeDays, setRangeDays, currentPeriod} = useTrendsPeriod(now);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<LoadState>({kind: 'loading'});

  useEffect(() => {
    let active = true;
    const previousPeriod = previousMatchedPeriod(currentPeriod);
    setState({kind: 'loading'});

    const load = async () => {
      const [currentSamples, previousSamples] = await Promise.all([
        dataSource.loadGlucoseSamples(currentPeriod),
        dataSource.loadGlucoseSamples(previousPeriod),
      ]);
      if (!active) {
        return;
      }
      const shared = {
        expectedSampleIntervalMs,
        thresholds,
        timeZoneOffsetMinutes,
      };
      const current = {
        ...shared,
        period: currentPeriod,
        samples: currentSamples,
      };
      const comparison = buildMatchedPeriodComparison({
        current,
        previous: {...shared, period: previousPeriod, samples: previousSamples},
      });
      const overview = comparison.current;
      setState({
        kind: 'ready',
        comparison,
        days: includeDailyTrends ? buildDailyTrends(current) : [],
        recurring: includePatterns
          ? {
              patterns: buildRecurringPatterns(current),
              overnight: buildOvernightPattern(current),
            }
          : undefined,
        evidence: buildTrendsEvidenceMetadata({
          period: overview.period,
          coveragePercent: overview.coveragePercent,
          coverageQuality: overview.coverageQuality,
          daysWithData: overview.daysWithData,
          expectedSampleIntervalMs,
          lastReadingTimestampMs: overview.lastReadingTimestampMs,
          targetRange: {
            minMgDl: thresholds.targetMinMgDl,
            maxMgDl: thresholds.targetMaxMgDl,
          },
          timeZoneOffsetMinutes: overview.timeZoneOffsetMinutes,
        }),
      });
    };
    load().catch(error => {
      if (active) {
        setState({
          kind: 'error',
          message:
            error instanceof Error && error.message.trim()
              ? error.message
              : errorMessage,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [
    currentPeriod,
    dataSource,
    errorMessage,
    expectedSampleIntervalMs,
    includeDailyTrends,
    includePatterns,
    reload,
    thresholds,
    timeZoneOffsetMinutes,
  ]);

  return {
    state,
    currentPeriod,
    timeZoneOffsetMinutes,
    rangeDays,
    setRangeDays,
    retry: () => setReload(value => value + 1),
  };
};
