import type {
  DayGraphDataSource,
  DayGraphSnapshot,
  DayGraphTimelineItem,
} from '../../modules/dayGraph';
import {
  BOLUS_SEARCH_BEFORE_MINUTES,
  buildEventOutcome,
  countOtherBoluses,
  findBolusTiming,
  mealTrace,
  type EventOutcome,
  type EventOutcomeContextEvent,
  type EventOutcomeSubject,
  type MealObservation,
} from '../../modules/eventOutcomes';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A carb record this close to Meal Start is read as the meal's own entry. */
const OWN_CARB_RECORD_MS = 15 * MINUTE_MS;

/** A Day Graph source that also knows which records a meal is linked to. */
export interface MealOutcomeDataSource extends DayGraphDataSource {
  readonly linkedRecordIdsFor?: (mealId: string) => readonly string[];
}

const contextKind = (
  kind: DayGraphTimelineItem['kind'],
): EventOutcomeContextEvent['kind'] => {
  switch (kind) {
    case 'treatment':
      return 'treatment';
    case 'external-carb':
      return 'carbohydrate';
    case 'journal-meal':
      return 'meal';
    case 'journal-activity':
      return 'activity';
  }
};

/**
 * Loop writes temp basals and boluses around every meal, so for a meal those
 * are context rather than overlap. Another meal, an activity, or a separate
 * carb record still makes the outcome unsuitable for comparison.
 */
const isRelated = (
  item: DayGraphTimelineItem,
  subject: EventOutcomeSubject,
  linkedRecordIds: ReadonlySet<string>,
): boolean => {
  if (item.identity.sourceId === 'journal') {
    return item.identity.recordId === subject.id;
  }
  if (subject.kind !== 'meal') {
    return false;
  }
  return (
    item.kind === 'treatment' ||
    linkedRecordIds.has(item.identity.recordId) ||
    (item.kind === 'external-carb' &&
      Math.abs(item.timestampMs - subject.startedAtMs) <= OWN_CARB_RECORD_MS)
  );
};

const outcomeFromSnapshot = (
  snapshot: DayGraphSnapshot,
  subject: EventOutcomeSubject,
  expectedSampleIntervalMs: number,
  linkedRecordIds: readonly string[],
): EventOutcome => {
  const linked = new Set(linkedRecordIds);
  return buildEventOutcome({
    subject,
    expectedSampleIntervalMs,
    glucoseSamples: snapshot.glucoseSamples.map(sample => ({
      timestampMs: sample.timestampMs,
      valueMgDl: sample.valueMgDl,
    })),
    contextEvents: snapshot.timelineItems.map(item => ({
      id: `${item.identity.sourceId}:${item.identity.recordId}`,
      kind: contextKind(item.kind),
      timestampMs: item.timestampMs,
      ...(item.kind === 'journal-activity' &&
      item.endTimestampMs !== undefined
        ? {endTimestampMs: item.endTimestampMs}
        : {}),
      label: item.title,
      relatedToSubject: isRelated(item, subject, linked),
    })),
  });
};

/** Reuses the factual Day Graph seam instead of adding another Nightscout API. */
export const loadEventOutcomeFromDayGraph = async (input: {
  readonly dataSource: MealOutcomeDataSource;
  readonly subject: EventOutcomeSubject;
  readonly expectedSampleIntervalMs?: number;
}): Promise<EventOutcome> => {
  const subjectEndMs = input.subject.endedAtMs ?? input.subject.startedAtMs;
  const snapshot = await input.dataSource.loadDayGraph({
    dayStartMs: input.subject.startedAtMs - 30 * MINUTE_MS,
    dayEndMs:
      subjectEndMs +
      (input.subject.kind === 'meal' ? 3 * HOUR_MS : 2 * HOUR_MS) +
      1,
  });
  return outcomeFromSnapshot(
    snapshot,
    input.subject,
    input.expectedSampleIntervalMs ?? 5 * MINUTE_MS,
    input.subject.kind === 'meal'
      ? input.dataSource.linkedRecordIdsFor?.(input.subject.id) ?? []
      : [],
  );
};

/** A failed treatment read must not look like "nothing was recorded". */
const areTreatmentsKnown = (snapshot: DayGraphSnapshot): boolean =>
  snapshot.dataAvailability === undefined
    ? snapshot.freshness.kind === 'fresh' ||
      (snapshot.insulinEvents ?? []).length > 0 ||
      snapshot.timelineItems.some(item => item.identity.sourceId !== 'journal')
    : snapshot.dataAvailability.treatments !== 'unavailable';

/** One read per meal: its outcome, glucose trace and recorded boluses. */
export const loadMealObservation = async (input: {
  readonly dataSource: MealOutcomeDataSource;
  readonly meal: {readonly id: string; readonly mealStartMs: number};
  readonly expectedSampleIntervalMs?: number;
}): Promise<MealObservation> => {
  const {id, mealStartMs} = input.meal;
  const snapshot = await input.dataSource.loadDayGraph({
    dayStartMs: mealStartMs - BOLUS_SEARCH_BEFORE_MINUTES * MINUTE_MS,
    dayEndMs: mealStartMs + 3 * HOUR_MS + 1,
  });
  const treatmentsKnown = areTreatmentsKnown(snapshot);
  const boluses =
    treatmentsKnown && snapshot.insulinEvents !== undefined
      ? snapshot.insulinEvents.flatMap(event =>
          event.kind === 'bolus'
            ? [{timestampMs: event.timestampMs, units: event.units}]
            : [],
        )
      : undefined;
  const bolusTiming = findBolusTiming({mealStartMs, boluses});
  return {
    outcome: outcomeFromSnapshot(
      snapshot,
      {kind: 'meal', id, startedAtMs: mealStartMs},
      input.expectedSampleIntervalMs ?? 5 * MINUTE_MS,
      input.dataSource.linkedRecordIdsFor?.(id) ?? [],
    ),
    trace: mealTrace(snapshot.glucoseSamples, mealStartMs),
    bolusTiming,
    otherBolusCount: countOtherBoluses(
      // The source may return rows outside the requested window.
      boluses?.filter(
        bolus =>
          bolus.timestampMs >=
            mealStartMs - BOLUS_SEARCH_BEFORE_MINUTES * MINUTE_MS &&
          bolus.timestampMs <= mealStartMs + 3 * HOUR_MS,
      ),
      bolusTiming,
    ),
    treatmentsKnown,
  };
};
