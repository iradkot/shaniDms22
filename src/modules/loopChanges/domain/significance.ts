import {
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  buildTrendsRangeSummary,
  type TrendsGlucoseSample,
  type TrendsPeriod,
  type TrendsRangeThresholds,
} from '../../trends';
import {moveLocalDays, startOfLocalDay} from '../../shared/localDay';
import {
  bootstrapDifferenceInterval,
  createSeededRandom,
  mean,
  permutationTest,
} from '../../shared/resampling';
import {roundTo} from '../../shared/roundTo';
import {
  LoopChangeInputError,
  classifyChangeOutcome,
  type LoopChangeOutcome,
} from './observation';

export const EVALUATION_WINDOW_DAYS = 14;
export const MINIMUM_EVALUATION_DAYS = 7;
export const SETTLING_PERIOD_DAYS = 7;
const VARIATION_P_VALUE = 0.05;

export interface LoopChangeDayMetrics {
  readonly dayStartMs: number;
  readonly coveragePercent: number;
  readonly timeInRangePercent: number;
  readonly belowTargetPercent: number;
  readonly veryLowPercent: number;
  readonly meanGlucoseMgDl: number;
}

export type LoopChangeMetric =
  | 'timeInRange'
  | 'belowTarget'
  | 'veryLow'
  | 'meanGlucose';

export interface LoopChangeMetricEvaluation {
  readonly before: number;
  readonly after: number;
  readonly difference: number;
  /** Bootstrap 90% interval of the difference between the daily averages. */
  readonly plausibleLow: number;
  readonly plausibleHigh: number;
  readonly pValue: number;
  readonly withinVariation: boolean;
}

export interface LoopChangeSideQuality {
  readonly days: number;
  /** Complete calendar days that could have been used, at most the window. */
  readonly candidateDays: number;
  /** Average coverage over candidate days, including days that were dropped. */
  readonly coveragePercent: number;
}

interface EvaluationBase {
  readonly calculationVersion: 'loop-change-evaluation-v1';
  readonly outcome: LoopChangeOutcome;
  readonly before: LoopChangeSideQuality;
  readonly after: LoopChangeSideQuality;
}

export type LoopChangeEvaluation =
  | (EvaluationBase & {
      readonly outcome: 'not-enough-data';
      readonly metrics: undefined;
    })
  | (EvaluationBase & {
      readonly outcome: Exclude<LoopChangeOutcome, 'not-enough-data'>;
      readonly metrics: Readonly<
        Record<LoopChangeMetric, LoopChangeMetricEvaluation>
      >;
    });

export interface EvaluateLoopChangeInput {
  readonly changedAtMs: number;
  /** Days still in progress at this time are not used. */
  readonly nowMs: number;
  readonly samples: readonly TrendsGlucoseSample[];
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
}

/** Local calendar days around a change, without the change day or unfinished days. */
export const loopChangeEvaluationDays = (
  changedAtMs: number,
  nowMs: number,
): {
  readonly before: readonly TrendsPeriod[];
  readonly after: readonly TrendsPeriod[];
} => {
  if (!Number.isFinite(changedAtMs) || !Number.isFinite(nowMs)) {
    throw new LoopChangeInputError('Evaluation times must be finite.');
  }
  const changeDay = startOfLocalDay(changedAtMs);
  const day = (offset: number): TrendsPeriod => ({
    startMs: moveLocalDays(changeDay, offset),
    endMs: moveLocalDays(changeDay, offset + 1),
  });
  const offsets = Array.from(
    {length: EVALUATION_WINDOW_DAYS},
    (_, index) => index + 1,
  );
  const finished = (period: TrendsPeriod): boolean => period.endMs <= nowMs;
  return {
    before: offsets
      .map(offset => day(-offset))
      .reverse()
      .filter(finished),
    after: offsets.map(day).filter(finished),
  };
};

const evaluateSide = (
  periods: readonly TrendsPeriod[],
  input: EvaluateLoopChangeInput,
): {
  readonly quality: LoopChangeSideQuality;
  readonly days: readonly LoopChangeDayMetrics[];
} => {
  const days: LoopChangeDayMetrics[] = [];
  let coverageTotal = 0;
  periods.forEach(period => {
    const {sampleSet, ranges} = buildTrendsRangeSummary({
      period,
      expectedSampleIntervalMs: input.expectedSampleIntervalMs,
      thresholds: input.thresholds,
      samples: input.samples.filter(
        sample =>
          sample.timestampMs >= period.startMs &&
          sample.timestampMs < period.endMs,
      ),
    });
    coverageTotal += sampleSet.coveragePercent;
    if (
      ranges === undefined ||
      sampleSet.coveragePercent < MINIMUM_ADEQUATE_COVERAGE_PERCENT
    ) {
      return;
    }
    days.push({
      dayStartMs: period.startMs,
      coveragePercent: sampleSet.coveragePercent,
      timeInRangePercent: ranges.targetPercent,
      belowTargetPercent: ranges.lowPercent + ranges.veryLowPercent,
      veryLowPercent: ranges.veryLowPercent,
      meanGlucoseMgDl: mean(sampleSet.valuesMgDl),
    });
  });
  return {
    days,
    quality: {
      days: days.length,
      candidateDays: periods.length,
      coveragePercent:
        periods.length === 0 ? 0 : roundTo(coverageTotal / periods.length, 1),
    },
  };
};

/**
 * Compares one value per day on each side. Days are the resampled unit because
 * neighbouring CGM readings are not independent of each other.
 */
export const evaluateDailyDifference = (
  before: readonly number[],
  after: readonly number[],
  seed: number,
): LoopChangeMetricEvaluation => {
  const pValue = permutationTest({
    before,
    after,
    random: createSeededRandom(seed),
  });
  const interval = bootstrapDifferenceInterval({
    before,
    after,
    random: createSeededRandom(seed + 1),
  });
  return {
    before: roundTo(mean(before), 1),
    after: roundTo(mean(after), 1),
    difference: roundTo(mean(after) - mean(before), 1),
    plausibleLow: roundTo(interval.low, 1),
    plausibleHigh: roundTo(interval.high, 1),
    pValue,
    withinVariation: pValue >= VARIATION_P_VALUE,
  };
};

/** Describes the days before and after a change. It does not attribute a cause. */
export const evaluateLoopChange = (
  input: EvaluateLoopChangeInput,
): LoopChangeEvaluation => {
  const periods = loopChangeEvaluationDays(input.changedAtMs, input.nowMs);
  const before = evaluateSide(periods.before, input);
  const after = evaluateSide(periods.after, input);
  const base = {
    calculationVersion: 'loop-change-evaluation-v1',
    before: before.quality,
    after: after.quality,
  } as const;
  if (
    before.days.length < MINIMUM_EVALUATION_DAYS ||
    after.days.length < MINIMUM_EVALUATION_DAYS
  ) {
    return {...base, outcome: 'not-enough-data', metrics: undefined};
  }
  // A fixed seed per change keeps the shown range identical between visits.
  const seed = Math.floor(input.changedAtMs / 1000);
  const compare = (
    select: (day: LoopChangeDayMetrics) => number,
  ): LoopChangeMetricEvaluation =>
    evaluateDailyDifference(
      before.days.map(select),
      after.days.map(select),
      seed,
    );
  const metrics = {
    timeInRange: compare(day => day.timeInRangePercent),
    belowTarget: compare(day => day.belowTargetPercent),
    veryLow: compare(day => day.veryLowPercent),
    meanGlucose: compare(day => day.meanGlucoseMgDl),
  };
  const outcome = classifyChangeOutcome({
    deltas: {
      targetRangePercentagePoints: metrics.timeInRange.difference,
      belowTargetPercentagePoints: metrics.belowTarget.difference,
      veryLowPercentagePoints: metrics.veryLow.difference,
    },
    withinVariation: {
      belowTarget: metrics.belowTarget.withinVariation,
      veryLow: metrics.veryLow.withinVariation,
    },
  });
  return outcome === 'not-enough-data'
    ? {...base, outcome, metrics: undefined}
    : {...base, outcome, metrics};
};

export interface LoopChangeContext {
  readonly daysSinceChange: number;
  readonly settling: boolean;
  /** Other changes close enough to share comparison days, including the same save. */
  readonly nearbyChangeCount: number;
  /** False when the loaded history starts inside the comparison window. */
  readonly historyCoversWindow: boolean;
}

/** Context that limits how a comparison around this change can be read. */
export const describeLoopChangeContext = (input: {
  readonly change: {readonly id: string; readonly changedAtMs: number};
  readonly changes: readonly {
    readonly id: string;
    readonly changedAtMs: number;
  }[];
  readonly nowMs: number;
  readonly historyStartMs: number;
}): LoopChangeContext => {
  const {change} = input;
  const changeDay = startOfLocalDay(change.changedAtMs);
  const windowStartMs = moveLocalDays(changeDay, -EVALUATION_WINDOW_DAYS);
  const windowEndMs = moveLocalDays(changeDay, EVALUATION_WINDOW_DAYS + 1);
  const daysSinceChange = Math.max(
    0,
    Math.floor((input.nowMs - change.changedAtMs) / 86_400_000),
  );
  return {
    daysSinceChange,
    settling: daysSinceChange < SETTLING_PERIOD_DAYS,
    nearbyChangeCount: input.changes.filter(
      other =>
        other.id !== change.id &&
        other.changedAtMs >= windowStartMs &&
        other.changedAtMs < windowEndMs,
    ).length,
    historyCoversWindow: input.historyStartMs <= windowStartMs,
  };
};
