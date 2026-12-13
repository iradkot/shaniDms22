import {roundTo} from '../../shared/roundTo';
import {isRecord} from '../../shared/values';
import {
  assertTrendsRangeThresholds,
  isDailyGlucoseValue,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
} from '../../trends';
import {
  buildDailyInsulinSummary,
  getLocalDayPeriod,
  type DailyInsulinSummary,
  type DailyOverview,
} from './overview';

const nonNegative = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;

const percent = (n: unknown): n is number => nonNegative(n) && n <= 100;

const validInsulin = (insulin: DailyInsulinSummary): boolean => {
  if (!isRecord(insulin)) {
    return false;
  }
  if (insulin.quality === 'unavailable') {
    return Object.keys(insulin).length === 1;
  }
  if (
    !['available', 'partial'].includes(insulin.quality) ||
    (insulin.basalEvidence !== undefined &&
      insulin.basalEvidence !== 'recorded') ||
    (insulin.basalCoveredMs !== undefined &&
      !nonNegative(insulin.basalCoveredMs)) ||
    (insulin.basalCoveragePercent !== undefined &&
      !percent(insulin.basalCoveragePercent)) ||
    ('basalEstimated' in insulin && insulin.basalEstimated !== false)
  ) {
    return false;
  }
  // The domain builder validates partial coverage and explicit estimates too.
  const checked = buildDailyInsulinSummary(insulin);
  return insulin.quality === 'available'
    ? checked.quality === 'available' &&
        checked.totalUnits === insulin.totalUnits
    : !('totalUnits' in insulin);
};

const validCoverage = ({
  coverageQuality,
  coveragePercent,
  ranges,
}: DailyOverview) => {
  if (coverageQuality === 'no-data') {
    return coveragePercent === 0 && ranges === undefined;
  }
  if (!percent(coveragePercent) || !ranges) {
    return false;
  }
  const bands = [
    ranges.veryLowPercent,
    ranges.lowPercent,
    ranges.targetPercent,
    ranges.highPercent,
    ranges.veryHighPercent,
  ];
  // Five independently rounded percentages, and quality based on unrounded time.
  return (
    bands.every(percent) &&
    Math.abs(bands.reduce((a, b) => a + b, 0) - 100) < 0.025 &&
    (coverageQuality === 'adequate'
      ? coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT
      : coverageQuality === 'low' &&
        coveragePercent <= MINIMUM_ADEQUATE_COVERAGE_PERCENT)
  );
};

const validMetrics = (day: DailyOverview) => {
  const {
    minimumGlucoseMgDl: min,
    meanGlucoseMgDl: mean,
    maximumGlucoseMgDl: max,
    coefficientOfVariationPercent: cv,
    largestGapMs: gap,
    lastReadingTimestampMs: last,
    observedPeriod: observed,
  } = day;
  // A pre-midnight reading alone can supply elapsed coverage without any in-day metrics.
  if (day.validSampleCount === 0) {
    return [min, mean, max, cv, gap, last].every(value => value === undefined);
  }
  return (
    observed !== undefined &&
    min !== undefined &&
    mean !== undefined &&
    max !== undefined &&
    [min, mean, max].every(isDailyGlucoseValue) &&
    min <= max &&
    roundTo(min) <= mean &&
    mean <= roundTo(max) &&
    nonNegative(cv) &&
    nonNegative(gap) &&
    gap <= observed.endMs - observed.startMs &&
    last !== undefined &&
    Number.isFinite(last) &&
    last >= observed.startMs &&
    last < observed.endMs
  );
};

/** A malformed persisted aggregate is a cache miss. Never repair missing values as zero. */
export const isCachedDailyOverview = (
  value: unknown,
): value is DailyOverview => {
  const day = value as DailyOverview;
  if (
    !isRecord(day) ||
    !isRecord(day.period) ||
    !isRecord(day.observedPeriod)
  ) {
    return false;
  }
  try {
    const {period, observedPeriod: observed, glucoseFreshness: freshness} = day;
    const local = getLocalDayPeriod(period.startMs);
    assertTrendsRangeThresholds(day.thresholds);
    const partial = observed.endMs < period.endMs;
    return (
      period.startMs === local.startMs &&
      period.endMs === local.endMs &&
      observed.startMs === period.startMs &&
      Number.isFinite(observed.endMs) &&
      observed.endMs >= period.startMs &&
      observed.endMs <= period.endMs &&
      day.isPartialDay === partial &&
      [
        day.validSampleCount,
        day.excludedSampleCount,
        day.duplicateSampleCount,
        day.expectedSampleCount,
      ].every(n => Number.isSafeInteger(n) && n >= 0) &&
      (freshness.kind === 'unknown' ||
        ((freshness.kind === 'fresh' || freshness.kind === 'stale') &&
          nonNegative(freshness.fetchedAtMs))) &&
      validCoverage(day) &&
      validMetrics(day) &&
      validInsulin(day.insulinSummary)
    );
  } catch {
    return false;
  }
};
