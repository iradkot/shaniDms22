import {moveLocalDay} from '../../modules/dailyOverview';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS as cadence,
  isDailyGlucoseValue,
  type TrendsGlucoseSample,
} from '../../modules/trends';
import type {RecordedTreatmentRange} from '../insulin/createRecordedInsulinDataSource';

export const overnightHours = '00:00–06:00';
export const nightEnd = (day: number) => new Date(day).setHours(6, 0, 0, 0);

export type ChatGlucoseRange = Omit<RecordedTreatmentRange, 'records'> & {
  readonly records: readonly {readonly date: number; readonly sgv: number}[];
};

export const fresh = <T extends Omit<RecordedTreatmentRange, 'records'>>(
  range: T | undefined,
) =>
  range?.freshness.kind === 'fresh' &&
  Number.isFinite(range.freshness.fetchedAtMs) &&
  range.complete !== false
    ? range
    : undefined;

// A missing key means the read failed. A successful empty response gets [].
// Preserve this distinction through aggregation, even when log reads succeed.
export async function readGlucoseDays(
  start: number,
  until: number,
  overnight: boolean,
  read: (from: number, through: number) => Promise<ChatGlucoseRange>,
  assertActive: () => void,
) {
  const result = new Map<number, TrendsGlucoseSample[]>();
  const load = async (from: number, end: number) => {
    assertActive();
    const range = await read(from - cadence, end - 1)
      .then(fresh)
      .catch(() => undefined);
    assertActive();
    return range;
  };
  const batch = await load(start, until);
  const retry: {day: number; end: number}[] = [];
  const collect = (
    day: number,
    end: number,
    range: ChatGlucoseRange | undefined,
    narrow: boolean,
  ) => {
    if (!range || range.freshness.fetchedAtMs < end) {
      return;
    }
    const samples = range.records
      .filter(r => r.date >= day - cadence && r.date < end)
      .map(r => ({timestampMs: r.date, valueMgDl: r.sgv}));
    // A capped response can omit entire early nights without raising an error.
    if (
      overnight &&
      !narrow &&
      !samples.some(
        s => s.timestampMs >= day && isDailyGlucoseValue(s.valueMgDl),
      )
    ) {
      return;
    }
    result.set(day, samples);
  };
  const single = moveLocalDay(start, 1) >= until;
  for (let day = start; day < until; day = moveLocalDay(day, 1)) {
    const end = Math.min(
      until,
      overnight ? nightEnd(day) : moveLocalDay(day, 1),
    );
    collect(day, end, batch, single);
    if (!single && !result.has(day)) {
      retry.push({day, end});
    }
  }
  // Retry once per missing date with two requests at most in flight.
  for (let i = 0; i < retry.length; i += 2) {
    await Promise.all(
      retry.slice(i, i + 2).map(async ({day, end}) => {
        collect(day, end, await load(day, end), true);
      }),
    );
  }
  return result;
}
