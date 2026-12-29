import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  getLocalDayPeriod,
  localDayStart,
  type DailyInsulinComparisonPresentation,
} from '../../modules/dailyOverview';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import type {WeeklyReview} from '../../modules/weeklyReview';
import {
  buildHomeTodayData,
  buildHomeWeeklyGlucoseData,
  getHomeCompletedWeekPeriod,
  HOME_TODAY_REFRESH_MS,
  loadHomeWeeklyInsulinData,
  loadHomeWeeklyReview,
  type HomeDataSources,
  type HomeLaneState,
  type HomeTodayData,
  type HomeWeeklyGlucoseData,
  type HomeWeeklyInsulinData,
} from './homeData';
import type {HomeSectionId} from './homeLayout';

interface ScopedLane<T> {
  readonly scopeKey: string;
  readonly source: object;
  readonly rangeKey: string;
  readonly requestKey: string;
  readonly refreshSequence: number;
  readonly value: HomeLaneState<T>;
}

const useHomeLane = <T>({
  enabled,
  source,
  scopeKey,
  rangeKey,
  requestKey,
  refreshSequence,
  load,
}: {
  readonly enabled: boolean;
  readonly source: object | undefined;
  readonly scopeKey: string;
  readonly rangeKey: string;
  readonly requestKey: string;
  readonly refreshSequence: number;
  readonly load: (isCurrent: () => boolean) => Promise<T>;
}): HomeLaneState<T> => {
  const [state, setState] = useState<ScopedLane<T>>();
  useEffect(() => {
    if (!enabled || source === undefined) {
      return undefined;
    }
    let active = true;
    const identity = {scopeKey, source, rangeKey, requestKey, refreshSequence};
    const matches = (current: ScopedLane<T> | undefined): boolean =>
      current?.source === source &&
      current.scopeKey === scopeKey &&
      current.rangeKey === rangeKey;
    setState(current => ({
      ...identity,
      value:
        matches(current) && current?.value.kind === 'ready'
          ? {...current.value, refreshing: true, refreshFailed: false}
          : {kind: 'loading'},
    }));
    load(() => active).then(
      data => {
        if (active) {
          setState({
            ...identity,
            value: {
              kind: 'ready',
              data,
              refreshing: false,
              refreshFailed: false,
            },
          });
        }
      },
      () => {
        if (active) {
          setState(current => ({
            ...identity,
            value:
              matches(current) && current?.value.kind === 'ready'
                ? {...current.value, refreshing: false, refreshFailed: true}
                : {kind: 'error'},
          }));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, source, scopeKey, rangeKey, requestKey, refreshSequence, load]);

  if (!enabled || source === undefined) {
    return {kind: 'unavailable', reason: enabled ? 'source' : 'hidden'};
  }
  if (
    state?.source !== source ||
    state.scopeKey !== scopeKey ||
    state.rangeKey !== rangeKey
  ) {
    return {kind: 'loading'};
  }
  if (
    state.value.kind === 'ready' &&
    (state.requestKey !== requestKey ||
      state.refreshSequence !== refreshSequence)
  ) {
    return {...state.value, refreshing: true, refreshFailed: false};
  }
  return state.value;
};

export interface UseHomeDataInput {
  readonly sources: HomeDataSources;
  readonly thresholds: TrendsRangeThresholds;
  readonly enabledWidgetIds: readonly HomeSectionId[];
  readonly scopeKey: string;
  readonly nowMs: number;
  readonly refreshSequence: number;
}

export interface HomeDataState {
  readonly today: HomeLaneState<HomeTodayData>;
  readonly insulinComparison: HomeLaneState<DailyInsulinComparisonPresentation>;
  readonly weeklyGlucose: HomeLaneState<HomeWeeklyGlucoseData>;
  readonly weeklyReview: HomeLaneState<WeeklyReview>;
  readonly weeklyInsulin: HomeLaneState<HomeWeeklyInsulinData>;
}

/**
 * A card order/style change is not a data request. Each visible lane has its
 * own source, refresh clock and cancellation scope; no timer lives here.
 */
export const useHomeData = (input: UseHomeDataInput): HomeDataState => {
  const {dailyOverview, trends} = input.sources;
  const {scopeKey, nowMs, refreshSequence, enabledWidgetIds} = input;
  const latestNow = useRef(nowMs);
  latestNow.current = nowMs;
  const dayStartMs = localDayStart(nowMs);
  const todayPeriod = useMemo(
    () => getLocalDayPeriod(dayStartMs),
    [dayStartMs],
  );
  const weekPeriod = useMemo(
    () => getHomeCompletedWeekPeriod(dayStartMs),
    [dayStartMs],
  );
  const todayBucket = Math.floor(nowMs / HOME_TODAY_REFRESH_MS);
  const {veryLowMaxMgDl, targetMinMgDl, targetMaxMgDl, highMaxMgDl} =
    input.thresholds;
  const thresholds = useMemo(
    () => ({
      veryLowMaxMgDl,
      targetMinMgDl,
      targetMaxMgDl,
      highMaxMgDl,
    }),
    [veryLowMaxMgDl, targetMinMgDl, targetMaxMgDl, highMaxMgDl],
  );
  const glucoseRangeKey = `${dayStartMs}:${veryLowMaxMgDl}:${targetMinMgDl}:${targetMaxMgDl}:${highMaxMgDl}`;
  const insulinComparisonEnabled = enabledWidgetIds.includes('daily-overview');
  const todayEnabled =
    insulinComparisonEnabled || enabledWidgetIds.includes('glucose-graph');
  const weeklyGlucoseEnabled = enabledWidgetIds.includes('weekly-glucose');
  const weeklyInsulinEnabled = enabledWidgetIds.includes('weekly-insulin');

  const loadToday = useCallback(
    async (isCurrent: () => boolean): Promise<HomeTodayData> => {
      if (!dailyOverview) {
        throw new Error('The daily source is unavailable.');
      }
      const observedEndMs = Math.max(
        todayPeriod.startMs,
        Math.min(latestNow.current, todayPeriod.endMs),
      );
      const source =
        observedEndMs > todayPeriod.startMs
          ? await dailyOverview.loadDailyOverview({
              startMs: todayPeriod.startMs,
              endMs: observedEndMs,
            })
          : {
              glucoseSamples: [],
              insulinSummary: {quality: 'unavailable' as const},
            };
      const today = buildHomeTodayData({
        period: todayPeriod,
        observedEndMs,
        source,
        thresholds,
      });
      // Opening Daily Overview from Home can paint today's existing summary immediately.
      if (isCurrent() && observedEndMs > todayPeriod.startMs) {
        dailyOverview.summaryCache?.save(
          today.overview,
          DEFAULT_DAILY_CGM_INTERVAL_MS,
          observedEndMs,
        );
      }
      return today;
    },
    [dailyOverview, todayPeriod, thresholds],
  );

  const loadWeeklyGlucose =
    useCallback(async (): Promise<HomeWeeklyGlucoseData> => {
      if (!trends) {
        throw new Error('The glucose source is unavailable.');
      }
      // Include the same midnight carry-in as a single daily read.
      const samples = await trends.loadGlucoseSamples({
        startMs: weekPeriod.startMs - DEFAULT_DAILY_CGM_INTERVAL_MS,
        endMs: weekPeriod.endMs,
      });
      return buildHomeWeeklyGlucoseData(weekPeriod, samples, thresholds);
    }, [trends, weekPeriod, thresholds]);

  const loadWeeklyInsulin = useCallback(
    async (isCurrent: () => boolean): Promise<HomeWeeklyInsulinData> => {
      if (!dailyOverview) {
        throw new Error('The daily source is unavailable.');
      }
      return loadHomeWeeklyInsulinData(dailyOverview, weekPeriod, isCurrent);
    },
    [dailyOverview, weekPeriod],
  );

  const today = useHomeLane({
    enabled: todayEnabled,
    source: dailyOverview,
    scopeKey,
    rangeKey: glucoseRangeKey,
    requestKey: String(todayBucket),
    refreshSequence,
    load: loadToday,
  });
  const todayData = today.kind === 'ready' ? today.data : undefined;
  const comparisonSource = dailyOverview?.loadDailyInsulinComparison
    ? dailyOverview
    : undefined;
  const loadInsulinComparison = useCallback(async () => {
    if (!comparisonSource?.loadDailyInsulinComparison || !todayData) {
      throw new Error('The daily comparison source is unavailable.');
    }
    return comparisonSource.loadDailyInsulinComparison({
      period: todayData.period,
      asOfMs: todayData.observedPeriod.endMs,
    });
  }, [comparisonSource, todayData]);
  const comparisonLane = useHomeLane({
    enabled: insulinComparisonEnabled && todayData !== undefined,
    source: comparisonSource,
    scopeKey,
    // A comparison from another cutoff must never accompany the new summary.
    rangeKey: `${dayStartMs}:${todayData?.observedPeriod.endMs ?? 'pending'}`,
    requestKey: String(todayData?.observedPeriod.endMs),
    // Refresh only after today's read commits, using its exact loaded cutoff.
    // The new data object also reloads history after a same-clock manual refresh.
    refreshSequence: 0,
    load: loadInsulinComparison,
  });
  const insulinComparison: HomeLaneState<DailyInsulinComparisonPresentation> =
    !insulinComparisonEnabled
      ? {kind: 'unavailable', reason: 'hidden'}
      : !comparisonSource
      ? {kind: 'unavailable', reason: 'source'}
      : todayData === undefined
      ? {kind: today.kind === 'error' ? 'error' : 'loading'}
      : comparisonLane;
  const weeklyGlucose = useHomeLane({
    enabled: weeklyGlucoseEnabled,
    source: trends,
    scopeKey,
    rangeKey: glucoseRangeKey,
    requestKey: String(dayStartMs),
    refreshSequence,
    load: loadWeeklyGlucose,
  });
  const weekData =
    weeklyGlucose.kind === 'ready' ? weeklyGlucose.data : undefined;
  const loadWeeklyReview = useCallback(async (): Promise<WeeklyReview> => {
    if (!trends || !weekData) {
      throw new Error('The weekly glucose data is unavailable.');
    }
    return loadHomeWeeklyReview(trends, weekData, thresholds);
  }, [trends, weekData, thresholds]);
  // The chart paints first. A refreshed week reloads its comparison through
  // the new data object, so this lane needs no refresh clock of its own.
  const reviewLane = useHomeLane({
    enabled: weeklyGlucoseEnabled && weekData !== undefined,
    source: trends,
    scopeKey,
    rangeKey: glucoseRangeKey,
    requestKey: String(dayStartMs),
    refreshSequence: 0,
    load: loadWeeklyReview,
  });
  const weeklyReview: HomeLaneState<WeeklyReview> =
    weeklyGlucose.kind === 'ready' ? reviewLane : weeklyGlucose;
  const weeklyInsulin = useHomeLane({
    enabled: weeklyInsulinEnabled,
    source: dailyOverview,
    scopeKey,
    rangeKey: String(dayStartMs),
    requestKey: String(dayStartMs),
    refreshSequence,
    load: loadWeeklyInsulin,
  });
  return {
    today,
    insulinComparison,
    weeklyGlucose,
    weeklyReview,
    weeklyInsulin,
  };
};
