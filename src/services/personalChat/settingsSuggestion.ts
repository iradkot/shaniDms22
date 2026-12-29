import {formatISO} from 'date-fns';
import {
  buildSettingsEvidence,
  buildSettingsSuggestion,
  crossCheckSettings,
  describeCrossChecks,
  describeEvidence,
  lookupSlot,
  simulateSettings,
  summarizeDelivery,
  tuneSettings,
  type TuneInput,
  type TuneResult,
  type ScheduleSlot,
  type SettingsSuggestion,
} from '../../modules/settingsSuggestions';
import {RequestAbortError} from '../../utils/requestAbortScope';
import type {RecordedTreatmentRange} from '../insulin/createRecordedInsulinDataSource';
import {
  deduplicateInsulinRecords,
  getInsulinEndMs,
  getInsulinStartMs,
  getRecordedBolusUnits,
  parseInsulinNumber,
} from '../insulin/recordedInsulin';
import {treatmentFacts} from './dataSummary';
import type {ChatProfile} from './profileSchedule';

/** What the loader assumed or left out. Optional context for the card. */
export interface SettingsLoaderNotes {
  /** Zone the schedules were read in. Null means the device's own zone. */
  readonly scheduleTimeZone: string | null;
  /** Days left out because they cannot speak for the everyday settings. */
  readonly daysExcluded: {
    /** An override that scales insulin needs ran for two hours or more. */
    readonly override: number;
    /** A basal record whose amount cannot be established. */
    readonly basalUnknown: number;
  };
  /** Brand on the recorded doses, when they all agree. */
  readonly insulinBrand?: string;
  /**
   * Loop's peak for that brand. Loop does not upload its chosen model, so
   * 75 may really be the 65-minute child model.
   */
  readonly insulinPeakMinutes?: number;
}

export type SettingsSuggestionOutcome =
  | {
      readonly suggestion: SettingsSuggestion;
      readonly loader?: SettingsLoaderNotes;
    }
  | {
      readonly unavailable: 'profile' | 'history' | 'recentChange';
      /** Why the history could not be used, when it was read in full. */
      readonly detail?: 'override' | 'basalRecords';
    };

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
  /** Range drawn on the simulation chart, mg/dL. Defaults to 70 to 180. */
  readonly targetRange?: {readonly min: number; readonly max: number};
}

const HOUR = 3_600_000;
const MMOL = 18.0182;
/** Days turn over at 04:00, as in Autotune, so a late dinner stays whole. */
const DAY_START_HOUR = 4;
const MIN_DAYS = 2;
/**
 * The web transport refuses a range of 5,000 treatments. Loop with automatic
 * boluses can record about 600 a day, so a week may not fit. Three days do.
 */
const READ_CHUNK = 3 * 24 * HOUR;
/** More scaled-override time than this and the day is not an everyday day. */
const OVERRIDE_DAY_LIMIT = 2 * HOUR;
const UNKNOWN_BASAL_DAY_LIMIT = 30 * 60_000;
/** No pump delivers faster. A larger "rate" is a percentage or a mistake. */
const MAX_BASAL_RATE = 35;

type Row = Readonly<Record<string, unknown>>;
type Span = {startMs: number; endMs: number};

const deviceMinuteOfDay = (timestampMs: number) => {
  const local = new Date(timestampMs);
  return local.getHours() * 60 + local.getMinutes();
};

/**
 * Loop runs its schedules in the pump's time zone, uploaded as a fixed offset
 * such as "ETC/GMT-3". It does not follow daylight saving until the pump
 * clock is changed, so it can differ from the phone by an hour or more.
 */
function scheduleClock(zone: string | null): (timestampMs: number) => number {
  if (!zone) {
    return deviceMinuteOfDay;
  }
  const fixed = (offsetMinutes: number) => (timestampMs: number) =>
    (((Math.floor(timestampMs / 60_000) + offsetMinutes) % 1440) + 1440) % 1440;
  const plain = /^(?:GMT|UTC)?([+-])(\d{1,2})(?::(\d{2}))?$/i.exec(zone);
  if (plain) {
    const minutes = Number(plain[2]) * 60 + Number(plain[3] ?? 0);
    return fixed(plain[1] === '-' ? -minutes : minutes);
  }
  // POSIX sign: Etc/GMT-3 is three hours ahead of UTC.
  const posix = /^Etc\/GMT([+-])(\d{1,2})$/i.exec(zone);
  if (posix) {
    return fixed((posix[1] === '-' ? 1 : -1) * Number(posix[2]) * 60);
  }
  if (/^(?:Etc\/)?(?:UTC|GMT|Z)$/i.test(zone)) {
    return fixed(0);
  }
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return deviceMinuteOfDay;
  }
  // Offsets change on quarter hours at the finest. Format once per quarter.
  const offsets = new Map<number, number>();
  return timestampMs => {
    const utcMinute = Math.floor(timestampMs / 60_000);
    const quarter = Math.floor(utcMinute / 15);
    let offset = offsets.get(quarter);
    if (offset === undefined) {
      const parts = format.formatToParts(quarter * 15 * 60_000);
      const part = (type: string) =>
        Number(parts.find(item => item.type === type)?.value);
      const local = (part('hour') % 24) * 60 + part('minute');
      if (!Number.isFinite(local)) {
        return deviceMinuteOfDay(timestampMs);
      }
      offset = local - (((quarter * 15) % 1440) + 1440) % 1440;
      offsets.set(quarter, offset);
    }
    return (((utcMinute + offset) % 1440) + 1440) % 1440;
  };
}

const overlap = (a: Span, b: Span) =>
  Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
const eventType = (row: Row) =>
  typeof row.eventType === 'string' ? row.eventType.trim() : '';
const usable = (row: Row) => row.isValid !== false && row.deleted !== true;

/**
 * Units a basal record delivered. Loop uploads the delivered amount. When it
 * is absent the programmed rate stands in: older Loop versions upload no
 * amount, and Loop records a pump suspend as a zero temp basal without one.
 * Skipping such a record would count the time as scheduled basal.
 * https://github.com/LoopKit/NightscoutService/blob/dev/NightscoutServiceKit/Extensions/DoseEntry.swift
 */
function basalUnits(
  row: Row,
  span: Span,
  scheduledAt: (timestampMs: number) => number,
): number | undefined {
  const loop =
    typeof row.enteredBy === 'string' &&
    row.enteredBy.toLowerCase().startsWith('loop://');
  const explicit = row.deliveredUnits ?? (loop ? row.amount : undefined);
  if (explicit != null) {
    return parseInsulinNumber(explicit);
  }
  if (row.reason === 'suspend') {
    return 0;
  }
  let rate: number | undefined;
  if (row.absolute != null) {
    rate = parseInsulinNumber(row.absolute);
  } else if (row.percent != null) {
    // Nightscout's percent is the change from the schedule: -100 stops it.
    const percent = Number(row.percent);
    rate =
      typeof row.percent !== 'boolean' && percent >= -100 && percent <= 400
        ? scheduledAt(span.startMs) * (1 + percent / 100)
        : undefined;
  } else if (row.temp !== 'percent') {
    rate = parseInsulinNumber(row.rate);
  }
  return rate === undefined || rate > MAX_BASAL_RATE
    ? undefined
    : (rate * (span.endMs - span.startMs)) / HOUR;
}

/**
 * Recorded basal as one timeline. A later record replaces a running one from
 * its start, as on the pump. Time with no record is left to the engine, which
 * counts it as scheduled basal: Loop uploads nothing while the schedule runs.
 */
function basalTimeline(
  records: readonly Row[],
  period: Span,
  observedAtMs: number,
  scheduledAt: (timestampMs: number) => number,
) {
  const spans: (Span & {units: number | undefined})[] = [];
  const suspends: number[] = [];
  /** Moments that prove the pump was delivering again. */
  const running: number[] = [];
  /** Moments a running temporary basal stopped. */
  const cuts: number[] = [];
  for (const row of deduplicateInsulinRecords(records)) {
    const startMs = getInsulinStartMs(row);
    if (
      !usable(row) ||
      !Number.isFinite(startMs) ||
      startMs >= period.endMs ||
      startMs > observedAtMs
    ) {
      continue;
    }
    const type = eventType(row);
    if (/^Suspend Pump$/i.test(type)) {
      suspends.push(startMs);
      cuts.push(startMs);
    } else if (/^Resume Pump$/i.test(type)) {
      running.push(startMs);
      cuts.push(startMs);
    } else if (/bolus/i.test(type)) {
      if (getRecordedBolusUnits(row)) {
        running.push(startMs);
      }
    } else if (/^(Temp Basal|Basal)$/i.test(type)) {
      const endMs = getInsulinEndMs(row, startMs);
      if (endMs === startMs) {
        // Nightscout convention: a zero-length temp basal cancels the last.
        cuts.push(startMs);
        running.push(startMs);
        continue;
      }
      const span = {startMs, endMs};
      const finished =
        Number.isFinite(endMs) &&
        endMs > startMs &&
        endMs <= observedAtMs &&
        row.isMutable !== true &&
        row.mutable !== true;
      spans.push({
        startMs,
        // An unfinished or undated record leaves the time after it unknown.
        endMs: finished ? endMs : period.endMs,
        units: finished ? basalUnits(row, span, scheduledAt) : undefined,
      });
      if (row.reason !== 'suspend') {
        running.push(startMs);
      }
    }
  }
  for (const startMs of suspends) {
    const endMs = Math.min(
      period.endMs,
      ...running.filter(at => at > startMs),
    );
    spans.push({startMs, endMs, units: 0});
  }
  spans.sort((a, b) => a.startMs - b.startMs);
  const starts = [...new Set([...spans.map(span => span.startMs), ...cuts])].sort(
    (a, b) => a - b,
  );
  const deliveries: (Span & {units: number})[] = [];
  const unknown: Span[] = [];
  let cursor = 0;
  for (const span of spans) {
    while (cursor < starts.length && starts[cursor]! <= span.startMs) {
      cursor++;
    }
    const endMs = Math.min(span.endMs, starts[cursor] ?? Infinity);
    if (endMs <= span.startMs || endMs <= period.startMs) {
      continue;
    }
    if (span.units === undefined) {
      unknown.push({startMs: span.startMs, endMs});
    } else {
      deliveries.push({
        startMs: span.startMs,
        endMs,
        units:
          (span.units * (endMs - span.startMs)) / (span.endMs - span.startMs),
      });
    }
  }
  return {deliveries, unknown};
}

/**
 * Loop overrides that scale insulin needs. Loop then doses on a scaled basal,
 * ISF and carb ratio for exercise, illness and the like, so those hours
 * describe that state and not the everyday settings.
 * https://github.com/LoopKit/NightscoutKit/blob/main/Sources/NightscoutKit/Models/Treatments/OverrideTreatment.swift
 */
function scaledOverrides(
  records: readonly Row[],
  period: Span,
  observedAtMs: number,
): Span[] {
  const overrides = deduplicateInsulinRecords(records)
    .filter(row => usable(row) && /^Temporary Override$/i.test(eventType(row)))
    .map(row => ({row, startMs: getInsulinStartMs(row)}))
    .filter(item => Number.isFinite(item.startMs) && item.startMs < period.endMs)
    .sort((a, b) => a.startMs - b.startMs);
  return overrides.flatMap(({row, startMs}, index) => {
    const factor = parseInsulinNumber(row.insulinNeedsScaleFactor);
    if (factor === undefined || Math.abs(factor - 1) < 0.005) {
      return [];
    }
    const minutes = parseInsulinNumber(row.duration);
    // An indefinite override runs until the next one starts.
    const endMs = minutes
      ? startMs + minutes * 60_000
      : overrides[index + 1]?.startMs ?? Math.min(period.endMs, observedAtMs);
    return endMs > startMs ? [{startMs, endMs}] : [];
  });
}

/** Loop's exponential model peaks, by the brand it records on each dose. */
function recordedInsulin(records: readonly Row[], period: Span) {
  const brands = new Set<string>();
  for (const row of records) {
    const at = getInsulinStartMs(row);
    if (
      usable(row) &&
      typeof row.insulinType === 'string' &&
      row.insulinType.trim() &&
      at >= period.startMs &&
      at < period.endMs
    ) {
      brands.add(row.insulinType.trim().slice(0, 24));
    }
  }
  if (brands.size !== 1) {
    return {};
  }
  const [insulinBrand] = [...brands] as [string];
  const peak = /fiasp|lyumjev/i.test(insulinBrand)
    ? 55
    : /afrezza/i.test(insulinBrand)
    ? 29
    : /novolog|novorapid|humalog|apidra/i.test(insulinBrand)
    ? 75
    : undefined;
  return {
    insulinBrand,
    ...(peak === undefined ? {} : {insulinPeakMinutes: peak}),
  };
}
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
    // A new pump time zone moves every schedule slot.
    profile.timeZone,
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
    for (let from = readStart; from < windowEnd; from += READ_CHUNK) {
      bounds.push({from, until: Math.min(from + READ_CHUNK, windowEnd)});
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
    const minuteOfDay = scheduleClock(latest.timeZone);
    const events = treatmentFacts(records, period, observedAtMs);
    const {deliveries, unknown} = basalTimeline(
      records,
      period,
      observedAtMs,
      at => lookupSlot(basal, minuteOfDay(at)),
    );
    const overrides = scaledOverrides(records, period, observedAtMs);
    const covered = (day: Span, spans: readonly Span[]) =>
      spans.reduce((total, span) => total + overlap(day, span), 0);
    const daysExcluded = {override: 0, basalUnknown: 0};
    days = days.filter(day => {
      if (covered(day, unknown) > UNKNOWN_BASAL_DAY_LIMIT) {
        daysExcluded.basalUnknown++;
        return false;
      }
      if (covered(day, overrides) >= OVERRIDE_DAY_LIMIT) {
        daysExcluded.override++;
        return false;
      }
      return true;
    });
    if (days.length < MIN_DAYS) {
      return {
        unavailable: 'history',
        detail:
          daysExcluded.override >= daysExcluded.basalUnknown
            ? 'override'
            : 'basalRecords',
      };
    }
    const tuneInput: TuneInput = {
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
    };
    const tuned = tuneSettings(tuneInput);
    if (!tuned || tuned.daysUsed < MIN_DAYS) {
      return {unavailable: 'history'};
    }
    const card = buildSettingsSuggestion(
      tuned,
      {
        startDate: formatISO(days[0]!.startMs, {representation: 'date'}),
        endDate: formatISO(days[days.length - 1]!.startMs, {
          representation: 'date',
        }),
      },
      isfUnit,
    );
    const targetLow = latest.schedules.targetLow?.[0]?.value;
    const targetHigh = latest.schedules.targetHigh?.[0]?.value;
    const explained = safely(() => explain(tuneInput, tuned, card, {
      mmol: isfUnit === 'mmol/L/U',
      range: ports.targetRange ?? {min: 70, max: 180},
      ...(targetLow && targetHigh
        ? {
            correctionTarget:
              ((targetLow + targetHigh) / 2) *
              (latest.units.targetLow === 'mmol/L' ? MMOL : 1),
          }
        : {}),
    }));
    return {
      suggestion: {...card, ...explained},
      loader: {
        scheduleTimeZone: latest.timeZone,
        daysExcluded,
        ...recordedInsulin(records, {
          startMs: days[0]!.startMs,
          endMs: windowEnd,
        }),
      },
    };
  };

/** The numbers stand even when their explanation cannot be built. */
function safely(run: () => ReturnType<typeof explain>) {
  try {
    return run();
  } catch {
    return {};
  }
}

/**
 * The "why" sentences and the average-day simulation. They only describe the
 * suggestion, so a failure here never withholds the numbers themselves.
 */
function explain(
  input: TuneInput,
  tuned: TuneResult,
  card: SettingsSuggestion,
  options: {
    mmol: boolean;
    range: {min: number; max: number};
    correctionTarget?: number;
  },
): Pick<SettingsSuggestion, 'why' | 'simulation'> {
  // What the card shows after rounding and the noise threshold, per hour and
  // per slot, so the explanation never describes a change that is not shown.
  const inMgdl = options.mmol ? MMOL : 1;
  const hourOf = (clock: string) => Number(clock.slice(0, 2));
  const basal = Array.from({length: 24}, (_, hour) => {
    const block = card.basal.find(
      item => hourOf(item.from) <= hour && hour < hourOf(item.until),
    );
    return {
      hour,
      current: block?.current ?? tuned.basal[hour]!.current,
      suggested: block?.suggested ?? tuned.basal[hour]!.current,
    };
  });
  const slots = (list: SettingsSuggestion['isf'], factor: number) =>
    list.map(block => ({
      minutes: hourOf(block.from) * 60 + Number(block.from.slice(3, 5)),
      current: block.current * factor,
      suggested: block.suggested * factor,
    }));
  const isf = slots(card.isf, inMgdl);
  const carbRatio = slots(card.carbRatio, 1);
  const result: {
    why?: NonNullable<SettingsSuggestion['why']>;
    simulation?: NonNullable<SettingsSuggestion['simulation']>;
  } = {};
  try {
    const evidence = buildSettingsEvidence(input, tuned);
    const delivery = summarizeDelivery({
      days: input.days,
      boluses: input.boluses,
      basalDeliveries: input.basalDeliveries,
      scheduledHourlyBasal: tuned.basal.map(hour => hour.current),
      carbs: input.carbs,
      minuteOfDay: input.minuteOfDay,
    });
    const checks = crossCheckSettings({delivery, basal, isf, carbRatio});
    const lines = (locale: 'en' | 'he') =>
      [
        ...describeEvidence(
          evidence,
          locale,
          options.mmol ? 'mmol/L' : 'mg/dL',
        )
          // The steadiest evidence first, and only for what the card changes.
          .filter(item => item.confidence !== 'thin' || item.opposes)
          // One sentence each. The person asked for the bottom line.
          .slice(0, 2)
          .map(item => item.sentences[0] ?? ''),
        ...(checks ? describeCrossChecks(checks, locale, basal) : []).slice(
          0,
          1,
        ),
      ]
        .filter(line => line && line.length <= 320)
        .slice(0, 3);
    const en = lines('en');
    const he = lines('he');
    if (en.length && he.length) {
      result.why = {en, he};
    }
  } catch {
    // The table still stands without its explanation.
  }
  try {
    const simulation = simulateSettings({
      days: tuned.daysUsed,
      glucose: input.glucose.filter(reading =>
        input.days.some(
          day =>
            reading.timestampMs >= day.startMs &&
            reading.timestampMs < day.endMs,
        ),
      ),
      carbs: input.carbs,
      basal: {
        current: basal.map(hour => hour.current),
        suggested: basal.map(hour => hour.suggested),
      },
      isf,
      carbRatio,
      diaHours: input.profile.diaHours,
      minuteOfDay: input.minuteOfDay,
      targetMin: options.range.min,
      targetMax: options.range.max,
      ...(options.correctionTarget
        ? {correctionTargetMgdl: options.correctionTarget}
        : {}),
    });
    if (simulation) {
      // Whole numbers are enough for a chart and keep the stored card small.
      result.simulation = {
        ...simulation,
        points: simulation.points.map(point => ({
          minute: point.minute,
          actual: Math.round(point.actual),
          low: Math.round(point.low),
          high: Math.round(point.high),
          simulated: Math.round(point.simulated),
        })),
      };
    }
  } catch {
    // No chart is better than a wrong one.
  }
  return result;
}
