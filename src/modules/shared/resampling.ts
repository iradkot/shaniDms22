/** Seeded resampling helpers. The same inputs and seed always give the same result. */

export type RandomSource = () => number;

export const DEFAULT_PERMUTATION_COUNT = 2000;
export const DEFAULT_BOOTSTRAP_COUNT = 2000;

/** mulberry32: a small deterministic generator. Not for security use. */
/* eslint-disable no-bitwise */
export const createSeededRandom = (seed: number): RandomSource => {
  let state = Math.trunc(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};
/* eslint-enable no-bitwise */

const assertGroups = (
  before: readonly number[],
  after: readonly number[],
): void => {
  if (before.length === 0 || after.length === 0) {
    throw new RangeError('Resampling requires a value in each group.');
  }
  if (![...before, ...after].every(Number.isFinite)) {
    throw new RangeError('Resampling values must be finite.');
  }
};

const assertCount = (count: number): void => {
  if (!Number.isInteger(count) || count <= 0) {
    throw new RangeError('The resampling count must be a positive integer.');
  }
};

export const mean = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0) / values.length;

export interface ResamplingInput {
  readonly before: readonly number[];
  readonly after: readonly number[];
  readonly random: RandomSource;
  readonly iterations?: number;
}

/**
 * Two-sided p-value for the difference in means when the before/after labels
 * are shuffled. The observed labelling is counted, so the result is never 0.
 * Each value should be one independent unit, here one day and not one reading.
 */
export const permutationTest = ({
  before,
  after,
  random,
  iterations = DEFAULT_PERMUTATION_COUNT,
}: ResamplingInput): number => {
  assertGroups(before, after);
  assertCount(iterations);
  const pooled = [...before, ...after];
  const total = pooled.reduce((sum, value) => sum + value, 0);
  const observed = Math.abs(mean(after) - mean(before));
  // Equal differences must not be separated by floating-point summation order.
  const tolerance = 1e-9 * Math.max(1, ...pooled.map(Math.abs));
  let atLeastAsLarge = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let beforeSum = 0;
    // A partial Fisher-Yates shuffle is enough to choose the "before" group.
    for (let index = 0; index < before.length; index += 1) {
      const other = index + Math.floor(random() * (pooled.length - index));
      const chosen = pooled[other]!;
      pooled[other] = pooled[index]!;
      pooled[index] = chosen;
      beforeSum += chosen;
    }
    const difference = Math.abs(
      (total - beforeSum) / after.length - beforeSum / before.length,
    );
    if (difference >= observed - tolerance) {
      atLeastAsLarge += 1;
    }
  }
  return (atLeastAsLarge + 1) / (iterations + 1);
};

export interface ResampledInterval {
  readonly low: number;
  readonly high: number;
}

const quantile = (sorted: readonly number[], fraction: number): number => {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return (
    sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower)
  );
};

const resampledMean = (
  values: readonly number[],
  random: RandomSource,
): number => {
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[Math.floor(random() * values.length)]!;
  }
  return sum / values.length;
};

/** Percentile bootstrap interval for mean(after) - mean(before); 90% by default. */
export const bootstrapDifferenceInterval = ({
  before,
  after,
  random,
  iterations = DEFAULT_BOOTSTRAP_COUNT,
  confidence = 0.9,
}: ResamplingInput & {readonly confidence?: number}): ResampledInterval => {
  assertGroups(before, after);
  assertCount(iterations);
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError('Confidence must be between 0 and 1.');
  }
  const differences = Array.from(
    {length: iterations},
    () => resampledMean(after, random) - resampledMean(before, random),
  ).sort((left, right) => left - right);
  const tail = (1 - confidence) / 2;
  return {
    low: quantile(differences, tail),
    high: quantile(differences, 1 - tail),
  };
};
