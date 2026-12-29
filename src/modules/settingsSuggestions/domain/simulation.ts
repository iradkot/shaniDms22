/**
 * "What could have happened" under the suggested settings, on the median day.
 *
 * Method, in the spirit of published replay tools (Hughes et al. 2020,
 * ReplayBG): keep the recorded glucose as the baseline, change only the
 * insulin input, and add the modelled difference. Everything the model does
 * not explain (meals, exercise, sensor noise) stays in the baseline. Those
 * papers find a replay holds for basal changes of about 20 percent, which is
 * also the widest change the estimate may suggest.
 *
 * Why not a plain open-loop sum of insulin times sensitivity: Loop is a closed
 * loop. More scheduled basal makes glucose run lower, and Loop then delivers
 * less correction. An open-loop sum ignores that, overstates every effect, and
 * for a whole-day basal change never settles (glucose would fall for ever). So
 * the difference is run through a small model of Loop reacting to it:
 *
 * - Each five minutes Loop sees the difference in glucose, subtracts what its
 *   own extra or withheld insulin still has to do, and doses a fixed share of
 *   the rest (0.4, Loop's default automatic-bolus share).
 * - Loop can take away at most the scheduled basal. This is deliberately
 *   stricter than real life (it could also drop corrections it gave), so the
 *   model leans toward showing a low rather than hiding one.
 * - Glucose moves by insulin activity (oref0 exponential curve) times the
 *   suggested sensitivity, taken as the best estimate of the real one.
 *
 * Insulin that changes:
 * - Basal: the hourly difference, every day.
 * - Carb ratio: carbs/new minus carbs/old at each logged entry, averaged over
 *   the days. Assumes every logged entry was bolused by the ratio.
 * - Sensitivity: Loop corrects the distance from its target divided by ISF,
 *   so a new ISF changes each correction by distance * (1/new - 1/old). The
 *   distance is the recorded median minus the correction target, which makes
 *   this part only as good as the target the caller passes.
 *
 * Not modelled: Loop's forecast, momentum, suspend threshold, overrides,
 * delivery limits, day-to-day variation. The result describes an average day
 * and is never a forecast of a real one.
 *
 * Pure and deterministic: no clock, no time zone, no I/O.
 */
import {insulinCurve, type SuggestedSlot} from './autotune';
import type {
  SettingsSimulation,
  SettingsSimulationMarker,
  SettingsSimulationPoint,
} from './simulationTypes';

export interface SimulationInput {
  /** Local days of history the readings cover. */
  readonly days: number;
  readonly glucose: readonly {
    readonly timestampMs: number;
    readonly mgdl: number;
  }[];
  readonly carbs: readonly {
    readonly timestampMs: number;
    readonly grams: number;
  }[];
  /** U/h for each local hour, 24 values each. */
  readonly basal: {
    readonly current: readonly number[];
    readonly suggested: readonly number[];
  };
  /** mg/dL per U. The first slot starts at minute 0. */
  readonly isf: readonly SuggestedSlot[];
  /** g per U. May be empty when no ratio is known. */
  readonly carbRatio: readonly SuggestedSlot[];
  readonly diaHours: number;
  readonly minuteOfDay: (timestampMs: number) => number;
  /** Range shown on the chart and used for the summary, mg/dL. */
  readonly targetMin: number;
  readonly targetMax: number;
  /**
   * Middle of Loop's correction range, mg/dL. Only the sensitivity effect
   * uses it. Defaults to the middle of the target range.
   */
  readonly correctionTargetMgdl?: number;
}

export const SIMULATION_MIN_DAYS = 3;
export const SIMULATION_FLOOR_MGDL = 40;
export const SIMULATION_CEILING_MGDL = 400;
export const SIMULATION_LOW_MGDL = 70;
/** Share of the needed correction Loop doses each five minutes. */
export const LOOP_DOSE_SHARE = 0.4;

const STEP_MIN = 5;
const SLOTS = 288;
const SLOTS_PER_HOUR = 12;
/** A slot needs this share of the days, and never fewer than two readings. */
const MIN_SLOT_SHARE = 0.3;
const MIN_DAY_COVERAGE = 0.8;
/** Days replayed so the repeating day settles. The last one is reported. */
const SETTLE_DAYS = 5;

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

function percentile(sorted: readonly number[], p: number) {
  const position = (sorted.length - 1) * p;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low);
}

const validSlots = (slots: readonly SuggestedSlot[]) =>
  slots.every(
    (slot, index) =>
      slot.current > 0 &&
      slot.suggested > 0 &&
      Number.isFinite(slot.current) &&
      Number.isFinite(slot.suggested) &&
      slot.minutes >= 0 &&
      slot.minutes < 1440 &&
      (index === 0
        ? slot.minutes === 0
        : slot.minutes > slots[index - 1]!.minutes),
  );

const slotAt = (slots: readonly SuggestedSlot[], minute: number) => {
  let found = slots[0];
  for (const slot of slots) {
    if (slot.minutes <= minute) {
      found = slot;
    }
  }
  return found;
};

const percentChange = (current: number, suggested: number) =>
  current > 0 ? Math.round((suggested / current - 1) * 100) : 0;

interface MedianSlot {
  readonly actual: number;
  readonly low: number;
  readonly high: number;
}

function medianDay(input: SimulationInput): (MedianSlot | null)[] {
  const buckets: number[][] = Array.from({length: SLOTS}, () => []);
  for (const reading of input.glucose) {
    const minute = input.minuteOfDay(reading.timestampMs);
    const slot = Math.floor(minute / STEP_MIN);
    // Outside what a sensor can report means a broken record.
    if (reading.mgdl >= 20 && reading.mgdl <= 600) {
      buckets[slot]?.push(reading.mgdl);
    }
  }
  const needed = Math.max(2, Math.round(input.days * MIN_SLOT_SHARE));
  return buckets.map(values => {
    if (values.length < needed) {
      return null;
    }
    values.sort((a, b) => a - b);
    return {
      actual: round(percentile(values, 0.5), 1),
      low: round(percentile(values, 0.25), 1),
      high: round(percentile(values, 0.75), 1),
    };
  });
}

/**
 * Glucose difference (simulated minus recorded) for each slot of the settled
 * repeating day, mg/dL.
 */
function modelDelta(
  input: SimulationInput,
  day: readonly (MedianSlot | null)[],
): Float64Array {
  const dia = clamp(input.diaHours || 6, 5, 12);
  const kernelLength = Math.ceil((dia * 60) / STEP_MIN);
  const activity = new Float64Array(kernelLength + 1);
  const onBoard = new Float64Array(kernelLength + 1);
  for (let k = 1; k <= kernelLength; k++) {
    const curve = insulinCurve(k * STEP_MIN, dia);
    activity[k] = curve.activity * STEP_MIN;
    onBoard[k] = curve.iob;
  }

  const sensitivity = new Float64Array(SLOTS);
  const maxWithheld = new Float64Array(SLOTS);
  // Insulin the settings change by themselves, units per slot.
  const direct = new Float64Array(SLOTS);
  // Insulin Loop adds or withholds because the sensitivity setting changed.
  const correctionShift = new Float64Array(SLOTS);
  const correctionTarget =
    input.correctionTargetMgdl ?? (input.targetMin + input.targetMax) / 2;
  for (let slot = 0; slot < SLOTS; slot++) {
    const hour = Math.floor(slot / SLOTS_PER_HOUR);
    const isf = slotAt(input.isf, slot * STEP_MIN)!;
    sensitivity[slot] = isf.suggested;
    maxWithheld[slot] = input.basal.suggested[hour]! / SLOTS_PER_HOUR;
    direct[slot] =
      (input.basal.suggested[hour]! - input.basal.current[hour]!) /
      SLOTS_PER_HOUR;
    const recorded = day[slot];
    if (recorded && isf.suggested !== isf.current) {
      // Loop doses share * (distance / ISF - IOB) and the IOB term does not
      // depend on the setting, so only the distance over ISF changes.
      correctionShift[slot] =
        LOOP_DOSE_SHARE *
        (recorded.actual - correctionTarget) *
        (1 / isf.suggested - 1 / isf.current);
    }
  }
  if (input.carbRatio.length && input.days > 0) {
    for (const entry of input.carbs) {
      if (!(entry.grams > 0)) {
        continue;
      }
      const minute = input.minuteOfDay(entry.timestampMs);
      const slot = Math.floor(minute / STEP_MIN);
      const ratio = slotAt(input.carbRatio, minute)!;
      if (slot >= 0 && slot < SLOTS) {
        direct[slot]! +=
          (entry.grams / ratio.suggested - entry.grams / ratio.current) /
          input.days;
      }
    }
  }

  // The direct insulin repeats every day, so its activity wraps around.
  const directActivity = new Float64Array(SLOTS);
  for (let slot = 0; slot < SLOTS; slot++) {
    if (direct[slot] === 0) {
      continue;
    }
    for (let k = 1; k <= kernelLength; k++) {
      directActivity[(slot + k) % SLOTS]! += direct[slot]! * activity[k]!;
    }
  }

  const steps = SLOTS * SETTLE_DAYS;
  const loop = new Float64Array(steps);
  const delta = new Float64Array(steps + 1);
  for (let t = 0; t < steps; t++) {
    const slot = t % SLOTS;
    let loopActivity = 0;
    let loopOnBoard = 0;
    for (let k = 1; k <= kernelLength && k <= t; k++) {
      loopActivity += loop[t - k]! * activity[k]!;
      loopOnBoard += loop[t - k]! * onBoard[k]!;
    }
    const sens = sensitivity[slot]!;
    const eventual = delta[t]! - sens * loopOnBoard;
    loop[t] = Math.max(
      (LOOP_DOSE_SHARE * eventual) / sens + correctionShift[slot]!,
      -maxWithheld[slot]!,
    );
    delta[t + 1] = delta[t]! - sens * (directActivity[slot]! + loopActivity);
  }
  return delta.slice(steps - SLOTS, steps);
}

function settingMarkers(input: SimulationInput): SettingsSimulationMarker[] {
  const markers: SettingsSimulationMarker[] = [];
  // One marker for each run of hours that move the same way.
  let hour = 0;
  while (hour < 24) {
    const sign = Math.sign(
      input.basal.suggested[hour]! - input.basal.current[hour]!,
    );
    let end = hour;
    let current = 0;
    let suggested = 0;
    while (
      end < 24 &&
      Math.sign(input.basal.suggested[end]! - input.basal.current[end]!) ===
        sign
    ) {
      current += input.basal.current[end]!;
      suggested += input.basal.suggested[end]!;
      end++;
    }
    const percent = percentChange(current, suggested);
    if (sign !== 0 && percent !== 0) {
      markers.push({
        minute: hour * 60,
        kind: sign > 0 ? 'basalUp' : 'basalDown',
        value: percent,
      });
    }
    hour = end;
  }
  for (const [kind, slots] of [
    ['carbRatio', input.carbRatio],
    ['sensitivity', input.isf],
  ] as const) {
    for (const slot of slots) {
      const percent = percentChange(slot.current, slot.suggested);
      if (percent !== 0) {
        markers.push({minute: slot.minutes, kind, value: percent});
      }
    }
  }
  return markers;
}

/** Null when the history is too thin or the settings cannot be read. */
export function simulateSettings(
  input: SimulationInput,
): SettingsSimulation | null {
  const basalOk = (values: readonly number[]) =>
    values.length === 24 &&
    values.every(value => Number.isFinite(value) && value >= 0);
  if (
    !(input.days >= SIMULATION_MIN_DAYS) ||
    !basalOk(input.basal.current) ||
    !basalOk(input.basal.suggested) ||
    !input.isf.length ||
    !validSlots(input.isf) ||
    !validSlots(input.carbRatio) ||
    !(input.targetMin < input.targetMax)
  ) {
    return null;
  }
  const day = medianDay(input);
  const covered = day.filter(Boolean).length;
  if (covered < SLOTS * MIN_DAY_COVERAGE) {
    return null;
  }
  const delta = modelDelta(input, day);

  const points: SettingsSimulationPoint[] = [];
  const markers = settingMarkers(input);
  let biggest: {minute: number; value: number} | null = null;
  let biggestSize = 0;
  let lowRun: {minute: number; value: number} | null = null;
  const closeLowRun = () => {
    if (lowRun) {
      markers.push({...lowRun, kind: 'lowRisk'});
      lowRun = null;
    }
  };
  for (let slot = 0; slot < SLOTS; slot++) {
    const recorded = day[slot];
    if (!recorded) {
      closeLowRun();
      continue;
    }
    const minute = slot * STEP_MIN;
    const change = round(delta[slot]!, 1);
    // An unchanged slot keeps the recorded value even outside the clamp.
    const simulated =
      change === 0
        ? recorded.actual
        : clamp(
            round(recorded.actual + change, 1),
            SIMULATION_FLOOR_MGDL,
            SIMULATION_CEILING_MGDL,
          );
    points.push({minute, ...recorded, simulated});
    if (Math.abs(change) >= 1 && Math.abs(change) > biggestSize) {
      biggestSize = Math.abs(change);
      biggest = {minute, value: Math.round(change)};
    }
    // A low the settings did not make worse is not theirs to flag.
    const lowQuartile = Math.max(
      SIMULATION_FLOOR_MGDL,
      Math.round(recorded.low + change),
    );
    const risky =
      change <= -1 &&
      (simulated < SIMULATION_LOW_MGDL || lowQuartile < SIMULATION_LOW_MGDL);
    if (!risky) {
      closeLowRun();
    } else if (!lowRun || lowQuartile < lowRun.value) {
      // One marker for each stretch, at its lowest simulated lower quartile.
      lowRun = {minute, value: lowQuartile};
    }
  }
  closeLowRun();
  if (biggest) {
    markers.push({
      ...(biggest as {minute: number; value: number}),
      kind: 'biggestEffect',
    });
  }
  markers.sort((a, b) => a.minute - b.minute || a.kind.localeCompare(b.kind));

  const share = (test: (point: SettingsSimulationPoint) => boolean) =>
    round((points.filter(test).length / points.length) * 100, 1);
  const inRange = (value: number) =>
    value >= input.targetMin && value <= input.targetMax;
  return {
    days: input.days,
    targetMin: input.targetMin,
    targetMax: input.targetMax,
    points,
    markers,
    summary: {
      inRangeNow: share(point => inRange(point.actual)),
      inRangeSimulated: share(point => inRange(point.simulated)),
      below70Now: share(point => point.actual < SIMULATION_LOW_MGDL),
      below70Simulated: share(point => point.simulated < SIMULATION_LOW_MGDL),
    },
  };
}
