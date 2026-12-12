import {moveLocalDays, startOfLocalDay} from '../../shared/localDay';
import {DEFAULT_GLUCOSE_RANGE_THRESHOLDS} from '../../settings/glucoseRanges';
import {
  buildTrendsRangeSummary,
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  measureElapsedCoverage,
  type TrendsRangeThresholds,
} from '../../trends';
import type {
  DayGraphCalendarDay,
  DayGraphCalendarSnapshot,
  DayGraphPeriod,
} from '../contracts';

export {moveLocalDays, startOfLocalDay};
export const DEFAULT_DAY_GRAPH_RANGE_THRESHOLDS =
  DEFAULT_GLUCOSE_RANGE_THRESHOLDS;

export const startOfLocalMonth = (timestampMs: number): number => {
  const date = new Date(startOfLocalDay(timestampMs));
  date.setDate(1);
  return date.getTime();
};

export const periodForLocalMonth = (timestampMs: number): DayGraphPeriod => {
  const dayStartMs = startOfLocalMonth(timestampMs);
  const next = new Date(dayStartMs);
  next.setMonth(next.getMonth() + 1);
  return {dayStartMs, dayEndMs: next.getTime()};
};

/** Same validation, timestamp deduplication and target buckets as Trends. */
export const buildDayGraphCalendar = ({
  monthStartMs,
  nowMs,
  snapshot,
  thresholds = DEFAULT_DAY_GRAPH_RANGE_THRESHOLDS,
  expectedSampleIntervalMs = DEFAULT_DAILY_CGM_INTERVAL_MS,
}: {
  readonly monthStartMs: number;
  readonly nowMs: number;
  readonly snapshot?: DayGraphCalendarSnapshot | undefined;
  readonly thresholds?: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs?: number;
}): readonly DayGraphCalendarDay[] => {
  const period = periodForLocalMonth(monthStartMs);
  if (!Number.isFinite(period.dayStartMs) || !Number.isFinite(nowMs)) {
    throw new Error('Calendar dates must be finite.');
  }
  const samplesByDay = new Map<
    number,
    DayGraphCalendarSnapshot['glucoseSamples'][number][]
  >();
  for (const sample of snapshot?.glucoseSamples ?? []) {
    if (Number.isFinite(sample.timestampMs)) {
      const day = startOfLocalDay(sample.timestampMs);
      const samples = samplesByDay.get(day) ?? [];
      samples.push(sample);
      samplesByDay.set(day, samples);
    }
  }
  const days: DayGraphCalendarDay[] = [];
  for (
    let day = period.dayStartMs;
    day < period.dayEndMs;
    day = moveLocalDays(day, 1)
  ) {
    const dayEndMs = moveLocalDays(day, 1);
    // Never count future readings or penalize today for hours not elapsed yet.
    const endMs = Math.min(dayEndMs, nowMs + 1);
    const summary =
      endMs > day
        ? buildTrendsRangeSummary({
            period: {startMs: day, endMs},
            thresholds,
            expectedSampleIntervalMs,
            samples: samplesByDay.get(day) ?? [],
          })
        : undefined;
    const prepared = summary?.sampleSet;
    const hasData = (prepared?.validSampleCount ?? 0) > 0;
    const coverage = prepared
      ? measureElapsedCoverage(
          prepared.validSamples,
          {startMs: day, endMs},
          expectedSampleIntervalMs,
        )
      : undefined;
    const verified =
      snapshot?.complete === true && snapshot.freshness.kind === 'fresh';
    days.push({
      dayStartMs: day,
      status: hasData ? 'data' : verified && day <= nowMs ? 'empty' : 'unknown',
      timeInRangePct: summary?.ranges?.targetPercent ?? null,
      coveragePct: coverage?.coveragePercent ?? 0,
      partial:
        hasData &&
        (!verified ||
          dayEndMs > nowMs ||
          coverage?.coverageQuality !== 'adequate'),
    });
  }
  return days;
};
