import {largestSampleGapMs} from '../../shared/sampleGaps';
import {roundTo} from '../../shared/roundTo';
import type {
  TrendsCoverageQuality,
  TrendsDurationQuality,
  TrendsGlucoseSample,
  TrendsInterpretationQuality,
  TrendsPeriod,
} from './overview';

export const MINIMUM_ADEQUATE_COVERAGE_PERCENT = 70;
export const MINIMUM_REPRESENTATIVE_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

export class TrendsOverviewInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrendsOverviewInputError';
  }
}

export interface TrendsSampleQuality {
  readonly daysWithData: number;
  readonly validSampleCount: number;
  readonly excludedSampleCount: number;
  readonly duplicateSampleCount: number;
  readonly expectedSampleCount: number;
  readonly coveragePercent: number;
  readonly coverageQuality: TrendsCoverageQuality;
  readonly durationQuality: TrendsDurationQuality;
  readonly interpretationQuality: TrendsInterpretationQuality;
  readonly largestGapMs: number | undefined;
  readonly lastReadingTimestampMs: number | undefined;
}

export interface PreparedTrendsSampleSet
  extends Omit<TrendsSampleQuality, 'daysWithData'> {
  readonly validSamples: readonly TrendsGlucoseSample[];
  readonly valuesMgDl: readonly number[];
}

export interface PrepareTrendsSampleSetInput {
  readonly period: TrendsPeriod;
  readonly expectedSampleIntervalMs: number;
  readonly samples: readonly TrendsGlucoseSample[];
}

export const assertTrendsPeriod = (period: TrendsPeriod): void => {
  if (!Number.isFinite(period.startMs) || !Number.isFinite(period.endMs)) {
    throw new TrendsOverviewInputError('Period bounds must be finite.');
  }
  if (period.endMs <= period.startMs) {
    throw new TrendsOverviewInputError(
      'The Trends period must end after it starts.',
    );
  }
};

export const assertTrendsSampleInterval = (intervalMs: number): void => {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new TrendsOverviewInputError(
      'Expected sample interval must be positive.',
    );
  }
};

export const assertTrendsTimeZoneOffset = (minutes: number): void => {
  if (!Number.isInteger(minutes) || Math.abs(minutes) > 14 * 60) {
    throw new TrendsOverviewInputError(
      'The time-zone offset must be a whole number of minutes between -840 and 840.',
    );
  }
};

/** Fixed offsets are used for Trends charts, independent of the host timezone. */
export const countDaysWithData = (
  samples: readonly TrendsGlucoseSample[],
  offsetMinutes: number,
): number => {
  const offsetMs = offsetMinutes * 60_000;
  const days = new Set<number>();
  for (const sample of samples) {
    days.add(Math.floor((sample.timestampMs + offsetMs) / 86_400_000));
  }
  return days.size;
};

export const trendsSampleQuality = (
  prepared: PreparedTrendsSampleSet,
  offsetMinutes: number,
): TrendsSampleQuality => ({
  daysWithData: countDaysWithData(prepared.validSamples, offsetMinutes),
  validSampleCount: prepared.validSampleCount,
  excludedSampleCount: prepared.excludedSampleCount,
  duplicateSampleCount: prepared.duplicateSampleCount,
  expectedSampleCount: prepared.expectedSampleCount,
  coveragePercent: prepared.coveragePercent,
  coverageQuality: prepared.coverageQuality,
  durationQuality: prepared.durationQuality,
  interpretationQuality: prepared.interpretationQuality,
  largestGapMs: prepared.largestGapMs,
  lastReadingTimestampMs: prepared.lastReadingTimestampMs,
});

/** Sample-count coverage for a half-open interval, distinct from elapsed coverage. */
export const sampleCoverage = (
  count: number,
  durationMs: number,
  intervalMs: number,
) => {
  const expectedSampleCount = Math.max(1, Math.ceil(durationMs / intervalMs));
  const rawCoveragePercent = Math.min(100, (count / expectedSampleCount) * 100);
  const coverageQuality: TrendsCoverageQuality =
    count === 0
      ? 'no-data'
      : rawCoveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT
      ? 'adequate'
      : 'low';
  return {
    expectedSampleCount,
    coveragePercent: roundTo(rawCoveragePercent),
    coverageQuality,
  };
};

/**
 * One integrity boundary shared by every Trends calculation.
 *
 * It filters, deduplicates, orders, and rates the source readings once so a
 * new metric cannot accidentally use different coverage or weighting rules.
 */
export const prepareTrendsSampleSet = (
  input: PrepareTrendsSampleSetInput,
): PreparedTrendsSampleSet => {
  assertTrendsPeriod(input.period);
  assertTrendsSampleInterval(input.expectedSampleIntervalMs);

  const samplesByTimestamp = new Map<number, TrendsGlucoseSample>();
  let excludedSampleCount = 0;
  let duplicateSampleCount = 0;
  input.samples.forEach(sample => {
    const valid =
      Number.isFinite(sample.timestampMs) &&
      sample.timestampMs >= input.period.startMs &&
      sample.timestampMs < input.period.endMs &&
      Number.isFinite(sample.valueMgDl) &&
      sample.valueMgDl > 0;
    if (!valid) {
      excludedSampleCount += 1;
      return;
    }
    if (samplesByTimestamp.has(sample.timestampMs)) {
      duplicateSampleCount += 1;
      return;
    }
    samplesByTimestamp.set(sample.timestampMs, sample);
  });

  const validSamples = Array.from(samplesByTimestamp.values()).sort(
    (left, right) => left.timestampMs - right.timestampMs,
  );
  const valuesMgDl = validSamples.map(sample => sample.valueMgDl);
  const periodDurationMs = input.period.endMs - input.period.startMs;
  const coverage = sampleCoverage(
    validSamples.length,
    periodDurationMs,
    input.expectedSampleIntervalMs,
  );
  const durationQuality: TrendsDurationQuality =
    periodDurationMs >= MINIMUM_REPRESENTATIVE_DURATION_MS
      ? 'representative'
      : 'short';
  const interpretationQuality: TrendsInterpretationQuality =
    validSamples.length === 0
      ? 'no-data'
      : coverage.coverageQuality === 'adequate' &&
        durationQuality === 'representative'
      ? 'representative'
      : 'partial';

  return {
    validSamples,
    valuesMgDl,
    validSampleCount: validSamples.length,
    excludedSampleCount,
    duplicateSampleCount,
    ...coverage,
    durationQuality,
    interpretationQuality,
    largestGapMs: largestSampleGapMs(
      validSamples,
      input.period.startMs,
      input.period.endMs,
    ),
    lastReadingTimestampMs:
      validSamples.length > 0
        ? validSamples[validSamples.length - 1]!.timestampMs
        : undefined,
  };
};
