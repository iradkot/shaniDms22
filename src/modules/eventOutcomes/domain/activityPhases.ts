import {largestSampleGapMs} from '../../shared/sampleGaps';
import {roundTo} from '../../shared/roundTo';
import type {
  EventOutcomeContextEvent,
  EventOutcomeGlucoseSample,
} from './outcome';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const BASELINE_MS = 30 * MINUTE_MS;
const START_TOLERANCE_MS = 10 * MINUTE_MS;
const MINIMUM_COVERAGE_PERCENT = 70;
const LOW_MG_DL = 70;
const VERY_LOW_MG_DL = 54;

export const ACTIVITY_AFTER_PHASE_END_MS = 2 * HOUR_MS;
export const ACTIVITY_LATE_PHASE_START_MS = 6 * HOUR_MS;
export const ACTIVITY_LATE_PHASE_END_MS = 12 * HOUR_MS;
export const ACTIVITY_REPEATED_WINDOW_DAYS = 60;
export const ACTIVITY_REPEATED_MINIMUM_SESSIONS = 3;

export type ActivityPhaseKey = 'during' | 'after' | 'late';

export interface ActivityPhaseSubject {
  readonly id: string;
  /** Stable Activity Category from the Journal Entry. */
  readonly category: string;
  readonly customName?: string;
  readonly startedAtMs: number;
  /** Omitted for an Ongoing Activity. */
  readonly endedAtMs?: number;
}

export interface ActivityLoadSample {
  readonly timestampMs: number;
  readonly iobUnits?: number;
}

interface ActivityPhaseWindow {
  readonly key: ActivityPhaseKey;
  readonly startMs: number;
  readonly endMs: number;
}

export interface AvailableActivityPhase extends ActivityPhaseWindow {
  readonly status: 'available';
  readonly coveragePercent: number;
  readonly lowestMgDl: number;
  readonly lowestTimestampMs: number;
  readonly minutesBelow70: number;
  readonly minutesBelow54: number;
  /** Last reading of the phase minus the pre-activity baseline. */
  readonly changeFromBaselineMgDl: number | null;
}

export type ActivityPhase =
  | AvailableActivityPhase
  | (ActivityPhaseWindow & {
      readonly status: 'unavailable';
      readonly coveragePercent: number;
    })
  /** The window has not fully elapsed. `endMs` says when it will have. */
  | (ActivityPhaseWindow & {readonly status: 'not_yet'});

export interface ActivityPhaseOutcome {
  readonly subject: ActivityPhaseSubject;
  readonly ongoing: boolean;
  readonly baselineMgDl: number | null;
  readonly startMgDl: number | null;
  readonly startIobUnits: number | null;
  readonly during: ActivityPhase;
  /** Absent for an Ongoing Activity: these windows are anchored to its end. */
  readonly after?: ActivityPhase;
  readonly late?: ActivityPhase;
  /** Food or another activity recorded while this activity was under way. */
  readonly overlapDuringCount: number;
}

export interface BuildActivityPhaseOutcomeInput {
  readonly subject: ActivityPhaseSubject;
  readonly glucoseSamples: readonly EventOutcomeGlucoseSample[];
  readonly activeLoadSamples?: readonly ActivityLoadSample[];
  readonly contextEvents?: readonly EventOutcomeContextEvent[];
  readonly expectedSampleIntervalMs: number;
  readonly nowMs: number;
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
};

const nearest = <T extends {readonly timestampMs: number}>(
  samples: readonly T[],
  targetMs: number,
): T | undefined => {
  let best: T | undefined;
  samples.forEach(sample => {
    const distance = Math.abs(sample.timestampMs - targetMs);
    if (
      distance <= START_TOLERANCE_MS &&
      (best === undefined || distance < Math.abs(best.timestampMs - targetMs))
    ) {
      best = sample;
    }
  });
  return best;
};

/**
 * One sampling interval per reading, shortened when the next reading arrives
 * sooner, so duplicate uploads or one-minute sensors are not counted twice.
 */
const coveredMs = (
  samples: readonly EventOutcomeGlucoseSample[],
  intervalMs: number,
  phaseDurationMs: number,
  include: (sample: EventOutcomeGlucoseSample) => boolean = () => true,
): number => {
  let total = 0;
  samples.forEach((sample, index) => {
    if (!include(sample)) {
      return;
    }
    const next = samples[index + 1];
    total +=
      next === undefined
        ? intervalMs
        : Math.min(intervalMs, next.timestampMs - sample.timestampMs);
  });
  return Math.min(total, phaseDurationMs);
};

const buildPhase = (
  window: ActivityPhaseWindow & {readonly includeStart: boolean},
  samples: readonly EventOutcomeGlucoseSample[],
  baselineMgDl: number | null,
  intervalMs: number,
  nowMs: number,
): ActivityPhase => {
  const {key, startMs, endMs} = window;
  if (nowMs < endMs) {
    return {key, startMs, endMs, status: 'not_yet'};
  }
  const inPhase = samples.filter(
    ({timestampMs}) =>
      (window.includeStart ? timestampMs >= startMs : timestampMs > startMs) &&
      timestampMs <= endMs,
  );
  const durationMs = Math.max(intervalMs, endMs - startMs);
  const coveragePercent = roundTo(
    (coveredMs(inPhase, intervalMs, durationMs) / durationMs) * 100,
  );
  const gapMs = largestSampleGapMs(inPhase, startMs, endMs);
  const first = inPhase[0];
  if (
    first === undefined ||
    gapMs === undefined ||
    gapMs > intervalMs * 3 ||
    coveragePercent < MINIMUM_COVERAGE_PERCENT
  ) {
    return {key, startMs, endMs, status: 'unavailable', coveragePercent};
  }
  const lowest = inPhase.reduce(
    (best, sample) => (sample.valueMgDl < best.valueMgDl ? sample : best),
    first,
  );
  const last = inPhase[inPhase.length - 1]!;
  const minutesBelow = (threshold: number): number =>
    Math.round(
      coveredMs(
        inPhase,
        intervalMs,
        durationMs,
        sample => sample.valueMgDl < threshold,
      ) / MINUTE_MS,
    );
  return {
    key,
    startMs,
    endMs,
    status: 'available',
    coveragePercent,
    lowestMgDl: lowest.valueMgDl,
    lowestTimestampMs: lowest.timestampMs,
    minutesBelow70: minutesBelow(LOW_MG_DL),
    minutesBelow54: minutesBelow(VERY_LOW_MG_DL),
    changeFromBaselineMgDl:
      baselineMgDl === null ? null : roundTo(last.valueMgDl - baselineMgDl),
  };
};

/**
 * Describes glucose during an activity, in the two hours after it, and in the
 * 6–12 hour window after it. It reports observations and never a cause.
 */
export const buildActivityPhaseOutcome = (
  input: BuildActivityPhaseOutcomeInput,
): ActivityPhaseOutcome => {
  const {subject, expectedSampleIntervalMs: intervalMs, nowMs} = input;
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new Error('Activity phase sample interval must be positive.');
  }
  if (
    !Number.isFinite(subject.startedAtMs) ||
    !Number.isFinite(nowMs) ||
    (subject.endedAtMs !== undefined &&
      (!Number.isFinite(subject.endedAtMs) ||
        subject.endedAtMs < subject.startedAtMs))
  ) {
    throw new Error('Activity phase subject time is invalid.');
  }
  const startMs = subject.startedAtMs;
  const ongoing = subject.endedAtMs === undefined;
  const endMs = subject.endedAtMs ?? Math.max(startMs, nowMs);

  const byTimestamp = new Map<number, EventOutcomeGlucoseSample>();
  input.glucoseSamples.forEach(sample => {
    if (
      Number.isFinite(sample.timestampMs) &&
      Number.isFinite(sample.valueMgDl) &&
      sample.valueMgDl > 0 &&
      !byTimestamp.has(sample.timestampMs)
    ) {
      byTimestamp.set(sample.timestampMs, sample);
    }
  });
  const samples = [...byTimestamp.values()].sort(
    (left, right) => left.timestampMs - right.timestampMs,
  );
  const baselineMgDl = median(
    samples
      .filter(
        ({timestampMs}) =>
          timestampMs >= startMs - BASELINE_MS && timestampMs <= startMs,
      )
      .map(({valueMgDl}) => valueMgDl),
  );
  const loads = (input.activeLoadSamples ?? []).filter(
    (sample): sample is {timestampMs: number; iobUnits: number} =>
      Number.isFinite(sample.timestampMs) &&
      sample.iobUnits !== undefined &&
      Number.isFinite(sample.iobUnits),
  );
  const phase = (
    key: ActivityPhaseKey,
    phaseStartMs: number,
    phaseEndMs: number,
  ): ActivityPhase =>
    buildPhase(
      {
        key,
        startMs: phaseStartMs,
        endMs: phaseEndMs,
        includeStart: key === 'during',
      },
      samples,
      baselineMgDl,
      intervalMs,
      nowMs,
    );

  return {
    subject,
    ongoing,
    baselineMgDl,
    startMgDl: nearest(samples, startMs)?.valueMgDl ?? null,
    startIobUnits: nearest(loads, startMs)?.iobUnits ?? null,
    during: phase('during', startMs, endMs),
    ...(ongoing
      ? {}
      : {
          after: phase('after', endMs, endMs + ACTIVITY_AFTER_PHASE_END_MS),
          late: phase(
            'late',
            endMs + ACTIVITY_LATE_PHASE_START_MS,
            endMs + ACTIVITY_LATE_PHASE_END_MS,
          ),
        }),
    // Treatments are not counted: automated Loop deliveries arrive as ordinary
    // treatments and would mark every closed-loop session as overlapping.
    overlapDuringCount: (input.contextEvents ?? []).filter(
      event =>
        event.kind !== 'treatment' &&
        event.relatedToSubject !== true &&
        event.id !== subject.id &&
        event.timestampMs <= endMs &&
        (event.endTimestampMs ?? event.timestampMs) >= startMs,
    ).length,
  };
};

export type ActivityLowCount =
  | {
      readonly status: 'available';
      readonly sampleSize: number;
      readonly sessionsBelow70: number;
    }
  | {readonly status: 'not_enough'; readonly sampleSize: number};

export type ActivityChangeObservation =
  | {
      readonly status: 'available';
      readonly sampleSize: number;
      readonly medianMgDl: number;
      readonly minimumMgDl: number;
      readonly maximumMgDl: number;
    }
  | {readonly status: 'not_enough'; readonly sampleSize: number};

export interface ActivityRepeatedObservation {
  readonly interpretation: 'descriptive_observation';
  readonly category: string;
  readonly windowDays: number;
  readonly minimumSampleSize: number;
  /** Completed sessions of this category inside the window. */
  readonly sessionCount: number;
  /** Calendar span, in days, between the first and last of those sessions. */
  readonly spanDays: number;
  /** Sessions left out of the change because of Overlapping Context. */
  readonly overlapExcludedCount: number;
  readonly duringChange: ActivityChangeObservation;
  readonly lows: Readonly<Record<ActivityPhaseKey, ActivityLowCount>>;
}

const normalizedName = (name: string | undefined): string =>
  name?.trim().toLocaleLowerCase().replace(/\s+/g, ' ') ?? '';

/** "Other" activities are only alike when the person gave them the same name. */
export const isSameActivityGroup = (
  left: Pick<ActivityPhaseSubject, 'category' | 'customName'>,
  right: Pick<ActivityPhaseSubject, 'category' | 'customName'>,
): boolean =>
  left.category === right.category &&
  (left.category !== 'other' ||
    normalizedName(left.customName) === normalizedName(right.customName));

/**
 * Groups completed sessions of one Activity Category. Overlapping Context
 * removes a session from the glucose change, but not from the low counts:
 * dropping sessions with rescue carbohydrates would hide the lows themselves.
 */
export const buildActivityRepeatedObservation = (input: {
  readonly group: Pick<ActivityPhaseSubject, 'category' | 'customName'>;
  readonly outcomes: readonly ActivityPhaseOutcome[];
  /** Exclusive end of the look-back window. */
  readonly beforeMs: number;
}): ActivityRepeatedObservation => {
  const minimum = ACTIVITY_REPEATED_MINIMUM_SESSIONS;
  const fromMs = input.beforeMs - ACTIVITY_REPEATED_WINDOW_DAYS * DAY_MS;
  const sessions = input.outcomes.filter(
    ({subject, ongoing}) =>
      !ongoing &&
      isSameActivityGroup(subject, input.group) &&
      subject.startedAtMs >= fromMs &&
      subject.startedAtMs < input.beforeMs,
  );
  const changes: number[] = [];
  let overlapExcludedCount = 0;
  sessions.forEach(({during, overlapDuringCount}) => {
    if (
      during.status !== 'available' ||
      during.changeFromBaselineMgDl === null
    ) {
      return;
    }
    if (overlapDuringCount > 0) {
      overlapExcludedCount += 1;
      return;
    }
    changes.push(during.changeFromBaselineMgDl);
  });
  const lowCount = (key: ActivityPhaseKey): ActivityLowCount => {
    const phases = sessions
      .map(session => session[key])
      .filter(
        (phase): phase is AvailableActivityPhase =>
          phase?.status === 'available',
      );
    return phases.length < minimum
      ? {status: 'not_enough', sampleSize: phases.length}
      : {
          status: 'available',
          sampleSize: phases.length,
          sessionsBelow70: phases.filter(phase => phase.lowestMgDl < LOW_MG_DL)
            .length,
        };
  };
  const starts = sessions.map(({subject}) => subject.startedAtMs);
  return {
    interpretation: 'descriptive_observation',
    category: input.group.category,
    windowDays: ACTIVITY_REPEATED_WINDOW_DAYS,
    minimumSampleSize: minimum,
    sessionCount: sessions.length,
    spanDays:
      starts.length === 0
        ? 0
        : Math.floor((Math.max(...starts) - Math.min(...starts)) / DAY_MS) + 1,
    overlapExcludedCount,
    duringChange:
      changes.length < minimum
        ? {status: 'not_enough', sampleSize: changes.length}
        : {
            status: 'available',
            sampleSize: changes.length,
            medianMgDl: median(changes)!,
            minimumMgDl: Math.min(...changes),
            maximumMgDl: Math.max(...changes),
          },
    lows: {
      during: lowCount('during'),
      after: lowCount('after'),
      late: lowCount('late'),
    },
  };
};
