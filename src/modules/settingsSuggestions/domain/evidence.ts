/**
 * Evidence a person can check by eye for each suggested settings change.
 *
 * These are the checks a diabetes clinic asks for, run on recorded history:
 * - Basal: a stretch with no food and little active insulin should stay
 *   within about 30 mg/dL; a basal change is made about two hours ahead.
 * - Sensitivity: a correction with no food is watched for 3 to 4 hours.
 * - Carb ratio: glucose should be back near its start about 4 hours later.
 *
 * Loop keeps adjusting insulin, so a raw glucose change alone would hide a
 * wrong setting. Each check therefore also reports the change with the effect
 * of the recorded insulin replaced by what the setting alone would have given.
 *
 * Nothing here reads the engine's internals. It shares only the insulin curve
 * and the inputs, so a disagreement with the engine is real information.
 * Pure and deterministic: no clock, no time zone.
 */
import {
  insulinCurve,
  lookupSlot,
  type TuneInput,
  type TuneResult,
} from './autotune';

export type EvidenceConfidence = 'consistent' | 'mixed' | 'thin';
/** Which way a setting's number moves. */
export type SettingDirection = 'raise' | 'lower' | 'none';
export type EvidenceAgreement = 'agrees' | 'opposes' | 'unclear';

interface EvidenceVerdict {
  /** What the engine suggests for this setting. */
  readonly suggested: SettingDirection;
  /** What the simple statistic alone points to. */
  readonly observed: SettingDirection;
  /** `opposes` is the flag to show: the simple check points the other way. */
  readonly agreement: EvidenceAgreement;
  readonly confidence: EvidenceConfidence;
  /** Episodes that lean the same way as `observed`, out of all of them. */
  readonly agreeing: number;
}

export interface BasalWindowEvidence extends EvidenceVerdict {
  /** The basal hours that change, local clock HH:MM. */
  readonly from: string;
  readonly until: string;
  /** The hours of glucose that were looked at, two hours later. */
  readonly observedFrom: string;
  readonly observedUntil: string;
  readonly isNight: boolean;
  /** Days with no carbs, little active insulin and sensor cover. */
  readonly days: number;
  /** Raw sensor change over the observed hours, counted per day. */
  readonly rose: number;
  readonly fell: number;
  readonly steady: number;
  /** mg/dL, end minus start. Null when no day qualified. */
  readonly medianChange: number | null;
  /** U that acted beyond scheduled basal; negative when Loop held back. */
  readonly medianNetInsulin: number | null;
  /** mg/dL change had only scheduled basal been given. */
  readonly medianChangeAtSchedule: number | null;
}

export interface IsfEvidence extends EvidenceVerdict {
  /** Corrections at 150 mg/dL or more with no carbs three hours either side. */
  readonly corrections: number;
  /** Observed fall divided by the fall the current sensitivity predicts. */
  readonly medianRatio: number | null;
  /** mg/dL */
  readonly medianExpectedFall: number | null;
  readonly medianObservedFall: number | null;
  readonly fellLess: number;
  readonly fellMore: number;
  readonly asExpected: number;
}

export interface CarbRatioEvidence extends EvidenceVerdict {
  readonly meals: number;
  /** mg/dL from meal start to four hours later, raw sensor. */
  readonly medianChange: number | null;
  /** Insulin that acted in those hours over carbs divided by the ratio. */
  readonly medianInsulinShare: number | null;
  /** mg/dL change had exactly the ratio's dose acted. */
  readonly medianChangeAtRatio: number | null;
  /** Counted on the change at the ratio's dose. */
  readonly endedHigher: number;
  readonly endedLower: number;
  readonly endedNear: number;
}

export interface SettingsEvidence {
  /** One per run of basal hours the engine moves the same way. */
  readonly basal: readonly BasalWindowEvidence[];
  readonly isf: IsfEvidence;
  readonly carbRatio: CarbRatioEvidence;
}

const MIN = 60_000;
const HOUR = 3_600_000;
/** A clinic calls a fasting stretch steady within 30 mg/dL. Half of that
 * counts as a lean here, because Loop has already absorbed part of the error. */
export const BASAL_BAND_MGDL = 15;
/** A basal change is made about two hours before the glucose change. */
export const BASAL_LEAD_HOURS = 2;
const BASAL_MIN_OBSERVED_HOURS = 2;
const BASAL_MAX_WINDOW_HOURS = 6;
const BASAL_SPLIT_HOURS = 4;
/** Half the 0.05 U/h step a pump accepts. */
const BASAL_MIN_CHANGE = 0.025;
const FASTING_HOURS = 4;
/** Active insulin worth at most this much glucose counts as "little". */
const LOW_IOB_MGDL = 50;
export const ISF_BAND = 0.15;
const ISF_START_MGDL = 150;
const ISF_WATCH_HOURS = 3;
const ISF_MIN_EXPECTED_FALL = 30;
export const CARB_BAND_MGDL = 20;
const MEAL_WATCH_HOURS = 4;
const MEAL_CLEAR_HOURS = 3;
const MEAL_GROUP_MIN = 60;
const MEAL_MIN_GRAMS = 15;
/** Below this a multiplier does not survive rounding on the card. */
const MULTIPLIER_MIN_CHANGE = 0.02;
export const MIN_EPISODES = {basal: 5, isf: 5, carbRatio: 6} as const;
/** Share of episodes that must lean one way to be called consistent. */
export const CONSISTENT_SHARE = 2 / 3;

const clock = (minutes: number) => {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(
    wrapped % 60,
  ).padStart(2, '0')}`;
};

function median(values: readonly number[]): number | null {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
const rounded = (value: number | null, digits = 0) => {
  if (value === null) {
    return null;
  }
  const factor = 10 ** digits;
  // Adding zero turns a negative zero into zero.
  return Math.round(value * factor) / factor + 0;
};

/**
 * The transparent rule behind every confidence word:
 * thin = fewer episodes than the minimum; consistent = two thirds or more of
 * the episodes lean the same way as their median; mixed = anything else.
 * A lean needs the median past half the band, so sensor noise is not a lean.
 */
function verdict(
  values: readonly number[],
  band: number,
  neutral: number,
  minimum: number,
  suggested: SettingDirection,
  /** Setting direction when the value is above neutral. */
  above: 'raise' | 'lower',
): EvidenceVerdict & {up: number; down: number; near: number} {
  let up = 0;
  let down = 0;
  for (const value of values) {
    if (value >= neutral + band) {
      up++;
    } else if (value <= neutral - band) {
      down++;
    }
  }
  const near = values.length - up - down;
  const middle = median(values);
  const below = above === 'raise' ? 'lower' : 'raise';
  let observed: SettingDirection = 'none';
  if (middle !== null && middle >= neutral + band / 2 && up > down) {
    observed = above;
  } else if (middle !== null && middle <= neutral - band / 2 && down > up) {
    observed = below;
  }
  const agreeing = observed === 'none' ? near : observed === above ? up : down;
  const confidence: EvidenceConfidence =
    values.length < minimum
      ? 'thin'
      : agreeing >= values.length * CONSISTENT_SHARE
      ? 'consistent'
      : 'mixed';
  let agreement: EvidenceAgreement = 'unclear';
  if (confidence !== 'thin') {
    if (observed === suggested) {
      agreement = 'agrees';
    } else if (observed !== 'none' && suggested !== 'none') {
      agreement = 'opposes';
    }
  }
  return {suggested, observed, agreement, confidence, agreeing, up, down, near};
}

const multiplierDirection = (multiplier: number): SettingDirection =>
  multiplier >= 1 + MULTIPLIER_MIN_CHANGE
    ? 'raise'
    : multiplier <= 1 - MULTIPLIER_MIN_CHANGE
    ? 'lower'
    : 'none';

/** Runs of hours the engine moves the same way; long runs are split. */
function basalWindows(result: TuneResult) {
  const direction = Array.from({length: 24}, (_, hour): SettingDirection => {
    const entry = result.basal[hour];
    const change = entry ? entry.suggested - entry.current : 0;
    return change >= BASAL_MIN_CHANGE
      ? 'raise'
      : change <= -BASAL_MIN_CHANGE
      ? 'lower'
      : 'none';
  });
  const windows: {from: number; until: number; suggested: 'raise' | 'lower'}[] =
    [];
  let hour = 0;
  while (hour < 24) {
    const suggested = direction[hour]!;
    let until = hour + 1;
    while (until < 24 && direction[until] === suggested) {
      until++;
    }
    if (suggested !== 'none') {
      const length = until - hour;
      const parts =
        length > BASAL_MAX_WINDOW_HOURS
          ? Math.ceil(length / BASAL_SPLIT_HOURS)
          : 1;
      for (let part = 0; part < parts; part++) {
        windows.push({
          from: hour + Math.round((length * part) / parts),
          until: hour + Math.round((length * (part + 1)) / parts),
          suggested,
        });
      }
    }
    hour = until;
  }
  return windows;
}

export function buildSettingsEvidence(
  input: TuneInput,
  result: TuneResult,
): SettingsEvidence {
  const {profile, minuteOfDay} = input;
  const days = input.days.filter(day => day.endMs > day.startMs);
  const rangeStart = days[0]?.startMs ?? 0;
  const rangeEnd = days[days.length - 1]?.endMs ?? 0;
  // The engine's own guard: the curve needs at least five hours.
  const dia = Math.min(12, Math.max(5, profile.diaHours || 6));

  const readings = input.glucose
    .filter(
      reading =>
        Number.isFinite(reading.timestampMs) &&
        reading.mgdl >= 40 &&
        reading.mgdl <= 500,
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);
  const firstAtOrAfter = <T>(
    items: readonly T[],
    time: (item: T) => number,
    at: number,
  ) => {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (time(items[middle]!) < at) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  };
  const readingTime = (reading: {timestampMs: number}) => reading.timestampMs;
  const glucoseIn = (from: number, to: number) => {
    const values: number[] = [];
    for (
      let index = firstAtOrAfter(readings, readingTime, from);
      index < readings.length && readings[index]!.timestampMs <= to;
      index++
    ) {
      values.push(readings[index]!.mgdl);
    }
    return values;
  };
  /** Readings near both ends and no gap over 45 minutes between them. */
  const covered = (from: number, to: number) => {
    let previous = from - 25 * MIN;
    for (
      let index = firstAtOrAfter(readings, readingTime, from);
      index < readings.length && readings[index]!.timestampMs <= to;
      index++
    ) {
      if (readings[index]!.timestampMs - previous > 45 * MIN) {
        return false;
      }
      previous = readings[index]!.timestampMs;
    }
    return previous >= from && to - previous <= 20 * MIN;
  };
  /** Median of the few readings around a moment, to steady sensor noise. */
  const glucoseAt = (at: number) =>
    median(glucoseIn(at - 7 * MIN, at + 7 * MIN));

  const carbs = input.carbs
    .filter(entry => entry.grams >= 1 && Number.isFinite(entry.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);
  const carbsIn = (from: number, to: number) => {
    let grams = 0;
    for (
      let index = firstAtOrAfter(carbs, readingTime, from);
      index < carbs.length && carbs[index]!.timestampMs < to;
      index++
    ) {
      grams += carbs[index]!.grams;
    }
    return grams;
  };

  // Net insulin: boluses, plus basal above or below schedule in 5-minute
  // pieces. Time with no basal record counts as scheduled, as in the engine.
  const boluses = input.boluses
    .filter(bolus => bolus.units > 0 && Number.isFinite(bolus.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);
  const pulses: {at: number; units: number}[] = boluses.map(bolus => ({
    at: bolus.timestampMs,
    units: bolus.units,
  }));
  for (const delivery of input.basalDeliveries) {
    const duration = delivery.endMs - delivery.startMs;
    if (!(duration > 0) || !(delivery.units >= 0)) {
      continue;
    }
    for (let at = delivery.startMs; at < delivery.endMs; at += 5 * MIN) {
      const piece = Math.min(5 * MIN, delivery.endMs - at);
      const units =
        (delivery.units * piece) / duration -
        (lookupSlot(profile.basal, minuteOfDay(at)) * piece) / HOUR;
      if (units !== 0) {
        pulses.push({at, units});
      }
    }
  }
  pulses.sort((a, b) => a.at - b.at);
  const pulseTime = (pulse: {at: number}) => pulse.at;
  /** Share of a pulse still to act; a pulse not yet given is all to come. */
  const remaining = (pulseAt: number, at: number) =>
    at < pulseAt ? 1 : insulinCurve((at - pulseAt) / MIN, dia).iob;
  const netIob = (at: number) => {
    let units = 0;
    for (
      let index = firstAtOrAfter(pulses, pulseTime, at - dia * HOUR);
      index < pulses.length && pulses[index]!.at <= at;
      index++
    ) {
      units += pulses[index]!.units * remaining(pulses[index]!.at, at);
    }
    return units;
  };
  /** Net units whose effect landed between the two times. */
  const acted = (from: number, to: number) => {
    let units = 0;
    for (
      let index = firstAtOrAfter(pulses, pulseTime, from - dia * HOUR);
      index < pulses.length && pulses[index]!.at < to;
      index++
    ) {
      const pulse = pulses[index]!;
      units +=
        pulse.units * (remaining(pulse.at, from) - remaining(pulse.at, to));
    }
    return units;
  };
  const sensitivity = (at: number) => lookupSlot(profile.isf, minuteOfDay(at));

  // Basal: the same clock hours on every day, when they were a fasting test.
  const basal = basalWindows(result).map((window): BasalWindowEvidence => {
    const observedFrom = (window.from + BASAL_LEAD_HOURS) * 60;
    const length =
      Math.max(BASAL_MIN_OBSERVED_HOURS, window.until - window.from) * HOUR;
    const changes: number[] = [];
    const atSchedule: number[] = [];
    const insulin: number[] = [];
    for (const day of days) {
      const offset =
        (((observedFrom - minuteOfDay(day.startMs)) % 1440) + 1440) % 1440;
      const from = day.startMs + offset * MIN;
      const to = from + length;
      const sens = sensitivity(from);
      const start = glucoseAt(from);
      const end = glucoseAt(to);
      const before = glucoseIn(from - 3 * HOUR, from);
      if (
        start === null ||
        end === null ||
        !covered(from, to) ||
        carbsIn(from - FASTING_HOURS * HOUR, to) > 0 ||
        Math.abs(netIob(from)) * sens > LOW_IOB_MGDL ||
        // A rise after a low is recovery, not a basal signal.
        before.some(value => value < 70)
      ) {
        continue;
      }
      const net = acted(from, to);
      changes.push(end - start);
      insulin.push(net);
      atSchedule.push(end - start + net * sens);
    }
    const raw = verdict(changes, BASAL_BAND_MGDL, 0, 0, 'none', 'raise');
    const judged = verdict(
      atSchedule,
      BASAL_BAND_MGDL,
      0,
      MIN_EPISODES.basal,
      window.suggested,
      'raise',
    );
    const startMinute = ((observedFrom % 1440) + 1440) % 1440;
    return {
      from: clock(window.from * 60),
      until: window.until === 24 ? '24:00' : clock(window.until * 60),
      observedFrom: clock(observedFrom),
      observedUntil: clock(observedFrom + length / MIN),
      isNight: startMinute >= 21 * 60 || startMinute < 5 * 60,
      days: changes.length,
      rose: raw.up,
      fell: raw.down,
      steady: raw.near,
      medianChange: rounded(median(changes)),
      medianNetInsulin: rounded(median(insulin), 2),
      medianChangeAtSchedule: rounded(median(atSchedule)),
      suggested: judged.suggested,
      observed: judged.observed,
      agreement: judged.agreement,
      confidence: judged.confidence,
      agreeing: judged.agreeing,
    };
  });

  // Sensitivity: a bolus while high, with no carbs three hours either side.
  const ratios: number[] = [];
  const expectedFalls: number[] = [];
  const observedFalls: number[] = [];
  let free = rangeStart;
  for (const bolus of boluses) {
    const from = bolus.timestampMs;
    const to = from + ISF_WATCH_HOURS * HOUR;
    if (from < free || to > rangeEnd) {
      continue;
    }
    const start = glucoseAt(from);
    const end = glucoseAt(to);
    if (
      start === null ||
      end === null ||
      start < ISF_START_MGDL ||
      !covered(from, to) ||
      carbsIn(from - ISF_WATCH_HOURS * HOUR, to) > 0
    ) {
      continue;
    }
    // Every unit that acted counts, so Loop's small boluses add up.
    const expected = acted(from, to) * sensitivity(from);
    if (expected < ISF_MIN_EXPECTED_FALL) {
      continue;
    }
    ratios.push((start - end) / expected);
    expectedFalls.push(expected);
    observedFalls.push(start - end);
    free = to;
  }
  const isfVerdict = verdict(
    ratios,
    ISF_BAND,
    1,
    MIN_EPISODES.isf,
    multiplierDirection(result.isf.multiplier),
    'raise',
  );

  // Carb ratio: meals with a clear three hours before and four hours after.
  const mealChanges: number[] = [];
  const mealShares: number[] = [];
  const mealAtRatio: number[] = [];
  for (let index = 0; index < carbs.length; index++) {
    const first = carbs[index]!;
    const from = first.timestampMs;
    const to = from + MEAL_WATCH_HOURS * HOUR;
    const groupEnd = from + MEAL_GROUP_MIN * MIN;
    let grams = 0;
    let dose = 0;
    let last = index;
    while (last < carbs.length && carbs[last]!.timestampMs < to) {
      const entry = carbs[last]!;
      grams += entry.grams;
      dose +=
        entry.grams /
        lookupSlot(profile.carbRatio, minuteOfDay(entry.timestampMs));
      last++;
    }
    const late = carbsIn(groupEnd, to) > 0;
    // Later entries inside the four hours belong to this eating occasion.
    index = last - 1;
    const start = glucoseAt(from);
    const end = glucoseAt(to);
    const sens = sensitivity(from);
    if (
      late ||
      from < rangeStart ||
      to > rangeEnd ||
      grams < MEAL_MIN_GRAMS ||
      !(dose > 0) ||
      start === null ||
      end === null ||
      start < 70 ||
      start > 180 ||
      !covered(from, to) ||
      carbsIn(from - MEAL_CLEAR_HOURS * HOUR, from) > 0 ||
      Math.abs(netIob(from - 20 * MIN)) * sens > LOW_IOB_MGDL
    ) {
      continue;
    }
    // From 20 minutes before, so a bolus given ahead of the meal counts.
    const used = acted(from - 20 * MIN, to);
    mealChanges.push(end - start);
    mealShares.push(used / dose);
    mealAtRatio.push(end - start + (used - dose) * sens);
  }
  const mealVerdict = verdict(
    mealAtRatio,
    CARB_BAND_MGDL,
    0,
    MIN_EPISODES.carbRatio,
    multiplierDirection(result.carbRatio.multiplier),
    // Ending higher means more insulin per gram: a smaller ratio number.
    'lower',
  );

  return {
    basal,
    isf: {
      corrections: ratios.length,
      medianRatio: rounded(median(ratios), 2),
      medianExpectedFall: rounded(median(expectedFalls)),
      medianObservedFall: rounded(median(observedFalls)),
      fellLess: isfVerdict.down,
      fellMore: isfVerdict.up,
      asExpected: isfVerdict.near,
      suggested: isfVerdict.suggested,
      observed: isfVerdict.observed,
      agreement: isfVerdict.agreement,
      confidence: isfVerdict.confidence,
      agreeing: isfVerdict.agreeing,
    },
    carbRatio: {
      meals: mealChanges.length,
      medianChange: rounded(median(mealChanges)),
      medianInsulinShare: rounded(median(mealShares), 2),
      medianChangeAtRatio: rounded(median(mealAtRatio)),
      endedHigher: mealVerdict.up,
      endedLower: mealVerdict.down,
      endedNear: mealVerdict.near,
      suggested: mealVerdict.suggested,
      observed: mealVerdict.observed,
      agreement: mealVerdict.agreement,
      confidence: mealVerdict.confidence,
      agreeing: mealVerdict.agreeing,
    },
  };
}

export interface EvidenceText {
  readonly section: 'basal' | 'isf' | 'carbRatio';
  /** Basal only: the hours that change. */
  readonly window?: {readonly from: string; readonly until: string};
  readonly confidence: EvidenceConfidence;
  readonly confidenceLabel: string;
  /** True when the simple check points the other way from the suggestion. */
  readonly opposes: boolean;
  /** Facts only, one short sentence each. The last one states the rule. */
  readonly sentences: readonly string[];
}

type Locale = 'en' | 'he';
type Unit = 'mg/dL' | 'mmol/L';
const MMOL = 18.0182;
// Keeps a signed number left to right inside a Hebrew sentence.
const LTR = '\u200e';

const COPY = {
  en: {
    confidence: {consistent: 'Consistent', mixed: 'Mixed', thin: 'Thin'},
    unit: {'mg/dL': 'mg/dL', 'mmol/L': 'mmol/L'},
    nights: 'nights',
    days: 'days',
    corrections: 'corrections',
    meals: 'meals',
    basalNone: (night: boolean, from: string, until: string) =>
      `No ${
        night ? 'night' : 'day'
      } qualified for ${from}–${until}: carbs, active insulin or sensor gaps were always present.`,
    basal: (
      count: number,
      total: number,
      noun: string,
      move: 'rose' | 'fell' | 'steady',
      from: string,
      until: string,
      change: string,
    ) =>
      `${count} of ${total} ${noun} with no carbs and little active insulin: glucose ${
        move === 'rose' ? 'rose' : move === 'fell' ? 'fell' : 'held steady'
      } ${from}–${until}, median change ${change}.`,
    basalLoop: (units: string, more: boolean, change: string) =>
      `A median ${units} U ${
        more ? 'more' : 'less'
      } than scheduled basal acted there; at scheduled basal the estimated change is ${change}.`,
    isfNone: (start: string) =>
      `No correction qualified: glucose of ${start} or more, no carbs three hours before and after.`,
    isf: (count: number, percent: number) =>
      `${count} corrections with no carbs: over 3 hours glucose fell a median ${percent}% of what the current sensitivity predicts.`,
    isfCounts: (less: number, more: number, near: number) =>
      `${less} fell less than predicted, ${more} fell more, ${near} were within 15%.`,
    mealNone: (low: string, high: string) =>
      `No meal qualified: 15 g or more, glucose ${low}–${high} at the start, no other carbs nearby.`,
    meal: (count: number, change: string) =>
      `${count} meals: median glucose change from meal start to 4 hours later was ${change}.`,
    mealShare: (percent: number) =>
      `Insulin acting in those hours was a median ${percent}% of the dose the current ratio gives.`,
    mealCounts: (higher: number, lower: number, near: number, band: string) =>
      `At exactly the ratio's dose, ${higher} would end higher, ${lower} lower, ${near} within ±${band}.`,
    opposes:
      'This simple check points the opposite way from the suggested change.',
    unclear: 'This simple check shows no clear direction.',
    same: (label: string, count: number, total: number, noun: string) =>
      `${label}: ${count} of ${total} ${noun} lean the same way.`,
    flat: (label: string, count: number, total: number, noun: string) =>
      `${label}: ${count} of ${total} ${noun} show no clear change.`,
    thin: (label: string, total: number, noun: string, minimum: number) =>
      `${label}: ${total} ${noun} qualified; at least ${minimum} are needed.`,
  },
  he: {
    confidence: {consistent: 'עקבי', mixed: 'מעורב', thin: 'דל'},
    unit: {'mg/dL': 'מ"ג/ד"ל', 'mmol/L': 'mmol/L'},
    nights: 'לילות',
    days: 'ימים',
    corrections: 'תיקונים',
    meals: 'ארוחות',
    basalNone: (night: boolean, from: string, until: string) =>
      `אף ${
        night ? 'לילה' : 'יום'
      } לא התאים לבדיקה בין ${from} ל-${until}: תמיד היו פחמימות, אינסולין פעיל או פערים בחיישן.`,
    basal: (
      count: number,
      total: number,
      noun: string,
      move: 'rose' | 'fell' | 'steady',
      from: string,
      until: string,
      change: string,
    ) =>
      `ב-${count} מתוך ${total} ${noun} בלי פחמימות ועם מעט אינסולין פעיל הסוכר ${
        move === 'rose' ? 'עלה' : move === 'fell' ? 'ירד' : 'נשאר יציב'
      } בין ${from} ל-${until}; שינוי חציוני ${change}.`,
    basalLoop: (units: string, more: boolean, change: string) =>
      `בשעות האלה פעלו בחציון ${units} יח׳ ${
        more ? 'מעל הבזאל המתוכנן' : 'פחות מהבזאל המתוכנן'
      }; בבזאל המתוכנן השינוי המשוער הוא ${change}.`,
    isfNone: (start: string) =>
      `אף תיקון לא התאים לבדיקה: סוכר ${start} ומעלה, בלי פחמימות שלוש שעות לפני ואחרי.`,
    isf: (count: number, percent: number) =>
      `ב-${count} תיקונים בלי פחמימות הסוכר ירד תוך 3 שעות בחציון ${percent}% ממה שהרגישות הנוכחית חוזה.`,
    isfCounts: (less: number, more: number, near: number) =>
      `ב-${less} הירידה הייתה קטנה מהחזוי, ב-${more} גדולה ממנו, וב-${near} בטווח של 15%.`,
    mealNone: (low: string, high: string) =>
      `אף ארוחה לא התאימה לבדיקה: 15 גרם ומעלה, סוכר ${LTR}${low}–${high} בהתחלה, בלי פחמימות נוספות בסמוך.`,
    meal: (count: number, change: string) =>
      `ב-${count} ארוחות השינוי החציוני בסוכר מתחילת הארוחה ועד 4 שעות אחריה היה ${change}.`,
    mealShare: (percent: number) =>
      `האינסולין שפעל בשעות האלה היה בחציון ${percent}% מהמנה שהיחס הנוכחי נותן.`,
    mealCounts: (higher: number, lower: number, near: number, band: string) =>
      `במנה שהיחס נותן בדיוק, ${higher} היו מסתיימות גבוה יותר, ${lower} נמוך יותר, ו-${near} בטווח ±${band}.`,
    opposes: 'הבדיקה הפשוטה הזו מצביעה לכיוון ההפוך מהשינוי המוצע.',
    unclear: 'הבדיקה הפשוטה הזו לא מראה כיוון ברור.',
    same: (label: string, count: number, total: number, noun: string) =>
      `${label}: ${count} מתוך ${total} ${noun} באותו כיוון.`,
    flat: (label: string, count: number, total: number, noun: string) =>
      `${label}: ${count} מתוך ${total} ${noun} בלי שינוי ברור.`,
    thin: (label: string, total: number, noun: string, minimum: number) =>
      `${label}: ${total} ${noun} התאימו לבדיקה; נדרשים לפחות ${minimum}.`,
  },
} as const;

/**
 * Short sentences for the card. They state what was recorded and never what
 * to do. Glucose is shown in the unit the person uses.
 */
export function describeEvidence(
  evidence: SettingsEvidence,
  locale: Locale,
  unit: Unit = 'mg/dL',
): EvidenceText[] {
  const copy = COPY[locale];
  const amount = (mgdl: number) =>
    unit === 'mmol/L' ? (mgdl / MMOL).toFixed(1) : String(Math.round(mgdl));
  const withUnit = (mgdl: number) => `${amount(mgdl)} ${copy.unit[unit]}`;
  const signed = (mgdl: number) => {
    const text = amount(Math.abs(mgdl));
    const sign = Number(text) === 0 ? '' : mgdl > 0 ? '+' : '−';
    return `${LTR}${sign}${text} ${copy.unit[unit]}`;
  };
  const closing = (
    item: EvidenceVerdict,
    total: number,
    noun: string,
    minimum: number,
  ) => {
    const label = copy.confidence[item.confidence];
    const lines: string[] = [];
    if (item.agreement === 'opposes') {
      lines.push(copy.opposes);
    } else if (
      item.confidence !== 'thin' &&
      item.observed === 'none' &&
      item.suggested !== 'none'
    ) {
      lines.push(copy.unclear);
    }
    lines.push(
      item.confidence === 'thin'
        ? copy.thin(label, total, noun, minimum)
        : item.observed === 'none'
        ? copy.flat(label, item.agreeing, total, noun)
        : copy.same(label, item.agreeing, total, noun),
    );
    return lines;
  };
  const texts: EvidenceText[] = [];

  for (const window of evidence.basal) {
    const noun = window.isNight ? copy.nights : copy.days;
    const sentences: string[] = [];
    if (window.medianChange === null) {
      sentences.push(
        copy.basalNone(
          window.isNight,
          window.observedFrom,
          window.observedUntil,
        ),
      );
    } else {
      const move =
        window.rose > window.fell && window.rose >= window.steady
          ? 'rose'
          : window.fell > window.rose && window.fell >= window.steady
          ? 'fell'
          : 'steady';
      sentences.push(
        copy.basal(
          move === 'rose'
            ? window.rose
            : move === 'fell'
            ? window.fell
            : window.steady,
          window.days,
          noun,
          move,
          window.observedFrom,
          window.observedUntil,
          signed(window.medianChange),
        ),
      );
      const net = window.medianNetInsulin ?? 0;
      // Worth saying only when Loop's own adjustment changes the picture.
      if (
        window.medianChangeAtSchedule !== null &&
        Math.abs(window.medianChangeAtSchedule - window.medianChange) >= 5 &&
        Math.abs(net) >= 0.05
      ) {
        sentences.push(
          copy.basalLoop(
            Math.abs(net).toFixed(2),
            net > 0,
            signed(window.medianChangeAtSchedule),
          ),
        );
      }
    }
    sentences.push(...closing(window, window.days, noun, MIN_EPISODES.basal));
    texts.push({
      section: 'basal',
      window: {from: window.from, until: window.until},
      confidence: window.confidence,
      confidenceLabel: copy.confidence[window.confidence],
      opposes: window.agreement === 'opposes',
      sentences,
    });
  }

  const isf = evidence.isf;
  const isfSentences: string[] = [];
  if (isf.medianRatio === null) {
    isfSentences.push(copy.isfNone(withUnit(ISF_START_MGDL)));
  } else {
    isfSentences.push(
      copy.isf(isf.corrections, Math.round(isf.medianRatio * 100)),
      copy.isfCounts(isf.fellLess, isf.fellMore, isf.asExpected),
    );
  }
  isfSentences.push(
    ...closing(isf, isf.corrections, copy.corrections, MIN_EPISODES.isf),
  );
  texts.push({
    section: 'isf',
    confidence: isf.confidence,
    confidenceLabel: copy.confidence[isf.confidence],
    opposes: isf.agreement === 'opposes',
    sentences: isfSentences,
  });

  const meal = evidence.carbRatio;
  const mealSentences: string[] = [];
  if (meal.medianChange === null) {
    mealSentences.push(copy.mealNone(amount(70), withUnit(180)));
  } else {
    mealSentences.push(copy.meal(meal.meals, signed(meal.medianChange)));
    if (
      meal.medianInsulinShare !== null &&
      Math.abs(meal.medianInsulinShare - 1) >= 0.1
    ) {
      mealSentences.push(
        copy.mealShare(Math.round(meal.medianInsulinShare * 100)),
      );
    }
    mealSentences.push(
      copy.mealCounts(
        meal.endedHigher,
        meal.endedLower,
        meal.endedNear,
        withUnit(CARB_BAND_MGDL),
      ),
    );
  }
  mealSentences.push(
    ...closing(meal, meal.meals, copy.meals, MIN_EPISODES.carbRatio),
  );
  texts.push({
    section: 'carbRatio',
    confidence: meal.confidence,
    confidenceLabel: copy.confidence[meal.confidence],
    opposes: meal.agreement === 'opposes',
    sentences: mealSentences,
  });
  return texts;
}
