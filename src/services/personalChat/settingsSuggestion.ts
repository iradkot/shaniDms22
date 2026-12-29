import {formatISO} from 'date-fns';
import {
  buildSettingsSuggestion,
  tuneSettings,
  type ScheduleSlot,
  type SettingsSuggestion,
} from '../../modules/settingsSuggestions';
import {RequestAbortError} from '../../utils/requestAbortScope';
import type {RecordedTreatmentRange} from '../insulin/createRecordedInsulinDataSource';
import {
  buildRecordedBasalSegments,
  getRecordedBasalIntervals,
} from '../insulin/recordedInsulin';
import {treatmentFacts} from './dataSummary';
import type {ChatProfile} from './profileSchedule';

export type SettingsSuggestionOutcome =
  | {readonly suggestion: SettingsSuggestion}
  | {readonly unavailable: 'profile' | 'history' | 'recentChange'};

export type ChatSettings = (
  days: number,
  signal: AbortSignal,
) => Promise<SettingsSuggestionOutcome>;

type Read<T> = (
  startMs: number,
  endInclusiveMs: number,
  signal: AbortSignal,
) => Promise<T>;

interface Ports {
  readonly assertCurrentSource: () => void;
  readonly now?: () => number;
  readonly glucose: Read<
    Omit<RecordedTreatmentRange, 'records'> & {
      readonly records: readonly {readonly date: number; readonly sgv: number}[];
    }
  >;
  readonly treatments: Read<RecordedTreatmentRange>;
  readonly readProfiles: (
    startMs: number,
    throughMs: number,
    signal: AbortSignal,
  ) => Promise<readonly ChatProfile[]>;
}

const HOUR = 3_600_000;
const MMOL = 18.0182;
/** Days turn over at 04:00, as in Autotune, so a late dinner stays whole. */
const DAY_START_HOUR = 4;
const MIN_DAYS = 2;

const minuteOfDay = (timestampMs: number) => {
  const local = new Date(timestampMs);
  return local.getHours() * 60 + local.getMinutes();
};
const slots = (
  schedule: readonly {from: string; value: number}[] | undefined,
  factor = 1,
): ScheduleSlot[] | undefined =>
  schedule?.map(entry => ({
    minutes: Number(entry.from.slice(0, 2)) * 60 + Number(entry.from.slice(3, 5)),
    value: entry.value * factor,
  }));
const therapy = (profile: ChatProfile) =>
  JSON.stringify([
    profile.schedules.basal,
    profile.schedules.isf,
    profile.schedules.carbRatio,
    profile.units.isf,
    profile.diaHours,
  ]);

function completedDays(nowMs: number, count: number) {
  const end = new Date(nowMs);
  end.setHours(DAY_START_HOUR, 0, 0, 0);
  if (end.getTime() > nowMs) {
    end.setDate(end.getDate() - 1);
  }
  const days: {startMs: number; endMs: number}[] = [];
  for (let back = count; back >= 1; back--) {
    const start = new Date(end);
    start.setDate(start.getDate() - back);
    const until = new Date(end);
    until.setDate(until.getDate() - back + 1);
    days.push({startMs: start.getTime(), endMs: until.getTime()});
  }
  return days;
}

/**
 * Load recorded history and compute a settings estimate on the device. No
 * model takes part, and nothing is sent anywhere or written to Nightscout.
 */
export const createChatSettings =
  (ports: Ports): ChatSettings =>
  async (requestedDays, signal) => {
    const assertActive = () => {
      if (signal.aborted) {
        throw new RequestAbortError('cancelled');
      }
      ports.assertCurrentSource();
    };
    const nowMs = (ports.now ?? Date.now)();
    const count = Math.min(30, Math.max(MIN_DAYS, Math.round(requestedDays)));
    let days = completedDays(nowMs, count);
    const windowStart = days[0]!.startMs;
    const windowEnd = days[days.length - 1]!.endMs;

    assertActive();
    let history: readonly ChatProfile[];
    try {
      history = await ports.readProfiles(windowStart, nowMs, signal);
      if (!history.length) {
        history = await ports.readProfiles(nowMs, nowMs, signal);
      }
    } catch {
      history = [];
    }
    assertActive();
    const sorted = [...history]
      .filter(profile => profile.effectiveFromMs <= nowMs)
      .sort((a, b) => a.effectiveFromMs - b.effectiveFromMs);
    const latest = sorted[sorted.length - 1];
    const isfUnit = latest?.units.isf;
    const basal = slots(latest?.schedules.basal);
    const isf = slots(
      latest?.schedules.isf,
      isfUnit === 'mmol/L/U' ? MMOL : 1,
    );
    const carbRatio = slots(latest?.schedules.carbRatio);
    if (
      !latest ||
      !basal ||
      !isf ||
      !carbRatio ||
      (isfUnit !== 'mg/dL/U' && isfUnit !== 'mmol/L/U')
    ) {
      return {unavailable: 'profile'};
    }
    // Only days that ran on the settings being tuned can say anything on them.
    let sameSince = latest.effectiveFromMs;
    for (let index = sorted.length - 2; index >= 0; index--) {
      if (therapy(sorted[index]!) !== therapy(latest)) {
        break;
      }
      sameSince = sorted[index]!.effectiveFromMs;
    }
    const changedInWindow = sorted.some(
      profile => therapy(profile) !== therapy(latest),
    );
    if (changedInWindow) {
      days = days.filter(day => day.startMs >= sameSince);
    }
    if (days.length < MIN_DAYS) {
      return {unavailable: 'recentChange'};
    }

    const readStart = days[0]!.startMs - 13 * HOUR;
    const bounds: {from: number; until: number}[] = [];
    for (let from = readStart; from < windowEnd; from += 7 * 24 * HOUR) {
      bounds.push({from, until: Math.min(from + 7 * 24 * HOUR, windowEnd)});
    }
    const glucose: {timestampMs: number; mgdl: number}[] = [];
    const records: Record<string, unknown>[] = [];
    let observedAtMs = nowMs;
    for (const {from, until} of bounds) {
      assertActive();
      const [entries, treatments] = await Promise.all([
        ports.glucose(from, until - 1, signal).catch(() => undefined),
        ports.treatments(from, until - 1, signal).catch(() => undefined),
      ]);
      assertActive();
      if (
        !entries ||
        !treatments ||
        entries.freshness.kind !== 'fresh' ||
        treatments.freshness.kind !== 'fresh' ||
        entries.complete === false ||
        treatments.complete === false
      ) {
        // A missing week would read as a week with no insulin.
        return {unavailable: 'history'};
      }
      observedAtMs = Math.min(observedAtMs, treatments.freshness.fetchedAtMs);
      for (const row of entries.records) {
        glucose.push({timestampMs: row.date, mgdl: row.sgv});
      }
      records.push(...treatments.records);
    }
    const period = {startMs: readStart, endMs: windowEnd};
    const events = treatmentFacts(records, period, observedAtMs);
    const deliveries = buildRecordedBasalSegments(
      getRecordedBasalIntervals(records, period, observedAtMs),
      period,
    ).flatMap(segment =>
      segment.units === undefined
        ? []
        : [
            {
              startMs: segment.startMs,
              endMs: segment.endMs,
              units: segment.units,
            },
          ],
    );
    const tuned = tuneSettings({
      days,
      glucose,
      boluses: events.flatMap(event =>
        event.bolusUnits ? [{timestampMs: event.at, units: event.bolusUnits}] : [],
      ),
      carbs: events.flatMap(event =>
        event.carbsGrams ? [{timestampMs: event.at, grams: event.carbsGrams}] : [],
      ),
      basalDeliveries: deliveries,
      profile: {basal, isf, carbRatio, diaHours: latest.diaHours ?? 6},
      minuteOfDay,
    });
    if (!tuned || tuned.daysUsed < MIN_DAYS) {
      return {unavailable: 'history'};
    }
    return {
      suggestion: buildSettingsSuggestion(
        tuned,
        {
          startDate: formatISO(days[0]!.startMs, {representation: 'date'}),
          endDate: formatISO(days[days.length - 1]!.startMs, {
            representation: 'date',
          }),
        },
        isfUnit,
      ),
    };
  };
