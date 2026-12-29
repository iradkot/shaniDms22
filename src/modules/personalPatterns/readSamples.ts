import {moveLocalDays, startOfLocalDay} from '../shared/localDay';
import type {TrendsGlucoseSample} from '../trends';
import {PATTERN_WINDOW_DAYS} from './domain';

export interface PatternGlucoseRange {
  readonly records: readonly {readonly date: number; readonly sgv: number}[];
  readonly freshness: {readonly kind: 'fresh' | 'stale'};
  readonly complete?: boolean | undefined;
}

/**
 * Reads the complete local days a pattern may use, one week at a time so both
 * Nightscout transports stay within their record limits. A cached or partial
 * range is refused: a missing week must never look like a week without lows.
 */
export const readPatternSamples = async (input: {
  readonly read: (
    startMs: number,
    endInclusiveMs: number,
    signal: AbortSignal,
  ) => Promise<PatternGlucoseRange>;
  readonly signal: AbortSignal;
  readonly nowMs?: number;
}): Promise<readonly TrendsGlucoseSample[]> => {
  const endMs = startOfLocalDay(input.nowMs ?? Date.now());
  const samples: TrendsGlucoseSample[] = [];
  let cursor = moveLocalDays(endMs, -PATTERN_WINDOW_DAYS);
  while (cursor < endMs) {
    const until = Math.min(moveLocalDays(cursor, 7), endMs);
    const range = await input.read(cursor, until - 1, input.signal);
    if (input.signal.aborted) {
      const error = new Error('Pattern read was cancelled.');
      error.name = 'AbortError';
      throw error;
    }
    if (range.freshness.kind !== 'fresh' || range.complete === false) {
      throw new Error('Glucose history is incomplete.');
    }
    for (const {date, sgv} of range.records) {
      samples.push({timestampMs: date, valueMgDl: sgv});
    }
    cursor = until;
  }
  return samples;
};
