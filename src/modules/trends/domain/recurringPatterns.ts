import {roundTo} from '../../shared/roundTo';
import {
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  assertTrendsTimeZoneOffset,
  prepareTrendsSampleSet,
  sampleCoverage,
} from './sampleSet';
import type {TrendsGlucoseSample, TrendsPeriod} from './overview';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** International consensus CGM event definition (Battelino et al., 2019). */
export const GLUCOSE_EPISODE_MINIMUM_MS = 15 * MINUTE_MS;
/** A longer silence means neither a run nor a recovery was observed. */
const LONGEST_CONSECUTIVE_GAP_MS = 15 * MINUTE_MS;
/** An episode is not assumed to continue through a longer silence. */
const LONGEST_EPISODE_GAP_MS = 30 * MINUTE_MS;

export const RECURRING_PATTERN_RULES = {
  lowMgDl: 70,
  veryLowMgDl: 54,
  highMgDl: 180,
  veryHighMgDl: 250,
  tightRangeMinMgDl: 70,
  tightRangeMaxMgDl: 140,
  blockHours: 4,
  minimumCoveredDays: 7,
  minimumEpisodeDays: 3,
  minimumEpisodeDayPercent: 30,
  minimumCellReadings: 6,
  minimumLowEpisodes: 3,
  highAfterLowHours: 3,
} as const;

export type GlucoseEpisodeKind = 'low' | 'high';

export interface GlucoseEpisode {
  readonly kind: GlucoseEpisodeKind;
  readonly startMs: number;
  /** First reading of the recovery; undefined when no recovery was observed. */
  readonly endMs: number | undefined;
  /** False when a gap precedes the episode, so its real start is unknown. */
  readonly startObserved: boolean;
  /** Lowest value for a low episode, highest for a high episode. */
  readonly extremeMgDl: number;
}

export interface DetectGlucoseEpisodesInput {
  /** Valid, unique, ascending readings (see prepareTrendsSampleSet). */
  readonly samples: readonly TrendsGlucoseSample[];
  readonly expectedSampleIntervalMs: number;
  readonly kind: GlucoseEpisodeKind;
  /** Level 2 counts episodes <54 or >250; both end back at 70 / 180. */
  readonly level?: 1 | 2;
}

interface Run {
  startMs: number;
  durationMs: number;
  extreme: number;
  startObserved: boolean;
}

/** Counts episodes, never individual readings. */
export const detectGlucoseEpisodes = ({
  samples,
  expectedSampleIntervalMs,
  kind,
  level = 1,
}: DetectGlucoseEpisodesInput): readonly GlucoseEpisode[] => {
  const rules = RECURRING_PATTERN_RULES;
  const low = kind === 'low';
  const isOut = (value: number): boolean =>
    low
      ? value < (level === 2 ? rules.veryLowMgDl : rules.lowMgDl)
      : value > (level === 2 ? rules.veryHighMgDl : rules.highMgDl);
  const isRecovered = (value: number): boolean =>
    low ? value >= rules.lowMgDl : value <= rules.highMgDl;
  const moreExtreme = low ? Math.min : Math.max;
  // CGM timestamps drift by seconds; three 5-minute readings are 15 minutes.
  const requiredMs =
    GLUCOSE_EPISODE_MINIMUM_MS -
    Math.min(MINUTE_MS, expectedSampleIntervalMs / 10);

  const episodes: GlucoseEpisode[] = [];
  let candidate: Run | undefined;
  let active: Run | undefined;
  let recovery: {startMs: number; durationMs: number} | undefined;
  const close = (endMs: number | undefined): void => {
    if (active) {
      episodes.push({
        kind,
        startMs: active.startMs,
        endMs,
        startObserved: active.startObserved,
        extremeMgDl: active.extreme,
      });
    }
    active = undefined;
    recovery = undefined;
  };

  samples.forEach((sample, index) => {
    const {timestampMs, valueMgDl} = sample;
    const previous = samples[index - 1];
    const next = samples[index + 1];
    const gapMs = previous ? timestampMs - previous.timestampMs : Infinity;
    if (gapMs > LONGEST_CONSECUTIVE_GAP_MS) {
      candidate = undefined;
      recovery = undefined;
    }
    if (gapMs > LONGEST_EPISODE_GAP_MS) {
      close(undefined);
    }
    // A reading stands for the time until the next one, capped at one interval.
    const representedMs = Math.min(
      expectedSampleIntervalMs,
      next ? next.timestampMs - timestampMs : Infinity,
    );
    if (active) {
      if (isRecovered(valueMgDl)) {
        recovery = recovery ?? {startMs: timestampMs, durationMs: 0};
        recovery.durationMs += representedMs;
        if (recovery.durationMs >= requiredMs) {
          close(recovery.startMs);
        }
      } else {
        recovery = undefined;
        active.extreme = moreExtreme(active.extreme, valueMgDl);
      }
      return;
    }
    if (!isOut(valueMgDl)) {
      candidate = undefined;
      return;
    }
    const run: Run = candidate ?? {
      startMs: timestampMs,
      durationMs: 0,
      extreme: valueMgDl,
      startObserved: gapMs <= LONGEST_EPISODE_GAP_MS,
    };
    run.durationMs += representedMs;
    run.extreme = moreExtreme(run.extreme, valueMgDl);
    candidate = run;
    if (run.durationMs >= requiredMs && run.startMs !== timestampMs) {
      active = run;
      candidate = undefined;
    }
  });
  close(undefined);
  return episodes;
};

export interface RecurringBlockCount {
  /** Covered days on which at least one episode began inside the block. */
  readonly episodeDays: number;
  readonly recurring: boolean;
}

export interface RecurringTimeBlock {
  readonly startHour: number;
  readonly endHour: number;
  /** Days with at least 70% coverage of this four-hour block. */
  readonly coveredDays: number;
  readonly status: 'ready' | 'not-enough-data';
  readonly low: RecurringBlockCount;
  readonly high: RecurringBlockCount;
}

export interface WeekdayHourCell {
  /** 0 is Sunday. */
  readonly weekday: number;
  readonly hour: number;
  readonly sampleCount: number;
  /** Number of separate dates behind the readings. */
  readonly dayCount: number;
  /** Undefined means "no data": fewer than six readings. */
  readonly lowPercent: number | undefined;
  readonly highPercent: number | undefined;
}

export type HighAfterLowPattern =
  | {
      readonly status: 'not-enough-data';
      readonly evaluatedLowEpisodes: number;
    }
  | {
      readonly status: 'ready';
      /** Low episodes whose following window had at least 70% coverage. */
      readonly evaluatedLowEpisodes: number;
      readonly followedByHigh: number;
      readonly medianPeakMgDl: number | undefined;
    };

export interface RecurringPatterns {
  readonly period: TrendsPeriod;
  readonly timeZoneOffsetMinutes: number;
  readonly validSampleCount: number;
  readonly coveragePercent: number;
  readonly lowEpisodes: readonly GlucoseEpisode[];
  readonly highEpisodes: readonly GlucoseEpisode[];
  readonly veryLowEpisodeCount: number;
  readonly veryHighEpisodeCount: number;
  /** Per seven days of readings; undefined below a 7-day period or 70% coverage. */
  readonly lowEpisodesPerWeek: number | undefined;
  /** Share of readings 70-140 mg/dL inclusive. */
  readonly tightRangePercent: number | undefined;
  readonly blocks: readonly RecurringTimeBlock[];
  /** Sunday-first rows, each with 24 local hours. */
  readonly weekdayHours: readonly (readonly WeekdayHourCell[])[];
  readonly highAfterLow: HighAfterLowPattern;
}

export interface BuildRecurringPatternsInput {
  readonly period: TrendsPeriod;
  readonly expectedSampleIntervalMs: number;
  readonly timeZoneOffsetMinutes: number;
  readonly samples: readonly TrendsGlucoseSample[];
}

export const medianOf = (values: readonly number[]): number | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const buildHighAfterLow = (
  samples: readonly TrendsGlucoseSample[],
  lows: readonly GlucoseEpisode[],
  highs: readonly GlucoseEpisode[],
  intervalMs: number,
): HighAfterLowPattern => {
  let evaluated = 0;
  const peaks: number[] = [];
  lows.forEach((low, index) => {
    if (low.endMs === undefined) {
      return;
    }
    const startMs = low.endMs;
    // A high after the next low belongs to that next low only.
    const endMs = Math.min(
      startMs + RECURRING_PATTERN_RULES.highAfterLowHours * HOUR_MS,
      lows[index + 1]?.startMs ?? Infinity,
    );
    const following = samples.filter(
      sample => sample.timestampMs >= startMs && sample.timestampMs < endMs,
    );
    if (
      sampleCoverage(following.length, endMs - startMs, intervalMs)
        .coverageQuality !== 'adequate'
    ) {
      return;
    }
    evaluated += 1;
    if (highs.some(high => high.startMs >= startMs && high.startMs < endMs)) {
      peaks.push(Math.max(...following.map(sample => sample.valueMgDl)));
    }
  });
  return evaluated < RECURRING_PATTERN_RULES.minimumLowEpisodes
    ? {status: 'not-enough-data', evaluatedLowEpisodes: evaluated}
    : {
        status: 'ready',
        evaluatedLowEpisodes: evaluated,
        followedByHigh: peaks.length,
        medianPeakMgDl: medianOf(peaks),
      };
};

export const buildRecurringPatterns = (
  input: BuildRecurringPatternsInput,
): RecurringPatterns => {
  assertTrendsTimeZoneOffset(input.timeZoneOffsetMinutes);
  const prepared = prepareTrendsSampleSet(input);
  const rules = RECURRING_PATTERN_RULES;
  const samples = prepared.validSamples;
  const intervalMs = input.expectedSampleIntervalMs;
  const offsetMs = input.timeZoneOffsetMinutes * MINUTE_MS;
  // The same fixed offset as every other Trends chart, not the host timezone.
  const local = (timestampMs: number) => {
    const localMs = timestampMs + offsetMs;
    const day = Math.floor(localMs / DAY_MS);
    return {day, hour: Math.floor((localMs - day * DAY_MS) / HOUR_MS)};
  };
  const detect = (kind: GlucoseEpisodeKind, level: 1 | 2) =>
    detectGlucoseEpisodes({
      samples,
      expectedSampleIntervalMs: intervalMs,
      kind,
      level,
    });
  const lowEpisodes = detect('low', 1);
  const highEpisodes = detect('high', 1);

  const blockCount = 24 / rules.blockHours;
  const blockReadings = Array.from(
    {length: blockCount},
    () => new Map<number, number>(),
  );
  const cells = Array.from({length: 7 * 24}, () => ({
    count: 0,
    low: 0,
    high: 0,
    days: new Set<number>(),
  }));
  let tight = 0;
  for (const {timestampMs, valueMgDl} of samples) {
    const {day, hour} = local(timestampMs);
    const readings = blockReadings[Math.floor(hour / rules.blockHours)]!;
    readings.set(day, (readings.get(day) ?? 0) + 1);
    // 1 January 1970 was a Thursday (4 when Sunday is 0).
    const weekday = (((day + 4) % 7) + 7) % 7;
    const cell = cells[weekday * 24 + hour]!;
    cell.count += 1;
    cell.days.add(day);
    if (valueMgDl < rules.lowMgDl) {
      cell.low += 1;
    } else if (valueMgDl > rules.highMgDl) {
      cell.high += 1;
    }
    if (
      valueMgDl >= rules.tightRangeMinMgDl &&
      valueMgDl <= rules.tightRangeMaxMgDl
    ) {
      tight += 1;
    }
  }

  const blocks = blockReadings.map((readings, index): RecurringTimeBlock => {
    const coveredDays = new Set<number>();
    readings.forEach((count, day) => {
      // Always against a full block, so clipped first/last days do not qualify.
      if (
        sampleCoverage(count, rules.blockHours * HOUR_MS, intervalMs)
          .coverageQuality === 'adequate'
      ) {
        coveredDays.add(day);
      }
    });
    const ready = coveredDays.size >= rules.minimumCoveredDays;
    const count = (
      episodes: readonly GlucoseEpisode[],
    ): RecurringBlockCount => {
      const days = new Set<number>();
      for (const episode of episodes) {
        const start = local(episode.startMs);
        if (
          episode.startObserved &&
          Math.floor(start.hour / rules.blockHours) === index &&
          coveredDays.has(start.day)
        ) {
          days.add(start.day);
        }
      }
      return {
        episodeDays: days.size,
        recurring:
          ready &&
          days.size >= rules.minimumEpisodeDays &&
          days.size * 100 >= coveredDays.size * rules.minimumEpisodeDayPercent,
      };
    };
    return {
      startHour: index * rules.blockHours,
      endHour: (index + 1) * rules.blockHours,
      coveredDays: coveredDays.size,
      status: ready ? 'ready' : 'not-enough-data',
      low: count(lowEpisodes),
      high: count(highEpisodes),
    };
  });

  const weekdayHours = Array.from({length: 7}, (_, weekday) =>
    Array.from({length: 24}, (__, hour): WeekdayHourCell => {
      const cell = cells[weekday * 24 + hour]!;
      const enough = cell.count >= rules.minimumCellReadings;
      return {
        weekday,
        hour,
        sampleCount: cell.count,
        dayCount: cell.days.size,
        lowPercent: enough ? roundTo((cell.low / cell.count) * 100) : undefined,
        highPercent: enough
          ? roundTo((cell.high / cell.count) * 100)
          : undefined,
      };
    }),
  );

  const daysOfReadings =
    ((input.period.endMs - input.period.startMs) / DAY_MS) *
    (prepared.coveragePercent / 100);
  const rateAvailable =
    prepared.coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT &&
    input.period.endMs - input.period.startMs >=
      rules.minimumCoveredDays * DAY_MS;

  return {
    period: input.period,
    timeZoneOffsetMinutes: input.timeZoneOffsetMinutes,
    validSampleCount: prepared.validSampleCount,
    coveragePercent: prepared.coveragePercent,
    lowEpisodes,
    highEpisodes,
    veryLowEpisodeCount: detect('low', 2).length,
    veryHighEpisodeCount: detect('high', 2).length,
    lowEpisodesPerWeek: rateAvailable
      ? roundTo((lowEpisodes.length / daysOfReadings) * 7, 1)
      : undefined,
    tightRangePercent:
      samples.length > 0 ? roundTo((tight / samples.length) * 100) : undefined,
    blocks,
    weekdayHours,
    highAfterLow: buildHighAfterLow(
      samples,
      lowEpisodes,
      highEpisodes,
      intervalMs,
    ),
  };
};
