/**
 * Retrospective settings estimate in the style of oref0 Autotune.
 *
 * The categorisation and tuning rules are ported from oref0
 * (lib/autotune-prep/categorize.js and lib/autotune/index.js),
 * Copyright (c) 2015-2019 OpenAPS Contributors, MIT licence.
 * https://github.com/openaps/oref0
 *
 * Differences from oref0, on purpose:
 * - Schedules with several ISF or carb-ratio slots keep their shape. One
 *   multiplier is tuned and applied to every slot.
 * - Insulin curve (DIA and peak) is not tuned. The peak is fixed at 75 min.
 * - Only an hour with no basal readings that day leans toward its neighbours.
 *   oref0 also moves hours whose readings showed no deviation, which over
 *   many days drags a well-set hour toward a badly set one.
 * - The lean toward neighbours is clamped to the 0.7 to 1.2 band. oref0
 *   clamps before the lean, so its last day can leave the band.
 * - Net basal insulin is measured against the scheduled rate at each moment
 *   and spread evenly over the delivery. oref0 uses a four-hour average rate
 *   and 0.05 U pulses. Like oref0, net basal counts in IOB and in the insulin
 *   of a meal period.
 * - Insulin older than the DIA is ignored. oref0 autotune also drops
 *   everything older than six hours, even with a longer DIA.
 * - Glucose is put on a five-minute grid and a gap is never bridged, so the
 *   20-minute change is always over 20 minutes. oref0 compares the fourth
 *   older reading whatever its age.
 * - All carb entries before a reading join it at once. oref0 takes one
 *   treatment per reading, so a bolus logged with the carbs delays them.
 * - A meal period starts at the last reading before its carbs (within half
 *   an hour), not at the first usable reading after them, so the first
 *   minutes of the meal and a sensor gap around it stay inside the period.
 * - Carbs logged while glucose is missing still count toward the meal
 *   period, and carbs on board keep falling at the minimum rate. oref0
 *   leaves them out of the carb-ratio sum, which reads as a meal that needed
 *   more insulin per gram than it did.
 * - Meal readings are never moved into the sensitivity set. oref0 does that
 *   when a day has almost no basal or sensitivity readings.
 * - The expected glucose change is the mean insulin activity over the same
 *   20 minutes as the observed change. oref0 uses the activity at the end of
 *   the window, which on the falling tail of a bolus reads about 10% low and
 *   pushes a correct sensitivity up by that much.
 * - Insulin still on board when a meal period ends is taken off the insulin
 *   of that meal. oref0 records it and does not use it, so a correct carb
 *   ratio reads as too weak by up to half an hour of basal per meal.
 * - The median is the plain one (mean of the two middle values).
 *
 * Pure and deterministic. It never reads the clock or a time zone: the caller
 * supplies local days and a local minute-of-day function.
 */

export interface ScheduleSlot {
  /** Minutes after local midnight. The first slot starts at 0. */
  readonly minutes: number;
  readonly value: number;
}

export interface TuneProfile {
  /** U/h */
  readonly basal: readonly ScheduleSlot[];
  /** mg/dL per U */
  readonly isf: readonly ScheduleSlot[];
  /** g per U */
  readonly carbRatio: readonly ScheduleSlot[];
  readonly diaHours: number;
}

export interface TuneInput {
  /** Consecutive local days, oldest first. Each one is tuned in turn. */
  readonly days: readonly {readonly startMs: number; readonly endMs: number}[];
  readonly glucose: readonly {
    readonly timestampMs: number;
    readonly mgdl: number;
  }[];
  readonly boluses: readonly {
    readonly timestampMs: number;
    readonly units: number;
  }[];
  readonly carbs: readonly {
    readonly timestampMs: number;
    readonly grams: number;
  }[];
  /** Recorded basal deliveries. Time without a record counts as scheduled. */
  readonly basalDeliveries: readonly {
    readonly startMs: number;
    readonly endMs: number;
    readonly units: number;
  }[];
  readonly profile: TuneProfile;
  readonly minuteOfDay: (timestampMs: number) => number;
}

export interface TuneResult {
  readonly daysRequested: number;
  /** Days with enough sensor readings to take part. */
  readonly daysUsed: number;
  readonly basal: readonly {
    readonly hour: number;
    readonly current: number;
    readonly suggested: number;
    /** Five-minute readings attributed to basal in this hour, all days. */
    readonly samples: number;
  }[];
  readonly isf: {
    readonly multiplier: number;
    readonly samples: number;
    readonly slots: readonly SuggestedSlot[];
  };
  readonly carbRatio: {
    readonly multiplier: number;
    /** Meal periods of an hour or more that produced a ratio. */
    readonly meals: number;
    readonly slots: readonly SuggestedSlot[];
  };
  readonly counts: {
    readonly basal: number;
    readonly isf: number;
    readonly meal: number;
    readonly unannounced: number;
  };
  readonly carbEntries: number;
}

export interface SuggestedSlot {
  readonly minutes: number;
  readonly current: number;
  readonly suggested: number;
}

const STEP_MS = 300_000;
const STEP_MIN = 5;
const PEAK_MIN = 75;
/** oref0 default for the least carb effect assumed while carbs are on board. */
const MIN_5M_CARB_IMPACT = 8;
/** oref0 autosens_min and autosens_max, relative to the recorded profile. */
export const TUNE_MIN_RATIO = 0.7;
export const TUNE_MAX_RATIO = 1.2;
/** Each day moves a setting a fifth of the way to what that day implies. */
const DAILY_STEP = 0.2;
const MIN_DAY_COVERAGE = 0.7;
/** A meal period may start at a reading up to half an hour before its carbs. */
const MAX_ANCHOR_STEPS = 6;

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export const lookupSlot = (
  slots: readonly ScheduleSlot[],
  minuteOfDay: number,
): number => {
  let value = slots[0]?.value ?? NaN;
  for (const slot of slots) {
    if (slot.minutes <= minuteOfDay) {
      value = slot.value;
    }
  }
  return value;
};

const validSchedule = (slots: readonly ScheduleSlot[], allowZero: boolean) =>
  slots.length > 0 &&
  slots[0]!.minutes === 0 &&
  slots.every(
    (slot, index) =>
      Number.isFinite(slot.value) &&
      (allowZero ? slot.value >= 0 : slot.value > 0) &&
      slot.minutes >= 0 &&
      slot.minutes < 1440 &&
      (index === 0 || slot.minutes > slots[index - 1]!.minutes),
  );

/**
 * oref0 exponential insulin curve (lib/iob/calculate.js). Returns the activity
 * in units per minute and the insulin still on board for one unit.
 */
export function insulinCurve(minutesAgo: number, diaHours: number) {
  const end = diaHours * 60;
  if (minutesAgo < 0 || minutesAgo >= end) {
    return {activity: 0, iob: 0};
  }
  const tau = (PEAK_MIN * (1 - PEAK_MIN / end)) / (1 - (2 * PEAK_MIN) / end);
  const a = (2 * tau) / end;
  const s = 1 / (1 - a + (1 + a) * Math.exp(-end / tau));
  const t = minutesAgo;
  return {
    activity: (s / tau ** 2) * t * (1 - t / end) * Math.exp(-t / tau),
    iob:
      1 -
      s *
        (1 - a) *
        ((t ** 2 / (tau * end * (1 - a)) - t / tau - 1) * Math.exp(-t / tau) +
          1),
  };
}

function percentile(sorted: readonly number[], p: number) {
  if (!sorted.length) {
    return NaN;
  }
  const position = (sorted.length - 1) * p;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return (
    sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low)
  );
}

interface Datum {
  readonly timestampMs: number;
  readonly hour: number;
  readonly deviation: number;
  readonly bgi: number;
}

/** Null when the recorded profile cannot be tuned at all. */
export function tuneSettings(input: TuneInput): TuneResult | null {
  const {profile, minuteOfDay} = input;
  const days = input.days.filter(day => day.endMs > day.startMs);
  if (
    !days.length ||
    !validSchedule(profile.basal, true) ||
    !validSchedule(profile.isf, false) ||
    !validSchedule(profile.carbRatio, false) ||
    !profile.basal.some(slot => slot.value > 0)
  ) {
    return null;
  }
  // oref0 requires at least five hours for the exponential curve.
  const dia = clamp(profile.diaHours || 6, 5, 12);
  const kernelLength = Math.ceil((dia * 60) / STEP_MIN);
  // Basal kernel, sampled at the mean age of a five-minute delivery bin.
  const kernel = Array.from({length: kernelLength + 1}, (_, index) =>
    insulinCurve(index * STEP_MIN - STEP_MIN / 2, dia),
  );

  const gridStart = days[0]!.startMs - kernelLength * STEP_MS;
  const gridEnd = days[days.length - 1]!.endMs;
  const size = Math.ceil((gridEnd - gridStart) / STEP_MS) + 1;
  const indexOf = (timestampMs: number) =>
    Math.floor((timestampMs - gridStart) / STEP_MS);

  const activity = new Float64Array(size);
  const iob = new Float64Array(size);
  // A bolus acts from its own minute and is never on board before it is
  // given. bolusPulse[i] holds the boluses in (grid i-1, grid i], which is
  // the oref0 window for the insulin of a meal period.
  const bolusPulse = new Float64Array(size);
  // basalPulse[i] is basal above or below schedule in [grid i, grid i+1).
  const basalPulse = new Float64Array(size);
  for (const bolus of input.boluses) {
    if (!(bolus.units > 0) || !Number.isFinite(bolus.timestampMs)) {
      continue;
    }
    const first = Math.ceil((bolus.timestampMs - gridStart) / STEP_MS);
    if (first >= 0 && first < size) {
      bolusPulse[first]! += bolus.units;
    }
    const until = Math.min(size - 1, first + kernelLength);
    for (let index = Math.max(0, first); index <= until; index++) {
      const curve = insulinCurve(
        (gridStart + index * STEP_MS - bolus.timestampMs) / 60_000,
        dia,
      );
      activity[index]! += bolus.units * curve.activity;
      iob[index]! += bolus.units * curve.iob;
    }
  }
  for (const delivery of input.basalDeliveries) {
    const duration = delivery.endMs - delivery.startMs;
    if (!(duration > 0) || !(delivery.units >= 0)) {
      continue;
    }
    const first = Math.max(0, indexOf(delivery.startMs));
    const last = Math.min(size - 1, indexOf(delivery.endMs - 1));
    for (let index = first; index <= last; index++) {
      const from = gridStart + index * STEP_MS;
      const overlap =
        Math.min(delivery.endMs, from + STEP_MS) -
        Math.max(delivery.startMs, from);
      if (overlap <= 0) {
        continue;
      }
      const scheduled = lookupSlot(profile.basal, minuteOfDay(from));
      basalPulse[index]! +=
        (delivery.units * overlap) / duration -
        (scheduled * overlap) / 3_600_000;
    }
  }
  // A basal bin is delivered over the five minutes after its index, so at a
  // later reading its mean age is half a step less than the index distance.
  for (let index = 1; index < size; index++) {
    let act = 0;
    let onBoard = 0;
    for (let back = 1; back <= kernelLength && back <= index; back++) {
      const pulse = basalPulse[index - back]!;
      if (pulse !== 0) {
        act += pulse * kernel[back]!.activity;
        onBoard += pulse * kernel[back]!.iob;
      }
    }
    activity[index]! += act;
    iob[index]! += onBoard;
  }

  // Sensor glucose on the same grid. A gap is never bridged past 11 minutes.
  const readings = input.glucose
    .filter(
      reading =>
        Number.isFinite(reading.timestampMs) &&
        reading.mgdl >= 40 &&
        reading.mgdl <= 500,
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);
  const glucose = new Float64Array(size).fill(NaN);
  let cursor = 0;
  for (let index = 0; index < size; index++) {
    const at = gridStart + index * STEP_MS;
    while (
      cursor + 1 < readings.length &&
      readings[cursor + 1]!.timestampMs <= at
    ) {
      cursor++;
    }
    const before = readings[cursor];
    const after = readings[cursor + 1];
    if (!before || before.timestampMs > at) {
      continue;
    }
    if (before.timestampMs === at) {
      glucose[index] = before.mgdl;
    } else if (after && after.timestampMs - before.timestampMs <= 660_000) {
      const share =
        (at - before.timestampMs) / (after.timestampMs - before.timestampMs);
      glucose[index] = before.mgdl + (after.mgdl - before.mgdl) * share;
    }
  }

  const carbs = input.carbs
    .filter(entry => entry.grams >= 1 && Number.isFinite(entry.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const pumpHourly = Array.from({length: 24}, (_, hour) =>
    lookupSlot(profile.basal, hour * 60),
  );
  let hourly = [...pumpHourly];
  let isfMultiplier = 1;
  let crMultiplier = 1;
  const basalSamples = new Array<number>(24).fill(0);
  const counts = {basal: 0, isf: 0, meal: 0, unannounced: 0};
  let meals = 0;
  let daysUsed = 0;
  let carbEntries = 0;

  for (const day of days) {
    const first = Math.max(4, indexOf(day.startMs));
    const last = Math.min(size - 1, indexOf(day.endMs - 1));
    // Insulin on board is counted against the basal tuned so far, as in
    // oref0. Otherwise every day reports the same full shortfall again and a
    // small basal error runs to the limit instead of settling.
    const shiftPulseAt = (index: number) => {
      const hour =
        Math.floor(minuteOfDay(gridStart + index * STEP_MS) / 60) % 24;
      return ((pumpHourly[hour]! - hourly[hour]!) * STEP_MIN) / 60;
    };
    const shifted = hourly.some((rate, hour) => rate !== pumpHourly[hour]);
    const offset = first - 4;
    const shiftActivity = new Float64Array(last - offset + 1);
    const shiftIob = new Float64Array(last - offset + 1);
    if (shifted) {
      for (let index = offset; index <= last; index++) {
        let act = 0;
        let onBoard = 0;
        for (let back = 1; back <= kernelLength && back <= index; back++) {
          const pulse = shiftPulseAt(index - back);
          act += pulse * kernel[back]!.activity;
          onBoard += pulse * kernel[back]!.iob;
        }
        shiftActivity[index - offset] = act;
        shiftIob[index - offset] = onBoard;
      }
    }
    const activityAt = (index: number) =>
      activity[index]! + (shiftActivity[index - offset] ?? 0);
    const iobAt = (index: number) => iob[index]! + (shiftIob[index - offset] ?? 0);
    let covered = 0;
    for (let index = first; index <= last; index++) {
      if (!Number.isNaN(glucose[index]!)) {
        covered++;
      }
    }
    if (covered < (last - first + 1) * MIN_DAY_COVERAGE) {
      continue;
    }
    daysUsed++;

    const sensAt = (at: number) =>
      lookupSlot(profile.isf, minuteOfDay(at)) * isfMultiplier;
    const ratioAt = (at: number) =>
      lookupSlot(profile.carbRatio, minuteOfDay(at)) * crMultiplier;

    const basalData: Datum[] = [];
    let isfData: Datum[] = [];
    const uamData: Datum[] = [];
    let mealLength = 0;
    const crData: {
      initialIob: number;
      endIob: number;
      initialBg: number;
      endBg: number;
      endAt: number;
      carbs: number;
      insulin: number;
      expected: number;
    }[] = [];

    let calculatingCr = false;
    let absorbing = false;
    let uam = false;
    let mealCob = 0;
    let mealCarbs = 0;
    let crCarbs = 0;
    let crExpected = 0;
    let crInitialIob = 0;
    let crInitialBg = 0;
    let crStartIndex = 0;
    let type = '';
    // Carbs seen while glucose was missing wait for the next usable reading.
    let pendingCarbs = 0;
    let pendingExpected = 0;
    // Last reading at or before the waiting carbs, where their period starts.
    let pendingAnchor = -1;
    let lastReading = -1;
    let carbCursor = 0;
    while (
      carbCursor < carbs.length &&
      carbs[carbCursor]!.timestampMs < day.startMs
    ) {
      carbCursor++;
    }

    for (let index = first; index <= last; index++) {
      const at = gridStart + index * STEP_MS;
      const isLast = index === last;
      while (
        carbCursor < carbs.length &&
        carbs[carbCursor]!.timestampMs < at
      ) {
        const entry = carbs[carbCursor++]!;
        if (pendingCarbs === 0) {
          pendingAnchor =
            lastReading >= 0 && index - lastReading <= MAX_ANCHOR_STEPS
              ? lastReading
              : -1;
        }
        pendingCarbs += entry.grams;
        pendingExpected +=
          entry.grams /
          lookupSlot(profile.carbRatio, minuteOfDay(entry.timestampMs));
        mealCob += entry.grams;
        mealCarbs += entry.grams;
        carbEntries++;
      }

      const bg = glucose[index]!;
      const earlier = glucose[index - 4]!;
      if (!Number.isNaN(bg)) {
        lastReading = index;
      }
      if (Number.isNaN(bg) || Number.isNaN(earlier)) {
        if (mealCob > 0) {
          mealCob = Math.max(
            0,
            mealCob - (MIN_5M_CARB_IMPACT * ratioAt(at)) / sensAt(at),
          );
        }
        continue;
      }
      const myCarbs = pendingCarbs;
      const myExpected = pendingExpected;
      const anchor = pendingAnchor;
      pendingCarbs = 0;
      pendingExpected = 0;
      pendingAnchor = -1;
      const avgDelta = round((bg - earlier) / 4, 2);
      const sens = sensAt(at);
      const currentBasal = hourly[Math.floor(minuteOfDay(at) / 60) % 24]!;
      const basalBgi = round(((currentBasal * sens) / 60) * 5, 2);
      // Expected change over the same 20 minutes the observed change covers.
      const meanActivity =
        (activityAt(index - 4) / 2 +
          activityAt(index - 3) +
          activityAt(index - 2) +
          activityAt(index - 1) +
          activityAt(index) / 2) /
        4;
      const bgi = round(-meanActivity * sens * 5, 2);
      const onBoard = iobAt(index);
      let deviation = avgDelta - bgi;
      // A rise while low is recovery from the low, not a settings signal.
      if (bg < 80 && deviation > 0) {
        deviation = 0;
      }
      deviation = round(deviation, 2);
      const datum: Datum = {
        timestampMs: at,
        hour: Math.floor(minuteOfDay(at) / 60) % 24,
        deviation,
        bgi,
      };

      if (mealCob > 0) {
        const impact = Math.max(deviation, MIN_5M_CARB_IMPACT);
        mealCob = Math.max(0, mealCob - (impact * ratioAt(at)) / sens);
      }

      if (mealCob > 0 || calculatingCr) {
        crCarbs += myCarbs;
        crExpected += myExpected;
        if (!calculatingCr) {
          crStartIndex = anchor >= 0 ? anchor : index;
          crInitialIob = iobAt(crStartIndex);
          crInitialBg = glucose[crStartIndex]!;
        }
        if ((mealCob > 0 || onBoard > currentBasal / 2) && !isLast) {
          calculatingCr = true;
        } else {
          const minutes = (index - crStartIndex) * STEP_MIN;
          if (minutes >= 60 && !(isLast && mealCob > 0)) {
            let insulin = 0;
            for (let step = crStartIndex + 1; step <= index; step++) {
              insulin +=
                bolusPulse[step]! +
                basalPulse[step - 1]! +
                (shifted ? shiftPulseAt(step - 1) : 0);
            }
            crData.push({
              initialIob: crInitialIob,
              initialBg: crInitialBg,
              endIob: onBoard,
              endBg: bg,
              endAt: at,
              carbs: crCarbs,
              insulin,
              expected: crExpected,
            });
          }
          crCarbs = 0;
          crExpected = 0;
          calculatingCr = false;
        }
      }

      if (mealCob > 0 || absorbing || mealCarbs > 0) {
        absorbing = onBoard >= currentBasal / 2 && deviation > 0;
        if (!absorbing && !(mealCob > 0)) {
          mealCarbs = 0;
        }
        type = 'csf';
        mealLength++;
      } else if (onBoard > 2 * currentBasal || deviation > 6 || uam) {
        uam = deviation > 0;
        type = 'uam';
        uamData.push(datum);
      } else if (
        basalBgi > -4 * bgi ||
        (avgDelta > 0 && avgDelta > -2 * bgi)
      ) {
        type = 'basal';
        basalData.push(datum);
      } else {
        type = 'isf';
        isfData.push(datum);
      }
    }
    void type;

    // Unannounced rises: oref0 treats them as basal once meals are logged.
    let basalSet = basalData;
    if (mealLength > 12) {
      basalSet = basalData.concat(uamData);
    } else {
      if (2 * basalData.length < uamData.length) {
        const merged = basalData
          .concat(uamData)
          .sort((a, b) => a.deviation - b.deviation);
        basalSet = merged.slice(0, Math.floor(merged.length / 2));
      }
      if (2 * isfData.length < uamData.length && isfData.length < 10) {
        const merged = isfData
          .concat(uamData)
          .sort((a, b) => a.deviation - b.deviation);
        isfData = merged.slice(0, Math.floor(merged.length / 2));
      }
    }
    counts.basal += basalSet.length;
    counts.isf += isfData.length;
    counts.meal += mealLength;
    counts.unannounced += uamData.length;

    // Carb ratio from whole meal periods.
    let totalExpected = 0;
    let totalInsulin = 0;
    for (const meal of crData) {
      const required = (meal.endBg - meal.initialBg) / sensAt(meal.endAt);
      // Insulin still on board at the end has not acted on glucose yet.
      const insulin =
        meal.initialIob + meal.insulin - meal.endIob + required;
      if (insulin > 0 && meal.carbs > 0) {
        totalExpected += meal.expected;
        totalInsulin += insulin;
        meals++;
      }
    }
    if (totalInsulin > 0 && totalExpected > 0) {
      const implied = clamp(
        totalExpected / totalInsulin,
        TUNE_MIN_RATIO,
        TUNE_MAX_RATIO,
      );
      crMultiplier = clamp(
        (1 - DAILY_STEP) * crMultiplier + DAILY_STEP * implied,
        TUNE_MIN_RATIO,
        TUNE_MAX_RATIO,
      );
    }

    // Basal per hour. A shortfall is spread over the three hours before it.
    const previous = [...hourly];
    const next = [...hourly];
    const measured = new Array<boolean>(24).fill(false);
    for (let hour = 0; hour < 24; hour++) {
      let deviations = 0;
      for (const datum of basalSet) {
        if (datum.hour === hour) {
          deviations += datum.deviation;
          basalSamples[hour]!++;
          measured[hour] = true;
        }
      }
      const sens = lookupSlot(profile.isf, hour * 60) * isfMultiplier;
      const needed = round((DAILY_STEP * round(deviations, 3)) / sens, 2);
      const hours = [1, 2, 3].map(offset => (hour - offset + 24) % 24);
      if (needed > 0) {
        for (const target of hours) {
          next[target] = round(next[target]! + needed / 3, 3);
        }
      } else if (needed < 0) {
        const threeHour = hours.reduce((sum, target) => sum + next[target]!, 0);
        if (threeHour > 0) {
          const ratio = 1 + needed / threeHour;
          for (const target of hours) {
            next[target] = round(next[target]! * ratio, 3);
          }
        }
      }
    }
    for (let hour = 0; hour < 24; hour++) {
      next[hour] = round(
        clamp(
          next[hour]!,
          pumpHourly[hour]! * TUNE_MIN_RATIO,
          pumpHourly[hour]! * TUNE_MAX_RATIO,
        ),
        3,
      );
    }
    // Hours without their own evidence lean slightly toward their neighbours.
    let lastAdjusted = 0;
    for (let hour = 0; hour < 24; hour++) {
      if (previous[hour] !== next[hour]) {
        lastAdjusted = hour;
      } else if (!measured[hour]) {
        let nextAdjusted = 23;
        for (let later = hour; later < 24; later++) {
          if (previous[later] !== next[later]) {
            nextAdjusted = later;
            break;
          }
        }
        // Lean in proportion to each hour's own rate, so a schedule with
        // different rates by time of day keeps its shape.
        const ratio = (target: number, rates: readonly number[]) =>
          pumpHourly[target]! > 0 ? rates[target]! / pumpHourly[target]! : 1;
        next[hour] = round(
          pumpHourly[hour]! *
            clamp(
              0.8 * ratio(hour, previous) +
                0.1 * ratio(lastAdjusted, next) +
                0.1 * ratio(nextAdjusted, next),
              TUNE_MIN_RATIO,
              TUNE_MAX_RATIO,
            ),
          3,
        );
      }
    }
    hourly = next;

    // Sensitivity from the median ratio of observed to expected fall.
    if (isfData.length >= 10) {
      const ratios = isfData
        .filter(datum => datum.bgi !== 0)
        .map(datum => 1 + datum.deviation / datum.bgi)
        .sort((a, b) => a - b);
      const median = round(percentile(ratios, 0.5), 3);
      if (Number.isFinite(median) && median > 0) {
        const low = 1 / TUNE_MAX_RATIO;
        const high = 1 / TUNE_MIN_RATIO;
        const implied = clamp(isfMultiplier * median, low, high);
        isfMultiplier = clamp(
          (1 - DAILY_STEP) * isfMultiplier + DAILY_STEP * implied,
          low,
          high,
        );
      }
    }
  }

  const slots = (
    schedule: readonly ScheduleSlot[],
    multiplier: number,
  ): SuggestedSlot[] =>
    schedule.map(slot => ({
      minutes: slot.minutes,
      current: slot.value,
      suggested: slot.value * multiplier,
    }));
  return {
    daysRequested: days.length,
    daysUsed,
    basal: hourly.map((suggested, hour) => ({
      hour,
      current: pumpHourly[hour]!,
      suggested,
      samples: basalSamples[hour]!,
    })),
    isf: {
      multiplier: round(isfMultiplier, 4),
      samples: counts.isf,
      slots: slots(profile.isf, isfMultiplier),
    },
    carbRatio: {
      multiplier: round(crMultiplier, 4),
      meals,
      slots: slots(profile.carbRatio, crMultiplier),
    },
    counts,
    carbEntries,
  };
}
