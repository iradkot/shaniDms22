import {useEffect, useState} from 'react';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import type {ActivitiesWorkspace} from '../../modules/journal';
import {
  loadSimilarActivitySessions,
  type SimilarActivitySessions,
} from '../eventOutcomes/activityPhaseRuntime';

export interface SimilarSessionsInput {
  readonly activities: ActivitiesWorkspace;
  readonly dataSource: DayGraphDataSource;
  readonly category: string;
  readonly customName?: string;
  readonly beforeMs: number;
  readonly now: () => number;
  readonly excludeId?: string;
  readonly expectedSampleIntervalMs?: number;
}

export type SimilarSessionsState =
  | {readonly status: 'loading'}
  | {readonly status: 'error'}
  | {readonly status: 'ready'; readonly result: SimilarActivitySessions};

/** Reads earlier sessions one small batch at a time and stops when superseded. */
export const useSimilarSessions = ({
  activities,
  dataSource,
  category,
  customName,
  beforeMs,
  now,
  excludeId,
  expectedSampleIntervalMs,
}: SimilarSessionsInput): SimilarSessionsState => {
  const [state, setState] = useState<SimilarSessionsState>({
    status: 'loading',
  });
  // A custom name only separates "other" activities.
  const name = category === 'other' ? customName : undefined;
  useEffect(() => {
    let active = true;
    setState({status: 'loading'});
    loadSimilarActivitySessions({
      activities,
      dataSource,
      group: {category, ...(name === undefined ? {} : {customName: name})},
      beforeMs,
      nowMs: now(),
      ...(excludeId === undefined ? {} : {excludeId}),
      ...(expectedSampleIntervalMs === undefined
        ? {}
        : {expectedSampleIntervalMs}),
      isCancelled: () => !active,
    }).then(
      result => active && setState({status: 'ready', result}),
      () => active && setState({status: 'error'}),
    );
    return () => {
      active = false;
    };
    // `now` may be a new function on every render and must not restart reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activities,
    beforeMs,
    category,
    dataSource,
    excludeId,
    expectedSampleIntervalMs,
    name,
  ]);
  return state;
};
