import type {TrendsGlucoseSample} from '../trends';
import type {HypoInvestigationEvent} from './domain';

/**
 * What was recorded around each low, and what recurs across lows.
 *
 * Every label states that a record exists near a low. None states a cause.
 * Missing records are never read as "nothing happened".
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Also keeps automatic micro-boluses from marking almost every low. */
export const LOW_CONTEXT_MIN_BOLUS_UNITS = 1;
export const LOW_CONTEXT_BOLUS_WINDOW_MS = 3 * HOUR_MS;
export const LOW_CONTEXT_ACTIVITY_WINDOW_MS = 6 * HOUR_MS;
export const LOW_CONTEXT_OVERNIGHT_WINDOW_MS = 4 * HOUR_MS;
export const LOW_CONTEXT_REBOUND_WINDOW_MS = 2 * HOUR_MS;
/** Insulin logging must be visibly active this long before a low. */
export const LOW_CONTEXT_EVIDENCE_WINDOW_MS = DAY_MS;
export const LOW_CONTEXT_MIN_LOWS = 3;
const MIN_REPEATS = 2;
const TOP_COUNT = 3;
const MIN_REBOUND_COVERAGE = 0.7;
const OVERNIGHT_END_MINUTE = 6 * 60;

/** Order breaks ties between equally frequent labels. */
export const LOW_CONTEXT_FACTS = [
  'bolus-before',
  'stacked-boluses',
  'after-activity',
  'overnight-no-recent-treatment',
  'rebound-high-after',
] as const;
export type LowContextFact = (typeof LOW_CONTEXT_FACTS)[number];
/** `unknown`: insulin records around this low are missing or unusable. */
export type LowContextLabel = LowContextFact | 'unknown';

export const LOW_TIME_BLOCKS = [
  'night',
  'morning',
  'afternoon',
  'evening',
] as const;
export type LowTimeBlock = (typeof LOW_TIME_BLOCKS)[number];

export interface LowContextRecords {
  /** Loaded periods. A failed or outdated treatment read is not available. */
  readonly coverage: readonly {
    readonly startMs: number;
    readonly endMs: number;
    readonly treatmentsAvailable: boolean;
  }[];
  readonly boluses: readonly {
    readonly timestampMs: number;
    readonly units: number;
  }[];
  /** Any insulin record, including basal. It only proves logging was active. */
  readonly insulinRecordTimesMs: readonly number[];
  readonly carbTimesMs: readonly number[];
  readonly activityEndTimesMs: readonly number[];
}

export interface LowContext {
  readonly eventId: string;
  readonly startMs: number;
  /** Local minute of day at which the low began. */
  readonly startMinute: number;
  readonly block: LowTimeBlock;
  readonly labels: readonly LowContextLabel[];
  /** Labels whose presence or absence could be checked for this low. */
  readonly checked: readonly LowContextFact[];
}

export interface BuildLowContextsInput {
  readonly events: readonly HypoInvestigationEvent[];
  readonly samples: readonly TrendsGlucoseSample[];
  readonly records: LowContextRecords;
  readonly highThresholdMgDl: number;
  readonly expectedSampleIntervalMs: number;
  /** Defaults to the device time zone, as event times in the view do. */
  readonly minuteOfDay?: (timestampMs: number) => number;
}

export interface LowContextPattern {
  readonly fact: LowContextFact;
  readonly count: number;
  /** Lows for which this fact could be checked; the honest denominator. */
  readonly checkedCount: number;
  readonly byBlock: Readonly<Record<LowTimeBlock, number>>;
  /** The block holding more than half of these lows, if there is one. */
  readonly dominantBlock?: LowTimeBlock;
}

export interface LowContextSummary {
  readonly status: 'ready' | 'not-enough-data';
  readonly lowCount: number;
  /** Lows without usable insulin records. */
  readonly unknownCount: number;
  readonly byBlock: Readonly<Record<LowTimeBlock, number>>;
  /** Every fact, most frequent first. Empty when there are too few lows. */
  readonly patterns: readonly LowContextPattern[];
  /** At most three patterns that recur and could be checked often enough. */
  readonly top: readonly LowContextPattern[];
}

export const localMinuteOfDay = (timestampMs: number): number => {
  const date = new Date(timestampMs);
  return date.getHours() * 60 + date.getMinutes();
};

const blockOf = (minute: number): LowTimeBlock =>
  minute < 6 * 60
    ? 'night'
    : minute < 12 * 60
      ? 'morning'
      : minute < 18 * 60
        ? 'afternoon'
        : 'evening';

/** True when loaded, usable periods cover the whole span without a hole. */
const covers = (
  coverage: LowContextRecords['coverage'],
  startMs: number,
  endMs: number,
): boolean => {
  let reachedMs = startMs;
  [...coverage]
    .sort((left, right) => left.startMs - right.startMs)
    .forEach(period => {
      if (period.startMs <= reachedMs && period.endMs > reachedMs) {
        reachedMs = period.endMs;
      }
    });
  return reachedMs > endMs;
};

export const buildLowContexts = (
  input: BuildLowContextsInput,
): readonly LowContext[] => {
  const {records} = input;
  const minuteOfDay = input.minuteOfDay ?? localMinuteOfDay;
  const treatmentCoverage = records.coverage.filter(
    period => period.treatmentsAvailable,
  );
  const between = (value: number, startMs: number, endMs: number): boolean =>
    value >= startMs && value <= endMs;

  return input.events.map(event => {
    const {startMs, nadirTimestampMs: nadirMs, endMs} = event;
    const startMinute = minuteOfDay(startMs);
    const labels: LowContextLabel[] = [];
    const checked: LowContextFact[] = [];
    const check = (fact: LowContextFact, present: boolean): void => {
      checked.push(fact);
      if (present) {
        labels.push(fact);
      }
    };

    const evidenceStartMs = startMs - LOW_CONTEXT_EVIDENCE_WINDOW_MS;
    const insulinKnown =
      covers(
        treatmentCoverage,
        Math.min(
          nadirMs - LOW_CONTEXT_BOLUS_WINDOW_MS,
          startMs - LOW_CONTEXT_OVERNIGHT_WINDOW_MS,
        ),
        nadirMs,
      ) &&
      records.insulinRecordTimesMs.some(time =>
        between(time, evidenceStartMs, startMs),
      );

    if (insulinKnown) {
      const bolusCount = records.boluses.filter(
        bolus =>
          bolus.units >= LOW_CONTEXT_MIN_BOLUS_UNITS &&
          between(
            bolus.timestampMs,
            nadirMs - LOW_CONTEXT_BOLUS_WINDOW_MS,
            nadirMs,
          ),
      ).length;
      check('bolus-before', bolusCount >= 1);
      check('stacked-boluses', bolusCount >= 2);
      // Measured to the start: carbs taken for the low itself must not count.
      const quietStartMs = startMs - LOW_CONTEXT_OVERNIGHT_WINDOW_MS;
      check(
        'overnight-no-recent-treatment',
        startMinute < OVERNIGHT_END_MINUTE &&
          !records.boluses.some(
            bolus =>
              bolus.units > 0 &&
              between(bolus.timestampMs, quietStartMs, startMs),
          ) &&
          !records.carbTimesMs.some(time =>
            between(time, quietStartMs, startMs),
          ),
      );
    }

    const activityStartMs = nadirMs - LOW_CONTEXT_ACTIVITY_WINDOW_MS;
    if (covers(records.coverage, activityStartMs, nadirMs)) {
      check(
        'after-activity',
        records.activityEndTimesMs.some(time =>
          between(time, activityStartMs, nadirMs),
        ),
      );
    }

    const after = input.samples.filter(
      sample =>
        sample.timestampMs > endMs &&
        sample.timestampMs <= endMs + LOW_CONTEXT_REBOUND_WINDOW_MS,
    );
    const expectedAfter =
      LOW_CONTEXT_REBOUND_WINDOW_MS / input.expectedSampleIntervalMs;
    if (
      new Set(after.map(sample => sample.timestampMs)).size >=
      expectedAfter * MIN_REBOUND_COVERAGE
    ) {
      check(
        'rebound-high-after',
        after.some(sample => sample.valueMgDl > input.highThresholdMgDl),
      );
    }

    if (!insulinKnown) {
      labels.push('unknown');
    }
    return {
      eventId: event.id,
      startMs,
      startMinute,
      block: blockOf(startMinute),
      labels,
      checked,
    };
  });
};

const countBlocks = (
  contexts: readonly LowContext[],
): Readonly<Record<LowTimeBlock, number>> => {
  const counts = {night: 0, morning: 0, afternoon: 0, evening: 0};
  contexts.forEach(context => {
    counts[context.block] += 1;
  });
  return counts;
};

/** Counts what recurs. Pass a 14- or 30-day period to limit which lows count. */
export const summarizeLowContexts = (
  allContexts: readonly LowContext[],
  period?: {readonly startMs: number; readonly endMs: number},
): LowContextSummary => {
  const contexts =
    period === undefined
      ? allContexts
      : allContexts.filter(
          context =>
            context.startMs >= period.startMs &&
            context.startMs <= period.endMs,
        );
  const base = {
    lowCount: contexts.length,
    unknownCount: contexts.filter(context => context.labels.includes('unknown'))
      .length,
    byBlock: countBlocks(contexts),
  };
  if (contexts.length < LOW_CONTEXT_MIN_LOWS) {
    return {...base, status: 'not-enough-data', patterns: [], top: []};
  }

  const patterns = LOW_CONTEXT_FACTS.map((fact): LowContextPattern => {
    const matching = contexts.filter(context => context.labels.includes(fact));
    const byBlock = countBlocks(matching);
    const dominantBlock = LOW_TIME_BLOCKS.find(
      block =>
        byBlock[block] >= MIN_REPEATS && byBlock[block] * 2 > matching.length,
    );
    return {
      fact,
      count: matching.length,
      checkedCount: contexts.filter(context => context.checked.includes(fact))
        .length,
      byBlock,
      ...(dominantBlock === undefined ? {} : {dominantBlock}),
    };
  }).sort((left, right) => right.count - left.count);

  return {
    ...base,
    status: 'ready',
    patterns,
    top: patterns
      .filter(
        pattern =>
          pattern.count >= MIN_REPEATS &&
          pattern.checkedCount >= LOW_CONTEXT_MIN_LOWS,
      )
      .slice(0, TOP_COUNT),
  };
};
