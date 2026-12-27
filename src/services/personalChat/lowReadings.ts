import {formatISO} from 'date-fns';
import type {DailyOverview} from '../../modules/dailyOverview';
import {roundTo} from '../../modules/shared/roundTo';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS as cadence,
  type TrendsGlucoseSample,
} from '../../modules/trends';
import {AGP_COMPARISON_WINDOWS} from '../agpComparisonIntelligence/comparisonWindows';
import {buildRecordedInsulinSummary} from '../insulin/recordedInsulin';
import type {treatmentFacts} from './dataSummary';

// Bound the log context for display. This is not an insulin action window.
export const lookbackMinutes = 180;
const maxExamples = 8;

/** Input readings are the ordered, validated samples from this day's hours.
 * Reserve space for each comparison window, even on days with a noisy sensor.
 * A reading after a gap or across a window boundary is not a new episode. */
function selectReadings(readings: readonly TrendsGlucoseSample[]) {
  const windows = new Set<number>();
  const first: number[] = [];
  const others: number[] = [];
  readings.forEach(({timestampMs, valueMgDl}, i) => {
    if (valueMgDl >= 70) {
      return;
    }
    const local = new Date(timestampMs);
    const minute = local.getHours() * 60 + local.getMinutes();
    const band = AGP_COMPARISON_WINDOWS.findIndex(w => minute < w.endMinute);
    const previous = readings[i - 1];
    if (!windows.has(band)) {
      windows.add(band);
      first.push(i);
    } else if (
      previous &&
      (previous.valueMgDl >= 70 || timestampMs - previous.timestampMs > cadence)
    ) {
      others.push(i);
    }
  });
  return {
    indices: first
      .concat(others)
      .slice(0, maxExamples)
      .sort((a, b) => a - b),
    truncated: first.length + others.length > maxExamples,
  };
}

export function describeLowReadings(input: {
  readonly readings: readonly TrendsGlucoseSample[];
  readonly daily: DailyOverview;
  readonly events: ReturnType<typeof treatmentFacts> | undefined;
  readonly overnightRecords?: readonly Record<string, unknown>[] | undefined;
  readonly glucoseReadFailed: boolean;
  readonly observedAtMs: number;
}) {
  const {daily, readings, events, observedAtMs} = input;
  const {startMs} = daily.period;
  const {indices, truncated} = selectReadings(readings);
  // Include any requested evening carry-in before the raw timeline cap.
  const latestFirst = events?.slice().reverse();
  const examples = indices.map(i => {
    const {timestampMs: at, valueMgDl: mgDl} = readings[i]!;
    const previous = readings[i - 1];
    const previousReading =
      !previous && at - startMs <= cadence
        ? 'day-boundary'
        : !previous || at - previous.timestampMs > cadence
        ? 'gap'
        : previous.valueMgDl < 70
        ? 'below-70'
        : 'at-or-above-70';
    const logs = !events
      ? 'unavailable'
      : observedAtMs < at ||
        daily.insulinSummary.quality === 'unavailable' ||
        daily.insulinSummary.bolusUnits === undefined
      ? 'partial'
      : 'available';
    const from = at - lookbackMinutes * 60_000;
    const last = (field: 'bolusUnits' | 'carbsGrams') => {
      const row = latestFirst?.find(
        event => event.at >= from && event.at < at && !!event[field],
      );
      return (
        row && {
          at: formatISO(row.at),
          minutesBefore: roundTo((at - row.at) / 60_000),
        }
      );
    };
    const insulin =
      input.overnightRecords && observedAtMs >= at
        ? buildRecordedInsulinSummary(
            input.overnightRecords,
            {startMs: from, endMs: at},
            observedAtMs,
          )
        : undefined;
    return {
      ...(insulin && insulin.quality !== 'unavailable' && {
        precedingRecordedInsulin: {
          quality: insulin.quality,
          basalCoveragePercent: Math.floor(insulin.basalCoveragePercent ?? 100),
          basalUnits: insulin.basalUnits === undefined
            ? undefined
            : roundTo(insulin.basalUnits, 3),
          bolusUnits: insulin.bolusUnits === undefined
            ? undefined
            : roundTo(insulin.bolusUnits, 3),
        },
      }),
      at: formatISO(at),
      mgDl,
      previousReading,
      logs,
      ...(from < startMs && {dayBoundary: true}),
      lastBolusStart: last('bolusUnits'),
      lastCarbEntry: last('carbsGrams'),
    };
  });
  return {
    quality: input.glucoseReadFailed ? 'unavailable' : daily.coverageQuality,
    lookbackMinutes,
    interpretation:
      'Measured samples below 70 only, not episode starts or counts. Earlier logs include the previous evening only for overnight reviews. Preceding recorded insulin covers the lookback only. Partial basal is a subtotal. Missing entries are unknown. Timing does not establish intake, delivery, active insulin or cause.',
    examples,
    ...(truncated && {truncated: true}),
  };
}
