import type {DayGraphInsulinEvent} from '../../modules/dayGraph';
import type {InsulinDataEntry} from '../../types/insulin.types';

/** Both adapters normalize doses before rendering. Explicit end times take precedence. */
export const projectDayGraphInsulinEvents = (
  values: readonly InsulinDataEntry[],
): readonly DayGraphInsulinEvent[] => {
  const result: DayGraphInsulinEvent[] = [];
  values.forEach(entry => {
    if (entry.type === 'bolus') {
      const timestampMs = Date.parse(entry.timestamp ?? '');
      if (entry.amount !== undefined && Number.isFinite(timestampMs)) {
        result.push({kind: 'bolus', timestampMs, units: entry.amount});
      }
      return;
    }
    const startMs = Date.parse(entry.startTime ?? entry.timestamp ?? '');
    if (!Number.isFinite(startMs)) {
      return;
    }
    const explicitEndMs = Date.parse(entry.endTime ?? '');
    const durationEndMs =
      entry.duration === undefined
        ? Number.NaN
        : startMs + entry.duration * 60_000;
    const endMs = Number.isFinite(explicitEndMs)
      ? explicitEndMs
      : durationEndMs;
    if (entry.type === 'tempBasal') {
      if (entry.rate !== undefined && Number.isFinite(endMs)) {
        result.push({
          kind: 'temp-basal',
          startMs,
          endMs,
          rateUnitsPerHour: entry.rate,
        });
      }
      return;
    }
    result.push({
      kind: 'suspend',
      startMs,
      ...(Number.isFinite(endMs) ? {endMs} : {}),
    });
  });
  return result;
};
