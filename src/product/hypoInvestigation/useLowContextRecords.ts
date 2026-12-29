import {useEffect, useState} from 'react';
import {
  moveLocalDays,
  startOfLocalDay,
  type DayGraphDataSource,
  type DayGraphSnapshot,
} from '../../modules/dayGraph';
import {
  LOW_CONTEXT_EVIDENCE_WINDOW_MS,
  LOW_CONTEXT_MIN_LOWS,
  type HypoInvestigationEvent,
  type LowContextRecords,
} from '../../modules/hypoInvestigation';

const MAX_CONCURRENT_DAYS = 3;

interface LocalDay {
  readonly dayStartMs: number;
  readonly dayEndMs: number;
}

export const NO_LOW_CONTEXT_RECORDS: LowContextRecords = {
  coverage: [],
  boluses: [],
  insulinRecordTimesMs: [],
  carbTimesMs: [],
  activityEndTimesMs: [],
};

/** Only the local days that hold a low or the 24 hours before one. */
export const lowContextDays = (
  events: readonly HypoInvestigationEvent[],
): readonly LocalDay[] => {
  const days = new Map<number, LocalDay>();
  events.forEach(event => {
    let dayStartMs = startOfLocalDay(
      Math.max(0, event.startMs - LOW_CONTEXT_EVIDENCE_WINDOW_MS),
    );
    while (dayStartMs <= event.nadirTimestampMs) {
      const dayEndMs = moveLocalDays(dayStartMs, 1);
      days.set(dayStartMs, {dayStartMs, dayEndMs});
      dayStartMs = dayEndMs;
    }
  });
  return [...days.values()].sort(
    (left, right) => right.dayStartMs - left.dayStartMs,
  );
};

export const projectLowContextRecords = (
  loaded: readonly {
    readonly day: LocalDay;
    readonly snapshot: DayGraphSnapshot;
  }[],
): LowContextRecords => {
  // Adapters may read past midnight, so one record can arrive in two days.
  const boluses = new Map<string, LowContextRecords['boluses'][number]>();
  const insulinTimes = new Set<number>();
  const carbTimes = new Set<number>();
  const activityEnds = new Set<number>();
  const coverage = loaded.map(({day, snapshot}) => {
    snapshot.insulinEvents?.forEach(event => {
      if (event.kind === 'bolus') {
        const {timestampMs, units} = event;
        boluses.set(`${timestampMs}:${units}`, {timestampMs, units});
        insulinTimes.add(timestampMs);
      } else {
        insulinTimes.add(event.startMs);
      }
    });
    snapshot.timelineItems.forEach(item => {
      if (item.kind === 'external-carb' || item.kind === 'journal-meal') {
        carbTimes.add(item.timestampMs);
      } else if (
        item.kind === 'journal-activity' &&
        item.endTimestampMs !== undefined
      ) {
        activityEnds.add(item.endTimestampMs);
      }
    });
    return {
      startMs: day.dayStartMs,
      endMs: day.dayEndMs,
      treatmentsAvailable:
        snapshot.insulinEvents !== undefined &&
        // Web reports only overall freshness; an outdated day stays unknown.
        (snapshot.dataAvailability === undefined
          ? snapshot.freshness.kind === 'fresh'
          : snapshot.dataAvailability.treatments === 'available'),
    };
  });
  return {
    coverage,
    boluses: [...boluses.values()],
    insulinRecordTimesMs: [...insulinTimes],
    carbTimesMs: [...carbTimes],
    activityEndTimesMs: [...activityEnds],
  };
};

/**
 * Loads the days around the lows. Returns undefined while loading. With too few
 * lows to compare, nothing is requested.
 */
export const useLowContextRecords = (
  events: readonly HypoInvestigationEvent[] | undefined,
  dataSource: DayGraphDataSource | undefined,
): LowContextRecords | undefined => {
  const [loaded, setLoaded] = useState<{
    readonly events: typeof events;
    readonly dataSource: typeof dataSource;
    readonly records: LowContextRecords;
  }>();
  const needed =
    events !== undefined &&
    dataSource !== undefined &&
    events.length >= LOW_CONTEXT_MIN_LOWS;

  useEffect(() => {
    if (!needed) {
      return undefined;
    }
    let active = true;
    const queue = [...lowContextDays(events)];
    const results: {day: LocalDay; snapshot: DayGraphSnapshot}[] = [];
    const worker = async (): Promise<void> => {
      for (
        let day = queue.shift();
        day !== undefined && active;
        day = queue.shift()
      ) {
        try {
          const snapshot = await dataSource.loadDayGraph(day);
          results.push({day, snapshot});
        } catch {
          // A failed day stays uncovered, so its lows are reported as unknown.
        }
      }
    };
    Promise.all(Array.from({length: MAX_CONCURRENT_DAYS}, worker))
      .then(() => {
        if (active) {
          setLoaded({
            events,
            dataSource,
            records: projectLowContextRecords(results),
          });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [dataSource, events, needed]);

  if (!needed) {
    return NO_LOW_CONTEXT_RECORDS;
  }
  return loaded?.events === events && loaded?.dataSource === dataSource
    ? loaded?.records
    : undefined;
};
