import {roundTo} from '../../shared/roundTo';
import {
  buildTrendsRangeSummary,
  compactGlucoseRanges,
  isDailyGlucoseValue,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  prepareTrendsSampleSet,
  type CompactGlucoseRanges,
  type TrendsGlucoseSample,
  type TrendsPeriod,
  type TrendsRangeThresholds,
} from '../../trends';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const NIGHT_LOW_MINIMUM_MINUTES = 15;
/** How far from 22:00 a reading may be and still describe the night's start. */
const START_READING_TOLERANCE_MS = 15 * MINUTE_MS;

export interface NightLowEpisode {
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMinutes: number;
  readonly lowestMgDl: number;
}

export interface NightMorningRise {
  readonly riseMgDl: number;
  readonly lowestMgDl: number;
  readonly lowestAtMs: number;
  /** Median of the last half hour, 05:30-06:00. */
  readonly morningMedianMgDl: number;
}

interface NightReportBase {
  readonly nominalPeriod: TrendsPeriod;
  readonly period: TrendsPeriod;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
  readonly validSampleCount: number;
  readonly expectedSampleCount: number;
  readonly coveragePercent: number;
  /** Plottable readings within the elapsed part of the night, oldest first. */
  readonly samples: readonly TrendsGlucoseSample[];
}

export type NightReport =
  | (NightReportBase & {readonly status: 'in-progress'})
  | (NightReportBase & {
      readonly status: 'unavailable';
      readonly reason: 'not-enough-data';
      readonly minimumCoveragePercent: number;
    })
  | (NightReportBase & {
      readonly status: 'available';
      readonly startReading: TrendsGlucoseSample | undefined;
      readonly ranges: CompactGlucoseRanges;
      readonly lowEpisodes: readonly NightLowEpisode[];
      readonly lowest: TrendsGlucoseSample;
      readonly morningRise: NightMorningRise | undefined;
    });

export interface BuildNightReportInput {
  /** The intended 22:00-06:00 night and its already elapsed part. */
  readonly nominalPeriod: TrendsPeriod;
  readonly period: TrendsPeriod;
  readonly expectedSampleIntervalMs: number;
  readonly thresholds: TrendsRangeThresholds;
  readonly samples: readonly TrendsGlucoseSample[];
}

const lowestOf = (
  samples: readonly TrendsGlucoseSample[],
): TrendsGlucoseSample =>
  samples.reduce((lowest, sample) =>
    sample.valueMgDl < lowest.valueMgDl ? sample : lowest,
  );

const medianOf = (samples: readonly TrendsGlucoseSample[]): number => {
  const values = samples.map(s => s.valueMgDl).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2
    ? values[middle]!
    : (values[middle - 1]! + values[middle]!) / 2;
};

/** A data gap ends a run: unobserved minutes never count as low. */
const findLowEpisodes = (
  samples: readonly TrendsGlucoseSample[],
  input: BuildNightReportInput,
): readonly NightLowEpisode[] => {
  const intervalMs = input.expectedSampleIntervalMs;
  const runs: TrendsGlucoseSample[][] = [];
  let run: TrendsGlucoseSample[] = [];
  for (const sample of samples) {
    const last = run[run.length - 1];
    const low = sample.valueMgDl < input.thresholds.targetMinMgDl;
    if (
      last &&
      (!low || sample.timestampMs - last.timestampMs > intervalMs * 2)
    ) {
      runs.push(run);
      run = [];
    }
    if (low) {
      run.push(sample);
    }
  }
  if (run.length) {
    runs.push(run);
  }
  return runs.flatMap(readings => {
    const startMs = readings[0]!.timestampMs;
    // Each reading describes the interval that follows it.
    const endMs = Math.min(
      readings[readings.length - 1]!.timestampMs + intervalMs,
      input.period.endMs,
    );
    const durationMinutes = Math.round((endMs - startMs) / MINUTE_MS);
    return durationMinutes >= NIGHT_LOW_MINIMUM_MINUTES
      ? [
          {
            startMs,
            endMs,
            durationMinutes,
            lowestMgDl: lowestOf(readings).valueMgDl,
          },
        ]
      : [];
  });
};

/** Compares two observed parts of the night. It does not describe a cause. */
const findMorningRise = (
  samples: readonly TrendsGlucoseSample[],
  input: BuildNightReportInput,
): NightMorningRise | undefined => {
  const endMs = input.nominalPeriod.endMs;
  const adequate = (startMs: number) => {
    const prepared = prepareTrendsSampleSet({
      period: {startMs, endMs},
      expectedSampleIntervalMs: input.expectedSampleIntervalMs,
      samples,
    });
    return prepared.coverageQuality === 'adequate'
      ? prepared.validSamples
      : undefined;
  };
  const early = adequate(endMs - 3 * HOUR_MS);
  const last = adequate(endMs - 30 * MINUTE_MS);
  if (!early || !last) {
    return undefined;
  }
  const lowest = lowestOf(early);
  const morningMedianMgDl = medianOf(last);
  return {
    riseMgDl: roundTo(morningMedianMgDl - lowest.valueMgDl, 0),
    lowestMgDl: lowest.valueMgDl,
    lowestAtMs: lowest.timestampMs,
    morningMedianMgDl,
  };
};

/** Factual description of one closing night, without causes or advice. */
export const buildNightReport = (input: BuildNightReportInput): NightReport => {
  const usable = input.samples.filter(sample =>
    isDailyGlucoseValue(sample.valueMgDl),
  );
  const {sampleSet, ranges} = buildTrendsRangeSummary({
    period: input.period,
    expectedSampleIntervalMs: input.expectedSampleIntervalMs,
    thresholds: input.thresholds,
    samples: usable,
  });
  const samples = sampleSet.validSamples;
  const base: NightReportBase = {
    nominalPeriod: input.nominalPeriod,
    period: input.period,
    thresholds: input.thresholds,
    expectedSampleIntervalMs: input.expectedSampleIntervalMs,
    validSampleCount: sampleSet.validSampleCount,
    expectedSampleCount: sampleSet.expectedSampleCount,
    coveragePercent: sampleSet.coveragePercent,
    samples,
  };
  if (input.period.endMs < input.nominalPeriod.endMs) {
    return {...base, status: 'in-progress'};
  }
  if (sampleSet.coverageQuality !== 'adequate' || !ranges) {
    return {
      ...base,
      status: 'unavailable',
      reason: 'not-enough-data',
      minimumCoveragePercent: MINIMUM_ADEQUATE_COVERAGE_PERCENT,
    };
  }
  const distance = (sample: TrendsGlucoseSample): number =>
    Math.abs(sample.timestampMs - input.nominalPeriod.startMs);
  const startReading = usable
    .filter(sample => distance(sample) <= START_READING_TOLERANCE_MS)
    .sort((left, right) => distance(left) - distance(right))[0];
  return {
    ...base,
    status: 'available',
    startReading,
    ranges: compactGlucoseRanges(ranges),
    lowEpisodes: findLowEpisodes(samples, input),
    lowest: lowestOf(samples),
    morningRise: findMorningRise(samples, input),
  };
};
