import type {DayGraphDataSource} from '../../modules/dayGraph';
import type {
  ActivitiesWorkspace,
  ActivitySnapshot,
} from '../../modules/journal';
import {
  ACTIVITY_LATE_PHASE_END_MS,
  ACTIVITY_REPEATED_WINDOW_DAYS,
  buildActivityPhaseOutcome,
  buildActivityRepeatedObservation,
  isSameActivityGroup,
  type ActivityPhaseOutcome,
  type ActivityPhaseSubject,
  type ActivityRepeatedObservation,
  type EventOutcomeContextEvent,
} from '../../modules/eventOutcomes';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LEAD_IN_MS = 30 * MINUTE_MS;
/** Each session is a separate source read, so only the latest ones are used. */
export const MAX_SIMILAR_SESSIONS = 8;
const CONCURRENT_LOADS = 2;

const CONTEXT_KINDS = {
  treatment: 'treatment',
  'external-carb': 'carbohydrate',
  'journal-meal': 'meal',
  'journal-activity': 'activity',
} as const satisfies Record<string, EventOutcomeContextEvent['kind']>;

export const activityPhaseSubject = (
  activity: Pick<
    ActivitySnapshot,
    'id' | 'category' | 'customName' | 'startedAt' | 'endedAt'
  >,
): ActivityPhaseSubject => ({
  id: String(activity.id),
  category: activity.category,
  ...(activity.customName === undefined
    ? {}
    : {customName: activity.customName}),
  startedAtMs: activity.startedAt,
  ...(activity.endedAt === undefined ? {} : {endedAtMs: activity.endedAt}),
});

export const loadActivityPhaseOutcome = async (input: {
  readonly dataSource: DayGraphDataSource;
  readonly subject: ActivityPhaseSubject;
  readonly nowMs: number;
  readonly expectedSampleIntervalMs?: number;
}): Promise<ActivityPhaseOutcome> => {
  const {subject, nowMs} = input;
  const observationEndMs =
    subject.endedAtMs === undefined
      ? nowMs
      : Math.min(nowMs, subject.endedAtMs + ACTIVITY_LATE_PHASE_END_MS);
  const snapshot = await input.dataSource.loadDayGraph({
    dayStartMs: subject.startedAtMs - LEAD_IN_MS,
    dayEndMs: Math.max(observationEndMs, subject.startedAtMs) + 1,
  });
  return buildActivityPhaseOutcome({
    subject,
    nowMs,
    expectedSampleIntervalMs: input.expectedSampleIntervalMs ?? 5 * MINUTE_MS,
    glucoseSamples: snapshot.glucoseSamples,
    activeLoadSamples: snapshot.activeLoadSamples ?? [],
    contextEvents: snapshot.timelineItems.map(item => ({
      id: `${item.identity.sourceId}:${item.identity.recordId}`,
      kind: CONTEXT_KINDS[item.kind],
      timestampMs: item.timestampMs,
      ...(item.kind === 'journal-activity' && item.endTimestampMs !== undefined
        ? {endTimestampMs: item.endTimestampMs}
        : {}),
      relatedToSubject:
        item.identity.sourceId === 'journal' &&
        item.identity.recordId === subject.id,
    })),
  });
};

export interface SimilarActivitySessions {
  readonly observation: ActivityRepeatedObservation;
  /** Newest first. Contains only the sessions that were actually read. */
  readonly sessions: readonly ActivityPhaseOutcome[];
  /** All matching sessions in the window, including any beyond the read limit. */
  readonly matchingCount: number;
  /** Sessions whose glucose could not be loaded. */
  readonly failedCount: number;
}

export const loadSimilarActivitySessions = async (input: {
  readonly dataSource: DayGraphDataSource;
  readonly activities: Pick<ActivitiesWorkspace, 'getListSnapshot'>;
  readonly group: Pick<ActivityPhaseSubject, 'category' | 'customName'>;
  readonly beforeMs: number;
  readonly nowMs: number;
  readonly excludeId?: string;
  readonly expectedSampleIntervalMs?: number;
  readonly isCancelled?: () => boolean;
}): Promise<SimilarActivitySessions> => {
  const matching = input.activities
    .getListSnapshot({
      timeRange: {
        fromInclusive: input.beforeMs - ACTIVITY_REPEATED_WINDOW_DAYS * DAY_MS,
        toExclusive: input.beforeMs,
      },
    })
    .items.filter(activity => activity.lifecycle.kind === 'active')
    .map(activityPhaseSubject)
    .filter(
      subject =>
        subject.id !== input.excludeId &&
        subject.endedAtMs !== undefined &&
        // A forgotten entry finished days later is not a comparable session.
        subject.endedAtMs - subject.startedAtMs <= DAY_MS &&
        isSameActivityGroup(subject, input.group),
    )
    .sort((left, right) => right.startedAtMs - left.startedAtMs);
  const selected = matching.slice(0, MAX_SIMILAR_SESSIONS);
  const sessions: ActivityPhaseOutcome[] = [];
  let failedCount = 0;
  for (
    let index = 0;
    index < selected.length && !input.isCancelled?.();
    index += CONCURRENT_LOADS
  ) {
    const settled = await Promise.allSettled(
      selected.slice(index, index + CONCURRENT_LOADS).map(subject =>
        loadActivityPhaseOutcome({
          dataSource: input.dataSource,
          subject,
          nowMs: input.nowMs,
          ...(input.expectedSampleIntervalMs === undefined
            ? {}
            : {expectedSampleIntervalMs: input.expectedSampleIntervalMs}),
        }),
      ),
    );
    settled.forEach(result => {
      if (result.status === 'fulfilled') {
        sessions.push(result.value);
      } else {
        failedCount += 1;
      }
    });
  }
  if (selected.length > 0 && failedCount === selected.length) {
    throw new Error('Similar activity sessions could not be loaded.');
  }
  return {
    observation: buildActivityRepeatedObservation({
      group: input.group,
      outcomes: sessions,
      beforeMs: input.beforeMs,
    }),
    sessions,
    matchingCount: matching.length,
    failedCount,
  };
};

export interface CurrentGlucoseReading {
  readonly valueMgDl: number;
  readonly timestampMs: number;
  readonly direction?: string;
  readonly iobUnits?: number;
}

/** Latest reading in the last 30 minutes, or undefined when there is none. */
export const loadCurrentGlucose = async (input: {
  readonly dataSource: DayGraphDataSource;
  readonly nowMs: number;
}): Promise<CurrentGlucoseReading | undefined> => {
  const snapshot = await input.dataSource.loadDayGraph({
    dayStartMs: input.nowMs - LEAD_IN_MS,
    dayEndMs: input.nowMs + 1,
  });
  const newest = <T extends {readonly timestampMs: number}>(
    samples: readonly T[],
  ): T | undefined =>
    samples
      .filter(
        ({timestampMs}) =>
          timestampMs >= input.nowMs - LEAD_IN_MS && timestampMs <= input.nowMs,
      )
      .reduce<T | undefined>(
        (best, sample) =>
          best === undefined || sample.timestampMs > best.timestampMs
            ? sample
            : best,
        undefined,
      );
  const glucose = newest(
    snapshot.glucoseSamples.filter(({valueMgDl}) => valueMgDl > 0),
  );
  if (glucose === undefined) {
    return undefined;
  }
  const load = newest(
    (snapshot.activeLoadSamples ?? []).filter(
      ({iobUnits}) => iobUnits !== undefined,
    ),
  );
  return {
    valueMgDl: glucose.valueMgDl,
    timestampMs: glucose.timestampMs,
    ...(glucose.direction === undefined ? {} : {direction: glucose.direction}),
    ...(load?.iobUnits === undefined ? {} : {iobUnits: load.iobUnits}),
  };
};
