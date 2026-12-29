import {roundTo} from '../../shared/roundTo';
import {
  localDateKey,
  medianOf,
  MINIMUM_TIMED_BOLUS_UNITS,
  type BolusTiming,
  type RecordedBolus,
} from './bolusTiming';
import type {ComparableMealFacts} from './comparisons';
import type {EventOutcome} from './outcome';

const MINUTE_MS = 60_000;

export const MEAL_OBSERVATION_MS = 180 * MINUTE_MS;
export const MINIMUM_HISTORY_SAMPLE = 3;

/** The three-hour window is still open, so no peak is final yet. */
export const isMealInProgress = (mealStartMs: number, nowMs: number): boolean =>
  nowMs < mealStartMs + MEAL_OBSERVATION_MS;

export interface MealTracePoint {
  /** Minutes from Meal Start. */
  readonly offsetMinutes: number;
  readonly valueMgDl: number;
}

export interface MealObservation {
  readonly outcome: EventOutcome;
  readonly trace: readonly MealTracePoint[];
  readonly bolusTiming: BolusTiming;
  /** Other boluses recorded from the search window to the window end. */
  readonly otherBolusCount: number;
  /** False when unread treatments could be hiding Overlapping Context. */
  readonly treatmentsKnown: boolean;
}

export interface MealHistoryRow {
  readonly mealId: string;
  readonly mealStartMs: number;
  readonly name?: string;
  readonly carbohydratesGrams?: number;
  readonly startGlucoseMgDl: number;
  readonly peakRiseMgDl: number;
  /** Null when glucose did not rise above its starting level. */
  readonly minutesToPeak: number | null;
  readonly twoHourChangeMgDl: number | null;
  readonly trace: readonly MealTracePoint[];
  readonly bolusTiming: BolusTiming;
  readonly otherBolusCount: number;
}

export interface MealHistoryRange {
  readonly count: number;
  readonly median: number;
  readonly minimum: number;
  readonly maximum: number;
}

export type MealHistorySummary =
  | {
      readonly status: 'insufficient';
      readonly sampleSize: number;
      readonly minimumSampleSize: number;
    }
  | {
      readonly status: 'available';
      readonly sampleSize: number;
      readonly dateCount: number;
      readonly startMs: number;
      readonly endMs: number;
      readonly peakRiseMgDl: MealHistoryRange;
      readonly minutesToPeak: MealHistoryRange | null;
      readonly twoHourChangeMgDl: MealHistoryRange | null;
    };

export interface MealHistory {
  readonly rows: readonly MealHistoryRow[];
  readonly summary: MealHistorySummary;
  readonly excluded: {
    readonly overlap: number;
    readonly incompleteData: number;
  };
}

export const mealTrace = (
  samples: readonly {
    readonly timestampMs: number;
    readonly valueMgDl: number;
  }[],
  mealStartMs: number,
): readonly MealTracePoint[] =>
  samples
    .map(sample => ({
      offsetMinutes: (sample.timestampMs - mealStartMs) / MINUTE_MS,
      valueMgDl: sample.valueMgDl,
    }))
    .filter(
      point =>
        point.offsetMinutes >= -30 &&
        point.offsetMinutes <= 180 &&
        Number.isFinite(point.valueMgDl) &&
        point.valueMgDl > 0,
    )
    .sort((left, right) => left.offsetMinutes - right.offsetMinutes);

export const countOtherBoluses = (
  boluses: readonly RecordedBolus[] | undefined,
  timing: BolusTiming,
): number =>
  Math.max(
    0,
    (boluses ?? []).filter(bolus => bolus.units >= MINIMUM_TIMED_BOLUS_UNITS)
      .length - (timing.status === 'recorded' ? 1 : 0),
  );

const rangeOf = (
  values: readonly (number | null)[],
): MealHistoryRange | null => {
  const present = values.filter((value): value is number => value !== null);
  const median = medianOf(present);
  return median === undefined || present.length < MINIMUM_HISTORY_SAMPLE
    ? null
    : {
        count: present.length,
        median: roundTo(median),
        minimum: Math.min(...present),
        maximum: Math.max(...present),
      };
};

/** Turns already matched meals into newest-first rows and a cautious summary. */
export const buildMealHistory = (
  candidates: readonly {
    readonly meal: ComparableMealFacts;
    readonly observation: MealObservation;
  }[],
): MealHistory => {
  const rows: MealHistoryRow[] = [];
  let overlap = 0;
  let incompleteData = 0;

  candidates.forEach(({meal, observation}) => {
    const {glucose, quality} = observation.outcome;
    if (quality.reasons.includes('overlapping_context')) {
      overlap += 1;
      return;
    }
    if (
      !quality.suitableForRepeatedObservation ||
      !observation.treatmentsKnown ||
      glucose.baselineMgDl === null ||
      glucose.peakRiseMgDl === null ||
      glucose.peakTimestampMs === null
    ) {
      incompleteData += 1;
      return;
    }
    rows.push({
      mealId: meal.id,
      mealStartMs: meal.mealStartMs,
      ...(meal.name === undefined ? {} : {name: meal.name}),
      ...(meal.carbohydratesGrams === undefined
        ? {}
        : {carbohydratesGrams: meal.carbohydratesGrams}),
      startGlucoseMgDl: glucose.baselineMgDl,
      peakRiseMgDl: glucose.peakRiseMgDl,
      minutesToPeak:
        glucose.peakRiseMgDl <= 0
          ? null
          : Math.round(
              (glucose.peakTimestampMs - meal.mealStartMs) / MINUTE_MS,
            ),
      twoHourChangeMgDl:
        glucose.twoHourMgDl === null
          ? null
          : roundTo(glucose.twoHourMgDl - glucose.baselineMgDl),
      trace: observation.trace,
      bolusTiming: observation.bolusTiming,
      otherBolusCount: observation.otherBolusCount,
    });
  });
  rows.sort((left, right) => right.mealStartMs - left.mealStartMs);

  const peakRise = rangeOf(rows.map(row => row.peakRiseMgDl));
  const newest = rows[0];
  const oldest = rows[rows.length - 1];
  return {
    rows,
    excluded: {overlap, incompleteData},
    summary:
      peakRise === null || newest === undefined || oldest === undefined
        ? {
            status: 'insufficient',
            sampleSize: rows.length,
            minimumSampleSize: MINIMUM_HISTORY_SAMPLE,
          }
        : {
            status: 'available',
            sampleSize: rows.length,
            dateCount: new Set(rows.map(row => localDateKey(row.mealStartMs)))
              .size,
            startMs: oldest.mealStartMs,
            endMs: newest.mealStartMs,
            peakRiseMgDl: peakRise,
            minutesToPeak: rangeOf(rows.map(row => row.minutesToPeak)),
            twoHourChangeMgDl: rangeOf(rows.map(row => row.twoHourChangeMgDl)),
          },
  };
};
