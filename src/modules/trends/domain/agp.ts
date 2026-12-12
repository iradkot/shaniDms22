import {roundTo} from '../../shared/roundTo';
import {largestSampleGapMs} from '../../shared/sampleGaps';
import {
  assertTrendsTimeZoneOffset,
  prepareTrendsSampleSet,
  sampleCoverage,
  trendsSampleQuality,
  type TrendsSampleQuality,
} from './sampleSet';
import type {
  TrendsCoverageQuality,
  TrendsGlucoseSample,
  TrendsPeriod,
} from './overview';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface AgpHourBucket {
  readonly hour: number;
  readonly sampleCount: number;
  readonly p10MgDl: number | undefined;
  readonly p25MgDl: number | undefined;
  readonly medianMgDl: number | undefined;
  readonly p75MgDl: number | undefined;
  readonly p90MgDl: number | undefined;
}

export type AgpDataQuality = TrendsSampleQuality;

export interface AgpProfile {
  readonly period: TrendsPeriod;
  /** Fixed UTC offset used to assign each reading to a local clock hour. */
  readonly timeZoneOffsetMinutes: number;
  readonly quality: AgpDataQuality;
  readonly buckets: readonly AgpHourBucket[];
  /** Every local calendar day remains inspectable, including days with no data. */
  readonly dailyProfiles: readonly AgpDailyProfile[];
}

export interface AgpDailyPoint {
  readonly timestampMs: number;
  readonly minuteOfDay: number;
  readonly valueMgDl: number;
}

export interface AgpDailyProfile {
  /** Absolute start/end of the local calendar day represented by this row. */
  readonly dayStartMs: number;
  readonly dayEndMs: number;
  readonly sampleCount: number;
  readonly expectedSampleCount: number;
  readonly coveragePercent: number;
  readonly coverageQuality: TrendsCoverageQuality;
  /** Includes visible leading/trailing gaps inside the selected period. */
  readonly largestGapMs: number;
  readonly points: readonly AgpDailyPoint[];
}

export interface BuildAgpProfileInput {
  readonly period: TrendsPeriod;
  readonly expectedSampleIntervalMs: number;
  readonly timeZoneOffsetMinutes: number;
  readonly samples: readonly TrendsGlucoseSample[];
}

const percentile = (
  sortedValues: readonly number[],
  quantile: number,
): number => {
  const position = (sortedValues.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lowerValue = sortedValues[lowerIndex]!;
  const upperValue = sortedValues[upperIndex]!;
  return roundTo(
    lowerValue + (upperValue - lowerValue) * (position - lowerIndex),
  );
};

const localMinuteOfDay = (
  timestampMs: number,
  timeZoneOffsetMinutes: number,
): number => {
  const localMs = timestampMs + timeZoneOffsetMinutes * MINUTE_MS;
  return Math.floor((((localMs % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS);
};

const dailyProfiles = (
  input: BuildAgpProfileInput,
  validSamples: readonly TrendsGlucoseSample[],
): readonly AgpDailyProfile[] => {
  const offsetMs = input.timeZoneOffsetMinutes * MINUTE_MS;
  const firstDayIndex = Math.floor((input.period.startMs + offsetMs) / DAY_MS);
  const lastDayIndex = Math.floor((input.period.endMs - 1 + offsetMs) / DAY_MS);
  // The shared preparation already sorted and clipped these readings. Consume
  // each once as days advance; empty/clipped days still get their own row.
  let sampleIndex = 0;

  return Array.from(
    {length: Math.max(0, lastDayIndex - firstDayIndex + 1)},
    (_, index): AgpDailyProfile => {
      const dayStartMs = (firstDayIndex + index) * DAY_MS - offsetMs;
      const dayEndMs = dayStartMs + DAY_MS;
      const visibleStartMs = Math.max(dayStartMs, input.period.startMs);
      const visibleEndMs = Math.min(dayEndMs, input.period.endMs);
      const points: AgpDailyPoint[] = [];
      while (sampleIndex < validSamples.length) {
        const sample = validSamples[sampleIndex]!;
        const timestampMs = sample.timestampMs;
        if (timestampMs >= visibleEndMs) {
          break;
        }
        points.push({
          timestampMs,
          minuteOfDay: localMinuteOfDay(
            timestampMs,
            input.timeZoneOffsetMinutes,
          ),
          valueMgDl: sample.valueMgDl,
        });
        sampleIndex++;
      }
      const visibleDurationMs = visibleEndMs - visibleStartMs;
      return {
        dayStartMs,
        dayEndMs,
        sampleCount: points.length,
        ...sampleCoverage(
          points.length,
          visibleDurationMs,
          input.expectedSampleIntervalMs,
        ),
        largestGapMs:
          largestSampleGapMs(points, visibleStartMs, visibleEndMs) ??
          visibleDurationMs,
        points,
      };
    },
  );
};

export const buildAgpProfile = (input: BuildAgpProfileInput): AgpProfile => {
  assertTrendsTimeZoneOffset(input.timeZoneOffsetMinutes);
  const prepared = prepareTrendsSampleSet(input);
  const validSamples = prepared.validSamples;
  const valuesByHour = Array.from({length: 24}, () => [] as number[]);
  validSamples.forEach(sample => {
    const minute = localMinuteOfDay(
      sample.timestampMs,
      input.timeZoneOffsetMinutes,
    );
    valuesByHour[Math.floor(minute / 60)]!.push(sample.valueMgDl);
  });

  const buckets = valuesByHour.map((values, hour): AgpHourBucket => {
    const sortedValues = [...values].sort((left, right) => left - right);
    if (sortedValues.length === 0) {
      return {
        hour,
        sampleCount: 0,
        p10MgDl: undefined,
        p25MgDl: undefined,
        medianMgDl: undefined,
        p75MgDl: undefined,
        p90MgDl: undefined,
      };
    }
    return {
      hour,
      sampleCount: sortedValues.length,
      p10MgDl: percentile(sortedValues, 0.1),
      p25MgDl: percentile(sortedValues, 0.25),
      medianMgDl: percentile(sortedValues, 0.5),
      p75MgDl: percentile(sortedValues, 0.75),
      p90MgDl: percentile(sortedValues, 0.9),
    };
  });

  return {
    period: input.period,
    timeZoneOffsetMinutes: input.timeZoneOffsetMinutes,
    quality: trendsSampleQuality(prepared, input.timeZoneOffsetMinutes),
    buckets,
    dailyProfiles: dailyProfiles(input, validSamples),
  };
};
