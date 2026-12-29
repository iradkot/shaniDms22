import {roundTo} from '../../shared/roundTo';
import {largestSampleGapMs} from '../../shared/sampleGaps';
import {
  assertTrendsTimeZoneOffset,
  prepareTrendsSampleSet,
  sampleCoverage,
} from './sampleSet';
import {medianOf, type BuildRecurringPatternsInput} from './recurringPatterns';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const OVERNIGHT_PATTERN_RULES = {
  startHour: 3,
  endHour: 7,
  riseMgDl: 20,
  minimumNights: 5,
  longestGapMinutes: 30,
} as const;

export interface OvernightChange {
  /** Local midnight at the start of the night's calendar date. */
  readonly dayStartMs: number;
  readonly earlyMedianMgDl: number;
  readonly morningMedianMgDl: number;
  readonly deltaMgDl: number;
}

export type OvernightPattern =
  | {
      readonly status: 'not-enough-data';
      readonly nights: readonly OvernightChange[];
    }
  | {
      readonly status: 'ready';
      readonly nights: readonly OvernightChange[];
      readonly medianDeltaMgDl: number;
      /** Nights on which the change was at least +20 mg/dL. */
      readonly roseNights: number;
    };

/**
 * Observed change between the 03:00-04:00 and 06:00-07:00 medians.
 * Nights below 70% coverage or with a gap over 30 minutes are left out.
 */
export const buildOvernightPattern = (
  input: BuildRecurringPatternsInput,
): OvernightPattern => {
  assertTrendsTimeZoneOffset(input.timeZoneOffsetMinutes);
  const rules = OVERNIGHT_PATTERN_RULES;
  const {validSamples} = prepareTrendsSampleSet(input);
  const offsetMs = input.timeZoneOffsetMinutes * MINUTE_MS;
  const byDay = new Map<number, (typeof validSamples)[number][]>();
  for (const sample of validSamples) {
    const localMs = sample.timestampMs + offsetMs;
    const day = Math.floor(localMs / DAY_MS);
    const hour = (localMs - day * DAY_MS) / HOUR_MS;
    if (hour >= rules.startHour && hour < rules.endHour) {
      const night = byDay.get(day) ?? [];
      night.push(sample);
      byDay.set(day, night);
    }
  }

  const nights: OvernightChange[] = [];
  byDay.forEach((samples, day) => {
    const dayStartMs = day * DAY_MS - offsetMs;
    const startMs = dayStartMs + rules.startHour * HOUR_MS;
    const endMs = dayStartMs + rules.endHour * HOUR_MS;
    const gapMs = largestSampleGapMs(samples, startMs, endMs) ?? Infinity;
    const coverage = sampleCoverage(
      samples.length,
      endMs - startMs,
      input.expectedSampleIntervalMs,
    );
    if (
      coverage.coverageQuality !== 'adequate' ||
      gapMs > rules.longestGapMinutes * MINUTE_MS
    ) {
      return;
    }
    const medianBetween = (fromMs: number, toMs: number) =>
      medianOf(
        samples
          .filter(
            sample => sample.timestampMs >= fromMs && sample.timestampMs < toMs,
          )
          .map(sample => sample.valueMgDl),
      );
    const early = medianBetween(startMs, startMs + HOUR_MS);
    const morning = medianBetween(endMs - HOUR_MS, endMs);
    if (early !== undefined && morning !== undefined) {
      nights.push({
        dayStartMs,
        earlyMedianMgDl: early,
        morningMedianMgDl: morning,
        deltaMgDl: roundTo(morning - early),
      });
    }
  });

  const medianDelta = medianOf(nights.map(night => night.deltaMgDl));
  return nights.length < rules.minimumNights || medianDelta === undefined
    ? {status: 'not-enough-data', nights}
    : {
        status: 'ready',
        nights,
        medianDeltaMgDl: roundTo(medianDelta),
        roseNights: nights.filter(night => night.deltaMgDl >= rules.riseMgDl)
          .length,
      };
};
