import type {DayGraphDataSource} from '../../modules/dayGraph';
import type {
  ComparableMealFacts,
  MealObservation,
} from '../../modules/eventOutcomes';
import type {MealSnapshot} from '../../modules/journal';
import {
  loadMealObservation,
  type MealOutcomeDataSource,
} from '../eventOutcomes/runtime';

/** Newest matching meals considered. Each one costs a Day Graph read. */
export const MAXIMUM_HISTORY_MEALS = 20;
const CONCURRENT_LOADS = 3;
/** Short enough that a late sync or a Journal edit appears on a later visit. */
const CACHE_TTL_MS = 10 * 60_000;

/**
 * Record ids linked as part of this meal. A linked low treatment is still
 * separate food, so it is left out and can count as Overlapping Context.
 */
export const linkedRecordIds = (
  meal: Pick<MealSnapshot, 'externalLinks'> | undefined,
): readonly string[] =>
  (meal?.externalLinks ?? [])
    .filter(
      link =>
        link.role.kind !== 'reported_carbohydrate' ||
        link.role.purpose !== 'low_treatment',
    )
    .flatMap(link =>
      Object.values(link.record.identifiers).filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      ),
    );

type CacheEntry = {
  readonly loadedAtMs: number;
  readonly value: Promise<MealObservation>;
};

/** Keyed by data source, so another Workspace never sees these results. */
const caches = new WeakMap<DayGraphDataSource, Map<string, CacheEntry>>();

const loadCached = (
  input: {
    readonly cacheOwner: DayGraphDataSource;
    readonly dataSource: MealOutcomeDataSource;
    readonly expectedSampleIntervalMs?: number;
  },
  meal: ComparableMealFacts,
): Promise<MealObservation> => {
  const cache = caches.get(input.cacheOwner) ?? new Map<string, CacheEntry>();
  caches.set(input.cacheOwner, cache);
  const key = [
    meal.id,
    meal.mealStartMs,
    input.expectedSampleIntervalMs ?? '',
    ...(input.dataSource.linkedRecordIdsFor?.(meal.id) ?? []),
  ].join('|');
  const cached = cache.get(key);
  if (cached && Date.now() - cached.loadedAtMs < CACHE_TTL_MS) {
    return cached.value;
  }
  const value = loadMealObservation({
    dataSource: input.dataSource,
    meal,
    ...(input.expectedSampleIntervalMs === undefined
      ? {}
      : {expectedSampleIntervalMs: input.expectedSampleIntervalMs}),
  });
  const entry: CacheEntry = {loadedAtMs: Date.now(), value};
  cache.set(key, entry);
  const forget = () => {
    if (cache.get(key) === entry) {
      cache.delete(key);
    }
  };
  // Failures and partial reads must be retried on the next visit.
  value.then(result => {
    if (!result.treatmentsKnown) {
      forget();
    }
  }, forget);
  return value;
};

export interface LoadedMealObservations {
  readonly loaded: readonly {
    readonly meal: ComparableMealFacts;
    readonly observation: MealObservation;
  }[];
  readonly failedCount: number;
}

export const loadMealObservations = async (input: {
  readonly cacheOwner: DayGraphDataSource;
  readonly dataSource: MealOutcomeDataSource;
  readonly meals: readonly ComparableMealFacts[];
  readonly expectedSampleIntervalMs?: number;
  /** Stops queued reads after the card closes. */
  readonly isActive?: () => boolean;
}): Promise<LoadedMealObservations> => {
  const loaded: LoadedMealObservations['loaded'][number][] = [];
  const queue = input.meals.slice(0, MAXIMUM_HISTORY_MEALS);
  let failedCount = 0;
  const worker = async (): Promise<void> => {
    for (
      let meal = queue.shift();
      meal !== undefined && (input.isActive?.() ?? true);
      meal = queue.shift()
    ) {
      try {
        loaded.push({meal, observation: await loadCached(input, meal)});
      } catch {
        failedCount += 1;
      }
    }
  };
  await Promise.all(Array.from({length: CONCURRENT_LOADS}, worker));
  return {loaded, failedCount};
};
