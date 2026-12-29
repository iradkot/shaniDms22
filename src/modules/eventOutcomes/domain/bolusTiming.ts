const MINUTE_MS = 60_000;

export const BOLUS_SEARCH_BEFORE_MINUTES = 45;
export const BOLUS_SEARCH_AFTER_MINUTES = 30;
export const MINIMUM_TIMED_BOLUS_UNITS = 0.5;
export const MINIMUM_BUCKET_MEALS = 5;
export const MINIMUM_BUCKET_DATES = 3;

export interface RecordedBolus {
  readonly timestampMs: number;
  readonly units: number;
}

/** Where the largest recorded bolus near a Meal Start sits. Descriptive only. */
export type BolusTiming =
  | {
      readonly status: 'recorded';
      readonly bolusTimestampMs: number;
      /** Meal Start minus bolus time: positive before, negative after. */
      readonly leadMinutes: number;
    }
  | {readonly status: 'none_recorded'}
  /** Insulin records could not be read, so absence proves nothing. */
  | {readonly status: 'unknown'};

export type BolusTimingBucketId =
  | 'ten_or_more_before'
  | 'under_ten_before'
  | 'after_start';

export interface BolusTimingBucket {
  readonly id: BolusTimingBucketId;
  readonly mealCount: number;
  readonly dateCount: number;
  readonly result:
    | {readonly status: 'available'; readonly medianPeakRiseMgDl: number}
    | {readonly status: 'insufficient'};
}

export const medianOf = (values: readonly number[]): number | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
};

export const localDateKey = (timestampMs: number): string => {
  const date = new Date(timestampMs);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

export const findBolusTiming = (input: {
  readonly mealStartMs: number;
  /** Undefined when insulin records could not be read. */
  readonly boluses?: readonly RecordedBolus[] | undefined;
}): BolusTiming => {
  if (input.boluses === undefined) {
    return {status: 'unknown'};
  }
  const earliestMs =
    input.mealStartMs - BOLUS_SEARCH_BEFORE_MINUTES * MINUTE_MS;
  const latestMs = input.mealStartMs + BOLUS_SEARCH_AFTER_MINUTES * MINUTE_MS;
  const largest = input.boluses
    .filter(
      bolus =>
        Number.isFinite(bolus.units) &&
        bolus.units >= MINIMUM_TIMED_BOLUS_UNITS &&
        bolus.timestampMs >= earliestMs &&
        bolus.timestampMs <= latestMs,
    )
    .reduce<RecordedBolus | undefined>(
      (best, bolus) =>
        best === undefined ||
        bolus.units > best.units ||
        (bolus.units === best.units && bolus.timestampMs < best.timestampMs)
          ? bolus
          : best,
      undefined,
    );
  if (largest === undefined) {
    return {status: 'none_recorded'};
  }
  const rounded = Math.round(
    (input.mealStartMs - largest.timestampMs) / MINUTE_MS,
  );
  return {
    status: 'recorded',
    bolusTimestampMs: largest.timestampMs,
    leadMinutes: rounded === 0 ? 0 : rounded,
  };
};

const bucketFor = (leadMinutes: number): BolusTimingBucketId =>
  leadMinutes >= 10
    ? 'ten_or_more_before'
    : leadMinutes >= 0
    ? 'under_ten_before'
    : 'after_start';

/**
 * Groups observed peak rises by recorded bolus timing. Groups can also differ
 * in dose, amount and starting glucose, so no group is compared as better.
 */
export const buildBolusTimingBuckets = (
  meals: readonly {
    readonly mealStartMs: number;
    readonly peakRiseMgDl: number;
    readonly bolusTiming: BolusTiming;
  }[],
): readonly BolusTimingBucket[] =>
  (['ten_or_more_before', 'under_ten_before', 'after_start'] as const).map(
    id => {
      const members = meals.filter(
        ({bolusTiming}) =>
          bolusTiming.status === 'recorded' &&
          bucketFor(bolusTiming.leadMinutes) === id,
      );
      const dateCount = new Set(
        members.map(meal => localDateKey(meal.mealStartMs)),
      ).size;
      const median = medianOf(members.map(meal => meal.peakRiseMgDl));
      return {
        id,
        mealCount: members.length,
        dateCount,
        result:
          median !== undefined &&
          members.length >= MINIMUM_BUCKET_MEALS &&
          dateCount >= MINIMUM_BUCKET_DATES
            ? {status: 'available', medianPeakRiseMgDl: median}
            : {status: 'insufficient'},
      };
    },
  );
