import {useCallback, useEffect, useRef, useState} from 'react';
import {
  evaluateLoopChange,
  loopChangeEvaluationDays,
  type LoopChangeEvaluation,
  type LoopChangesDataSource,
} from '../../modules/loopChanges';
import type {
  TrendsGlucoseSample,
  TrendsPeriod,
  TrendsRangeThresholds,
} from '../../modules/trends';

export type LoopChangeEvaluationState =
  | {readonly kind: 'loading'}
  | {readonly kind: 'error'}
  | {readonly kind: 'ready'; readonly result: LoopChangeEvaluation};

type DayCache = Map<number, readonly TrendsGlucoseSample[]>;

/** Neighbouring changes share days, so only the missing runs of days are read. */
const loadDays = async (
  days: readonly TrendsPeriod[],
  cache: DayCache,
  dataSource: LoopChangesDataSource,
): Promise<readonly TrendsGlucoseSample[]> => {
  const runs: TrendsPeriod[][] = [];
  days
    .filter(day => !cache.has(day.startMs))
    .forEach(day => {
      const run = runs[runs.length - 1];
      if (run !== undefined && run[run.length - 1]!.endMs === day.startMs) {
        run.push(day);
      } else {
        runs.push([day]);
      }
    });
  for (const run of runs) {
    const samples = await dataSource.loadGlucoseSamples({
      startMs: run[0]!.startMs,
      endMs: run[run.length - 1]!.endMs,
    });
    run.forEach(day =>
      cache.set(
        day.startMs,
        samples.filter(
          sample =>
            sample.timestampMs >= day.startMs && sample.timestampMs < day.endMs,
        ),
      ),
    );
  }
  return days.flatMap(day => cache.get(day.startMs) ?? []);
};

/** Evaluates changes one at a time, keyed by the time of the change. */
export const useLoopChangeEvaluations = (input: {
  readonly dataSource: LoopChangesDataSource;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
  readonly nowMs: number;
}): {
  readonly evaluations: ReadonlyMap<number, LoopChangeEvaluationState>;
  readonly evaluate: (changedAtMs: number) => void;
} => {
  const {dataSource, expectedSampleIntervalMs, nowMs} = input;
  const {veryLowMaxMgDl, targetMinMgDl, targetMaxMgDl, highMaxMgDl} =
    input.thresholds;
  const [evaluations, setEvaluations] = useState<
    ReadonlyMap<number, LoopChangeEvaluationState>
  >(new Map());
  const session = useRef({
    active: false,
    cache: new Map() as DayCache,
    requested: new Set<number>(),
    queue: Promise.resolve(),
  });

  // A new source or new thresholds invalidates every earlier result.
  useEffect(() => {
    const current = {
      active: true,
      cache: new Map() as DayCache,
      requested: new Set<number>(),
      queue: Promise.resolve(),
    };
    session.current = current;
    setEvaluations(previous => (previous.size === 0 ? previous : new Map()));
    return () => {
      current.active = false;
    };
  }, [
    dataSource,
    expectedSampleIntervalMs,
    highMaxMgDl,
    nowMs,
    targetMaxMgDl,
    targetMinMgDl,
    veryLowMaxMgDl,
  ]);

  const evaluate = useCallback(
    (changedAtMs: number): void => {
      const current = session.current;
      if (!current.active || current.requested.has(changedAtMs)) {
        return;
      }
      current.requested.add(changedAtMs);
      const publish = (state: LoopChangeEvaluationState): void => {
        if (current.active) {
          setEvaluations(previous =>
            new Map(previous).set(changedAtMs, state),
          );
        }
      };
      publish({kind: 'loading'});
      current.queue = current.queue.then(async () => {
        if (!current.active) {
          return;
        }
        try {
          const days = loopChangeEvaluationDays(changedAtMs, nowMs);
          const samples = await loadDays(
            [...days.before, ...days.after],
            current.cache,
            dataSource,
          );
          publish({
            kind: 'ready',
            result: evaluateLoopChange({
              changedAtMs,
              expectedSampleIntervalMs,
              nowMs,
              samples,
              thresholds: {
                veryLowMaxMgDl,
                targetMinMgDl,
                targetMaxMgDl,
                highMaxMgDl,
              },
            }),
          });
        } catch {
          // A failed comparison may be requested again.
          current.requested.delete(changedAtMs);
          publish({kind: 'error'});
        }
      });
    },
    [
      dataSource,
      expectedSampleIntervalMs,
      highMaxMgDl,
      nowMs,
      targetMaxMgDl,
      targetMinMgDl,
      veryLowMaxMgDl,
    ],
  );

  return {evaluations, evaluate};
};
