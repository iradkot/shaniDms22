import {
  buildDailyInsulinSummary,
  buildDailyOverview,
  getLocalDayPeriod,
  localDayStart,
  moveLocalDay,
  type DailyInsulinSummary,
  type DailyOverview,
  type DailyOverviewDataSource,
  type DailyOverviewSourceSnapshot,
} from '../../modules/dailyOverview';
import {buildDayGraph, type DayGraphModel} from '../../modules/dayGraph';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  isDailyGlucoseValue,
  type TrendsDataSource,
  type TrendsGlucoseSample,
  type TrendsPeriod,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import {
  buildWeeklyReview,
  getWeeklyReviewPeriods,
  type WeeklyReview,
} from '../../modules/weeklyReview';

export type HomeLaneState<T> =
  | {readonly kind: 'loading' | 'error'}
  | {readonly kind: 'unavailable'; readonly reason: 'hidden' | 'source'}
  | {
      readonly kind: 'ready';
      readonly data: T;
      readonly refreshing: boolean;
      readonly refreshFailed: boolean;
    };

export interface HomeTodayData {
  /** Full local calendar day, suitable for the chart's horizontal domain. */
  readonly period: TrendsPeriod;
  /** Actual loaded interval. Insulin never includes future scheduled basal. */
  readonly observedPeriod: TrendsPeriod;
  readonly overview: DailyOverview;
  readonly glucose: DayGraphModel;
}

export interface HomeWeeklyGlucoseData {
  readonly period: TrendsPeriod;
  /** Seven completed local days, oldest first. Empty days remain explicit. */
  readonly days: readonly {
    readonly period: TrendsPeriod;
    readonly overview: DailyOverview;
  }[];
  /** Source readings kept so the weekly review does not load this week twice. */
  readonly samples: readonly TrendsGlucoseSample[];
}

export type HomeWeeklyInsulinDay =
  | {
      readonly period: TrendsPeriod;
      readonly kind: 'ready';
      readonly insulinSummary: Extract<
        DailyInsulinSummary,
        {quality: 'available' | 'partial'}
      >;
    }
  | {readonly period: TrendsPeriod; readonly kind: 'unavailable' | 'error'};

export interface HomeWeeklyInsulinData {
  readonly period: TrendsPeriod;
  /** Missing days must be rendered as gaps, never as zero insulin. */
  readonly days: readonly HomeWeeklyInsulinDay[];
}

export interface HomeDataSources {
  readonly dailyOverview?: DailyOverviewDataSource;
  readonly trends?: TrendsDataSource;
}

export const HOME_TODAY_REFRESH_MS = 5 * 60_000;

export const getHomeCompletedWeekPeriod = (nowMs: number): TrendsPeriod => {
  const endMs = localDayStart(nowMs);
  return {startMs: moveLocalDay(endMs, -7), endMs};
};

const completedDays = (period: TrendsPeriod): readonly TrendsPeriod[] =>
  Array.from({length: 7}, (_, index) =>
    getLocalDayPeriod(moveLocalDay(period.startMs, index)),
  );

/** Keep one authoritative interpretation of duplicate readings and data gaps. */
export const buildHomeTodayData = (input: {
  readonly period: TrendsPeriod;
  readonly observedEndMs: number;
  readonly source: DailyOverviewSourceSnapshot;
  readonly thresholds: TrendsRangeThresholds;
}): HomeTodayData => {
  const overview = buildDailyOverview({
    period: input.period,
    asOfMs: input.observedEndMs,
    source:
      input.observedEndMs > input.period.startMs
        ? input.source
        : {...input.source, insulinSummary: {quality: 'unavailable'}},
    thresholds: input.thresholds,
    expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
  });
  const observedPeriod = overview.observedPeriod ?? overview.period;
  // The chart has a full-day axis. Day Graph clips carry-in and deduplicates by
  // identity, but must not plot readings at or beyond the selected cutoff.
  const glucoseSamples = input.source.glucoseSamples.filter(
    sample =>
      sample.timestampMs < observedPeriod.endMs &&
      isDailyGlucoseValue(sample.valueMgDl),
  );
  return {
    period: input.period,
    observedPeriod,
    overview,
    glucose: buildDayGraph({
      period: {
        dayStartMs: input.period.startMs,
        dayEndMs: input.period.endMs,
      },
      expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
      glucoseSamples: glucoseSamples.map(sample => ({
        ...sample,
        identity: {
          sourceId: 'home-glucose',
          recordId: String(sample.timestampMs),
        },
      })),
      timelineItems: [],
      dataAvailability: {
        treatments: 'unavailable',
        deviceStatus: 'unavailable',
        profile: 'unavailable',
      },
    }),
  };
};

export const buildHomeWeeklyGlucoseData = (
  period: TrendsPeriod,
  samples: readonly TrendsGlucoseSample[],
  thresholds: TrendsRangeThresholds,
): HomeWeeklyGlucoseData => ({
  period,
  samples,
  days: completedDays(period).map(day => ({
    period: day,
    overview: buildDailyOverview({
      period: day,
      expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
      thresholds,
      source: {
        glucoseSamples: samples.filter(
          sample =>
            sample.timestampMs >= day.startMs - DEFAULT_DAILY_CGM_INTERVAL_MS &&
            sample.timestampMs < day.endMs,
        ),
        insulinSummary: {quality: 'unavailable'},
      },
    }),
  })),
});

/** Loads only the earlier week; the visible week is already in memory. */
export const loadHomeWeeklyReview = async (
  source: TrendsDataSource,
  week: HomeWeeklyGlucoseData,
  thresholds: TrendsRangeThresholds,
): Promise<WeeklyReview> => {
  const nowMs = week.period.endMs;
  const earlier = await source.loadGlucoseSamples(
    getWeeklyReviewPeriods(nowMs).previous,
  );
  return buildWeeklyReview({
    nowMs,
    thresholds,
    expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
    samples: [...earlier, ...week.samples],
  });
};

/** Daily profiles and basal carry-in remain owned by the existing source. */
export const loadHomeWeeklyInsulinData = async (
  source: DailyOverviewDataSource,
  period: TrendsPeriod,
  isCurrent: () => boolean = () => true,
): Promise<HomeWeeklyInsulinData> => {
  const periods = completedDays(period);
  const days: HomeWeeklyInsulinDay[] = [];
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (isCurrent() && nextIndex < periods.length) {
      const index = nextIndex++;
      const day = periods[index]!;
      try {
        const snapshot = await source.loadDailyOverview(day);
        if (!isCurrent()) {
          return;
        }
        const insulinSummary = buildDailyInsulinSummary(
          snapshot.insulinSummary,
        );
        days[index] =
          insulinSummary.quality !== 'unavailable' &&
          (insulinSummary.basalUnits !== undefined ||
            insulinSummary.bolusUnits !== undefined ||
            insulinSummary.estimatedBasalUnits !== undefined)
            ? {period: day, kind: 'ready', insulinSummary}
            : {period: day, kind: 'unavailable'};
      } catch {
        if (!isCurrent()) {
          return;
        }
        days[index] = {period: day, kind: 'error'};
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (!isCurrent()) {
    throw new Error('The home data request is no longer current.');
  }
  return {period, days};
};
