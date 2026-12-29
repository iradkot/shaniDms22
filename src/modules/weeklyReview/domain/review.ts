import {moveLocalDays, startOfLocalDay} from '../../shared/localDay';
import {roundTo} from '../../shared/roundTo';
import {
  isDailyGlucoseValue,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  prepareTrendsSampleSet,
  sampleCoverage,
  type TrendsGlucoseSample,
  type TrendsPeriod,
  type TrendsRangeThresholds,
} from '../../trends';

/** Six-hour local clock blocks, in the order in which a day passes. */
export const WEEKLY_REVIEW_BLOCKS = [
  {id: 'night', startHour: 0, endHour: 6},
  {id: 'morning', startHour: 6, endHour: 12},
  {id: 'afternoon', startHour: 12, endHour: 18},
  {id: 'evening', startHour: 18, endHour: 24},
] as const;
export type WeeklyReviewBlockId = (typeof WEEKLY_REVIEW_BLOCKS)[number]['id'];

export const WEEKLY_REVIEW_DAYS = 7;
export const WEEKLY_REVIEW_MINIMUM_LOW_POINTS = 1;
export const WEEKLY_REVIEW_MINIMUM_RANGE_POINTS = 5;
export const WEEKLY_REVIEW_MINIMUM_HIGH_DAYS = 4;
/** A day counts as having lows/highs only after this much observed time. */
export const WEEKLY_REVIEW_MINIMUM_DAY_MINUTES = 15;

export interface WeeklyReviewBlockMetrics {
  readonly coveragePercent: number;
  readonly daysWithData: number;
  /** Percent of readings, rounded to one decimal. Undefined without readings. */
  readonly ranges:
    | {
        readonly belowPercent: number;
        readonly inRangePercent: number;
        readonly abovePercent: number;
      }
    | undefined;
  readonly daysBelow: number;
  readonly daysAbove: number;
}

export interface WeeklyReviewBlock {
  readonly id: WeeklyReviewBlockId;
  readonly current: WeeklyReviewBlockMetrics;
  readonly previous: WeeklyReviewBlockMetrics;
}

export interface WeeklyReviewWeek {
  readonly period: TrendsPeriod;
  readonly coveragePercent: number;
  readonly daysWithData: number;
}

export interface WeeklyReviewImprovement {
  readonly kind: 'less-time-below' | 'more-time-in-range';
  readonly block: WeeklyReviewBlockId;
  readonly previousPercent: number;
  readonly currentPercent: number;
  readonly daysWithData: number;
}

export interface WeeklyReviewWorthALook {
  readonly kind: 'time-below' | 'time-above';
  readonly block: WeeklyReviewBlockId;
  readonly percent: number;
  /** Days with at least 15 observed minutes in that range in this block. */
  readonly days: number;
  readonly daysWithData: number;
}

interface WeeklyReviewBase {
  readonly current: WeeklyReviewWeek;
  readonly previous: WeeklyReviewWeek;
  readonly thresholds: TrendsRangeThresholds;
}

export type WeeklyReview =
  | (WeeklyReviewBase & {
      readonly status: 'unavailable';
      readonly reason: 'not-enough-data';
      readonly minimumCoveragePercent: number;
    })
  | (WeeklyReviewBase & {
      readonly status: 'available';
      readonly blocks: readonly WeeklyReviewBlock[];
      readonly improvement: WeeklyReviewImprovement | undefined;
      readonly worthALook: WeeklyReviewWorthALook | undefined;
    });

export interface BuildWeeklyReviewInput {
  /** Any moment in the current local day. Today itself is never counted. */
  readonly nowMs: number;
  readonly samples: readonly TrendsGlucoseSample[];
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
}

/** The last seven completed local days and the seven days before them. */
export const getWeeklyReviewPeriods = (
  nowMs: number,
): {readonly current: TrendsPeriod; readonly previous: TrendsPeriod} => {
  const endMs = startOfLocalDay(nowMs);
  const middleMs = moveLocalDays(endMs, -WEEKLY_REVIEW_DAYS);
  return {
    current: {startMs: middleMs, endMs},
    previous: {
      startMs: moveLocalDays(middleMs, -WEEKLY_REVIEW_DAYS),
      endMs: middleMs,
    },
  };
};

const atHour = (dayStartMs: number, hour: number): number => {
  const date = new Date(dayStartMs);
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
};

const summarizeWeek = (
  period: TrendsPeriod,
  input: BuildWeeklyReviewInput,
): {
  readonly week: WeeklyReviewWeek;
  readonly blocks: readonly WeeklyReviewBlockMetrics[];
} => {
  const {thresholds, expectedSampleIntervalMs: intervalMs} = input;
  const prepared = prepareTrendsSampleSet({
    period,
    expectedSampleIntervalMs: intervalMs,
    samples: input.samples.filter(sample =>
      isDailyGlucoseValue(sample.valueMgDl),
    ),
  });
  const days = Array.from({length: WEEKLY_REVIEW_DAYS}, (_, index) =>
    moveLocalDays(period.startMs, index),
  );
  const activeDays = new Set(
    prepared.validSamples.map(sample => startOfLocalDay(sample.timestampMs)),
  );
  const blocks = WEEKLY_REVIEW_BLOCKS.map(block => {
    let durationMs = 0;
    let count = 0;
    let below = 0;
    let above = 0;
    let daysWithData = 0;
    let daysBelow = 0;
    let daysAbove = 0;
    for (const day of days) {
      const startMs = atHour(day, block.startHour);
      const endMs = atHour(day, block.endHour);
      durationMs += endMs - startMs;
      const values = prepared.validSamples
        .filter(
          sample => sample.timestampMs >= startMs && sample.timestampMs < endMs,
        )
        .map(sample => sample.valueMgDl);
      const dayBelow = values.filter(v => v < thresholds.targetMinMgDl).length;
      const dayAbove = values.filter(v => v > thresholds.targetMaxMgDl).length;
      const longEnough = (readings: number): boolean =>
        readings * intervalMs >= WEEKLY_REVIEW_MINIMUM_DAY_MINUTES * 60_000;
      count += values.length;
      below += dayBelow;
      above += dayAbove;
      daysWithData += values.length > 0 ? 1 : 0;
      daysBelow += longEnough(dayBelow) ? 1 : 0;
      daysAbove += longEnough(dayAbove) ? 1 : 0;
    }
    const percent = (readings: number): number =>
      roundTo((readings / count) * 100, 1);
    return {
      coveragePercent: sampleCoverage(count, durationMs, intervalMs)
        .coveragePercent,
      daysWithData,
      daysBelow,
      daysAbove,
      ranges:
        count > 0
          ? {
              belowPercent: percent(below),
              inRangePercent: percent(count - below - above),
              abovePercent: percent(above),
            }
          : undefined,
    };
  });
  return {
    week: {
      period,
      coveragePercent: prepared.coveragePercent,
      daysWithData: activeDays.size,
    },
    blocks,
  };
};

const covered = (metrics: {readonly coveragePercent: number}): boolean =>
  metrics.coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT;

const highestBy = <T>(
  items: readonly T[],
  value: (item: T) => number,
): T | undefined =>
  items.reduce<T | undefined>(
    (best, item) =>
      best === undefined || value(item) > value(best) ? item : best,
    undefined,
  );

const findImprovement = (
  blocks: readonly WeeklyReviewBlock[],
): WeeklyReviewImprovement | undefined => {
  const changes = blocks.flatMap(({id, current, previous}) =>
    covered(current) && covered(previous) && current.ranges && previous.ranges
      ? [{id, current, now: current.ranges, before: previous.ranges}]
      : [],
  );
  const drop = (change: (typeof changes)[number]): number =>
    roundTo(change.before.belowPercent - change.now.belowPercent, 1);
  const gain = (change: (typeof changes)[number]): number =>
    roundTo(change.now.inRangePercent - change.before.inRangePercent, 1);
  const lows = highestBy(changes, drop);
  if (lows && drop(lows) >= WEEKLY_REVIEW_MINIMUM_LOW_POINTS) {
    return {
      kind: 'less-time-below',
      block: lows.id,
      previousPercent: lows.before.belowPercent,
      currentPercent: lows.now.belowPercent,
      daysWithData: lows.current.daysWithData,
    };
  }
  const range = highestBy(changes, gain);
  return range && gain(range) >= WEEKLY_REVIEW_MINIMUM_RANGE_POINTS
    ? {
        kind: 'more-time-in-range',
        block: range.id,
        previousPercent: range.before.inRangePercent,
        currentPercent: range.now.inRangePercent,
        daysWithData: range.current.daysWithData,
      }
    : undefined;
};

const findWorthALook = (
  blocks: readonly WeeklyReviewBlock[],
): WeeklyReviewWorthALook | undefined => {
  const observed = blocks.flatMap(({id, current}) =>
    covered(current) && current.ranges
      ? [{id, current, ranges: current.ranges}]
      : [],
  );
  const low = highestBy(
    observed.filter(item => item.current.daysBelow > 0),
    item => item.ranges.belowPercent,
  );
  if (low && low.ranges.belowPercent >= WEEKLY_REVIEW_MINIMUM_LOW_POINTS) {
    return {
      kind: 'time-below',
      block: low.id,
      percent: low.ranges.belowPercent,
      days: low.current.daysBelow,
      daysWithData: low.current.daysWithData,
    };
  }
  const high = highestBy(observed, item => item.ranges.abovePercent);
  return high && high.current.daysAbove >= WEEKLY_REVIEW_MINIMUM_HIGH_DAYS
    ? {
        kind: 'time-above',
        block: high.id,
        percent: high.ranges.abovePercent,
        days: high.current.daysAbove,
        daysWithData: high.current.daysWithData,
      }
    : undefined;
};

/**
 * Describes two completed weeks without a score or a cause. At most one
 * improvement and one observation are named so the review stays readable.
 */
export const buildWeeklyReview = (
  input: BuildWeeklyReviewInput,
): WeeklyReview => {
  const periods = getWeeklyReviewPeriods(input.nowMs);
  const current = summarizeWeek(periods.current, input);
  const previous = summarizeWeek(periods.previous, input);
  const base = {
    current: current.week,
    previous: previous.week,
    thresholds: input.thresholds,
  };
  if (!covered(current.week) || !covered(previous.week)) {
    return {
      ...base,
      status: 'unavailable',
      reason: 'not-enough-data',
      minimumCoveragePercent: MINIMUM_ADEQUATE_COVERAGE_PERCENT,
    };
  }
  const blocks = WEEKLY_REVIEW_BLOCKS.map((block, index) => ({
    id: block.id,
    current: current.blocks[index]!,
    previous: previous.blocks[index]!,
  }));
  return {
    ...base,
    status: 'available',
    blocks,
    improvement: findImprovement(blocks),
    worthALook: findWorthALook(blocks),
  };
};
