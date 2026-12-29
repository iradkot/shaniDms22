/**
 * Test-only virtual patient wearing a closed loop.
 *
 * The existing autotune tests simulate an open-loop patient: wrong settings
 * show up as glucose excursions. Under Loop most of that signal moves into the
 * insulin record (temporary basals, automatic boluses), so this helper closes
 * the loop with a small caricature of Loop's dosing and emits the `TuneInput`
 * the engine would get from Nightscout.
 *
 * Controller, after LoopDocs "Automated Adjustments"
 * (https://loopkit.github.io/loopdocs/operation/algorithm/auto-adjust):
 * - runs on every sensor reading, five minutes apart;
 * - predicts glucose over six hours from net insulin and logged carbs, using
 *   the PROFILE settings;
 * - any predicted value under the suspend threshold: zero temp basal;
 * - eventual glucose under the correction range: temp basal below schedule;
 * - eventual above the range and no prediction under it: the correction
 *   (eventual - target) / ISF is given over 30 minutes as a temp basal, so the
 *   rate is scheduled + 2 x dose, capped at the maximum basal rate; or, with
 *   the automatic-bolus strategy, 40% of the dose now and scheduled basal;
 * - no reading: scheduled basal (a Loop temp basal expires after 30 minutes).
 * Left out on purpose: glucose momentum, retrospective correction, dynamic
 * carb absorption, overrides, pump rounding of temp basal rates.
 *
 * Physiology: glucose is flat exactly when the delivered basal equals the true
 * need schedule. A unit lowers glucose by trueISF x the fall of the oref0
 * insulin-on-board curve over each five minutes (a bolus from its own minute,
 * a basal bin from its middle), and a meal raises glucose by
 * grams x trueISF / trueCarbRatio over three hours. So the only model error
 * the engine faces is the one each scenario injects.
 *
 * Jest's default testMatch treats every file under __tests__ as a suite and
 * the config cannot be changed from here, so the file carries its own sanity
 * tests at the bottom, registered only when it runs as a suite itself.
 */
import {
  insulinCurve,
  lookupSlot,
  type TuneInput,
  type TuneProfile,
} from '../../../src/modules/settingsSuggestions/domain/autotune';

export const STEP_MS = 300_000;
export const DAY_MS = 86_400_000;
/** A UTC midnight, so local days and UTC days coincide. */
export const START_MS = Date.UTC(2026, 0, 5);
export const minuteOfDay = (ms: number) =>
  ((Math.floor(ms / 60_000) % 1440) + 1440) % 1440;

export const SIMPLE_PROFILE: TuneProfile = {
  basal: [{minutes: 0, value: 1}],
  isf: [{minutes: 0, value: 50}],
  carbRatio: [{minutes: 0, value: 10}],
  diaHours: 6,
};

export interface Meal {
  /** Local hour, fractional. */
  readonly hour: number;
  readonly grams: number;
}

export interface PatientOptions {
  readonly days: number;
  readonly profile?: TuneProfile;
  /** True basal need as a multiple of the profile basal, by local hour. */
  readonly basalFactor?: (hour: number) => number;
  /** True sensitivity as a multiple of the profile ISF, by local hour. */
  readonly isfFactor?: (hour: number) => number;
  /** True carb ratio as a multiple of the profile carb ratio. */
  readonly carbRatioFactor?: number;
  /** Meals of a typical day. Pass [] for a fasting patient. */
  readonly meals?: readonly Meal[];
  /** Start time jitter in minutes and size jitter as a fraction. */
  readonly mealJitter?: {readonly minutes: number; readonly size: number};
  /** Share of meals eaten without a carb entry or a bolus. */
  readonly unloggedShare?: number;
  /** Uniform sensor noise, plus or minus this many mg/dL. */
  readonly noiseMgdl?: number;
  /** Share of sensor readings lost, in outages of 30 to 90 minutes. */
  readonly gapShare?: number;
  readonly strategy?: 'tempBasal' | 'automaticBolus';
  /** Open loop: scheduled basal only, meal boluses still given. */
  readonly openLoop?: boolean;
  readonly maxBasalMultiple?: number;
  readonly suspendThreshold?: number;
  readonly correctionRange?: readonly [number, number];
  readonly seed?: number;
}

export interface PatientRun {
  readonly input: TuneInput;
  readonly stats: {
    readonly meanMgdl: number;
    readonly minMgdl: number;
    readonly maxMgdl: number;
    /** Share of true glucose between 70 and 180 mg/dL. */
    readonly inRange: number;
    /** Mean delivered basal as a multiple of scheduled, by local hour. */
    readonly deliveredByHour: readonly number[];
    readonly automaticBoluses: number;
    readonly mealsEaten: number;
    readonly mealsLogged: number;
  };
}

export const DEFAULT_MEALS: readonly Meal[] = [
  {hour: 8, grams: 40},
  {hour: 13, grams: 60},
  {hour: 19, grams: 70},
];

const HORIZON = 72;
const CARB_STEPS = 36;

/** Small seeded generator (Park-Miller), so every scenario is reproducible. */
export function seeded(seed: number) {
  let state = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return (state - 1) / 2147483646;
  };
  // The first values of nearby seeds are close together; skip them.
  for (let skip = 0; skip < 8; skip++) {
    next();
  }
  return next;
}

/** Share of a meal absorbed in each five minutes: up for 45, down to 3 h. */
const CARB_SHAPE = (() => {
  const raw = Array.from({length: CARB_STEPS}, (_, step) => {
    const mid = step + 0.5;
    return mid <= 9 ? mid / 9 : (CARB_STEPS - mid) / (CARB_STEPS - 9);
  });
  const total = raw.reduce((sum, value) => sum + value, 0);
  return raw.map(value => value / total);
})();
/** Share of a meal still to come after `step` five-minute steps. */
const CARB_LEFT = (() => {
  const left: number[] = [1];
  for (let step = 0; step < CARB_STEPS; step++) {
    left.push(Math.max(0, left[step]! - CARB_SHAPE[step]!));
  }
  return left;
})();

export function simulateClosedLoop(options: PatientOptions): PatientRun {
  const profile = options.profile ?? SIMPLE_PROFILE;
  const random = seeded(options.seed ?? 1);
  const basalFactor = options.basalFactor ?? (() => 1);
  const isfFactor = options.isfFactor ?? (() => 1);
  const carbRatioFactor = options.carbRatioFactor ?? 1;
  const [rangeLow, rangeHigh] = options.correctionRange ?? [100, 110];
  const target = (rangeLow + rangeHigh) / 2;
  const suspend = options.suspendThreshold ?? 75;
  const maxBasal =
    (options.maxBasalMultiple ?? 3) *
    Math.max(...profile.basal.map(slot => slot.value));
  const strategy = options.strategy ?? 'tempBasal';

  const dia = profile.diaHours;
  const kernelLength = Math.ceil((dia * 60) / 5);
  const onBoard = (minutes: number) =>
    minutes <= 0 ? 1 : insulinCurve(minutes, dia).iob;
  // Share of one unit acting in each five minutes after delivery: the fall of
  // insulin on board, so every unit is spent exactly once.
  const bolusKernel = Array.from(
    {length: kernelLength + 1},
    (_, step) => onBoard(step * 5) - onBoard(step * 5 + 5),
  );
  const basalKernel = Array.from(
    {length: kernelLength + 1},
    (_, step) => onBoard(step * 5 - 2.5) - onBoard(step * 5 + 2.5),
  );

  const warmup = 144;
  const steps = warmup + options.days * 288;
  const startMs = START_MS - warmup * STEP_MS;
  const timeOf = (index: number) => startMs + index * STEP_MS;
  const scheduledAt = (index: number) =>
    lookupSlot(profile.basal, minuteOfDay(timeOf(index)));
  const hourAt = (index: number) =>
    Math.floor(minuteOfDay(timeOf(index)) / 60);

  // Glucose drift from the gap between basal need and schedule, with the
  // insulin curve applied, in units of insulin effect per five minutes.
  const basalGap = new Float64Array(steps + HORIZON + kernelLength + 2);
  for (let index = -kernelLength; index < steps; index++) {
    const pulse =
      (scheduledAt(index) * (basalFactor(hourAt(index)) - 1)) / 12;
    if (pulse === 0) {
      continue;
    }
    for (let back = 0; back <= kernelLength; back++) {
      const at = index + back;
      if (at >= 0 && at < steps) {
        basalGap[at]! += pulse * basalKernel[back]!;
      }
    }
  }

  // Meals: what is eaten, and what is told to the loop.
  const eatenAt = new Map<number, number>();
  const loggedAt = new Map<number, number>();
  const jitter = options.mealJitter ?? {minutes: 30, size: 0.2};
  let mealsEaten = 0;
  let mealsLogged = 0;
  for (let day = 0; day < options.days; day++) {
    for (const meal of options.meals ?? DEFAULT_MEALS) {
      const minutes =
        meal.hour * 60 + (random() * 2 - 1) * jitter.minutes;
      const grams = Math.round(
        meal.grams * (1 + (random() * 2 - 1) * jitter.size),
      );
      const logged = random() >= (options.unloggedShare ?? 0);
      const index = warmup + day * 288 + Math.round(minutes / 5);
      if (index < warmup || index >= steps || grams < 1) {
        continue;
      }
      eatenAt.set(index, (eatenAt.get(index) ?? 0) + grams);
      mealsEaten++;
      if (logged) {
        loggedAt.set(index, (loggedAt.get(index) ?? 0) + grams);
        mealsLogged++;
      }
    }
  }

  // Sensor outages.
  const lost = new Uint8Array(steps);
  if (options.gapShare) {
    const wanted = Math.round(steps * options.gapShare);
    let count = 0;
    let guard = 0;
    while (count < wanted && guard++ < 10_000) {
      const length = 6 + Math.floor(random() * 13);
      const from = warmup + Math.floor(random() * (steps - warmup - length));
      for (let index = from; index < from + length && count < wanted; index++) {
        if (!lost[index]) {
          lost[index] = 1;
          count++;
        }
      }
    }
  }

  /** Insulin beyond schedule, already delivered, acting during each step. */
  const netEffect = new Float64Array(steps + HORIZON + kernelLength + 2);
  /** True rise from eaten carbs at each step, mg/dL. */
  const carbRise = new Float64Array(steps + CARB_STEPS + 1);
  const activeLogged: {index: number; rise: number}[] = [];
  const deliver = (
    index: number,
    units: number,
    kernel: readonly number[],
  ) => {
    if (units === 0) {
      return;
    }
    for (let back = 0; back <= kernelLength; back++) {
      netEffect[index + back]! += units * kernel[back]!;
    }
  };

  const glucose: {timestampMs: number; mgdl: number}[] = [];
  const boluses: {timestampMs: number; units: number}[] = [];
  const carbs: {timestampMs: number; grams: number}[] = [];
  const basalDeliveries: {startMs: number; endMs: number; units: number}[] =
    [];
  let open: {startMs: number; endMs: number; rate: number} | null = null;
  const closeDelivery = () => {
    if (open) {
      basalDeliveries.push({
        startMs: open.startMs,
        endMs: open.endMs,
        units: (open.rate * (open.endMs - open.startMs)) / 3_600_000,
      });
      open = null;
    }
  };

  const deliveredSum = new Array<number>(24).fill(0);
  const scheduledSum = new Array<number>(24).fill(0);
  let automaticBoluses = 0;
  let bg = target;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let inRange = 0;
  let counted = 0;

  for (let index = 0; index < steps; index++) {
    const at = timeOf(index);
    const minute = minuteOfDay(at);
    const hour = Math.floor(minute / 60);
    const scheduled = scheduledAt(index);
    const profileIsf = lookupSlot(profile.isf, minute);
    const profileRatio = lookupSlot(profile.carbRatio, minute);
    const trueIsf = profileIsf * isfFactor(hour);

    const eaten = eatenAt.get(index);
    if (eaten) {
      const rise = (eaten * trueIsf) / (profileRatio * carbRatioFactor);
      for (let step = 0; step < CARB_STEPS; step++) {
        carbRise[index + step]! += rise * CARB_SHAPE[step]!;
      }
    }

    const visible = !lost[index];
    let sensor = bg;
    if (options.noiseMgdl) {
      sensor += (random() * 2 - 1) * options.noiseMgdl;
    }
    sensor = Math.round(Math.min(400, Math.max(40, sensor)));
    if (visible && index >= warmup - kernelLength - 12) {
      glucose.push({timestampMs: at, mgdl: sensor});
    }

    // The loop's forecast, from profile settings only.
    const logged = loggedAt.get(index);
    if (logged) {
      activeLogged.push({index, rise: (logged * profileIsf) / profileRatio});
      carbs.push({timestampMs: at, grams: logged});
    }
    while (activeLogged.length && index - activeLogged[0]!.index >= CARB_STEPS) {
      activeLogged.shift();
    }
    const forecast = () => {
      let insulin = 0;
      let lowest = sensor;
      let eventual = sensor;
      for (let ahead = 1; ahead <= HORIZON; ahead++) {
        insulin += netEffect[index + ahead - 1]!;
        let carbsIn = 0;
        for (const meal of activeLogged) {
          const since = index - meal.index;
          if (since < CARB_STEPS) {
            carbsIn +=
              meal.rise *
              (CARB_LEFT[since]! -
                CARB_LEFT[Math.min(CARB_STEPS, since + ahead)]!);
          }
        }
        eventual = sensor - insulin * profileIsf + carbsIn;
        lowest = Math.min(lowest, eventual);
      }
      return {eventual, lowest};
    };

    let rate = scheduled;
    let bolus = 0;
    if (logged) {
      // Loop's meal bolus recommendation: bring the forecast to target.
      // Without a reading the person boluses for the carbs alone.
      const units =
        Math.floor(
          Math.max(
            0,
            visible
              ? (forecast().eventual - target) / profileIsf
              : logged / profileRatio,
          ) * 20,
        ) / 20;
      if (units > 0) {
        bolus += units;
        deliver(index, units, bolusKernel);
      }
    }
    if (visible) {
      if (!options.openLoop) {
        const now = forecast();
        const dose = (now.eventual - target) / profileIsf;
        if (now.lowest < suspend) {
          rate = 0;
        } else if (now.eventual < rangeLow) {
          rate = Math.max(0, scheduled + 2 * dose);
        } else if (now.eventual > rangeHigh && now.lowest >= rangeLow) {
          if (strategy === 'automaticBolus') {
            const units = Math.floor(0.4 * dose * 20) / 20;
            if (units > 0) {
              bolus += units;
              deliver(index, units, bolusKernel);
              automaticBoluses++;
            }
          } else {
            rate = Math.min(maxBasal, scheduled + 2 * dose);
          }
        }
      }
    }
    if (bolus > 0) {
      boluses.push({timestampMs: at, units: bolus});
    }
    deliver(index, (rate - scheduled) / 12, basalKernel);
    // Nightscout holds temp basals only; scheduled time has no record.
    if (rate !== scheduled) {
      if (open && open.rate === rate && open.endMs === at) {
        open.endMs = at + STEP_MS;
      } else {
        closeDelivery();
        open = {startMs: at, endMs: at + STEP_MS, rate};
      }
    } else {
      closeDelivery();
    }

    if (index >= warmup) {
      deliveredSum[hour]! += rate;
      scheduledSum[hour]! += scheduled;
      sum += bg;
      min = Math.min(min, bg);
      max = Math.max(max, bg);
      inRange += bg >= 70 && bg <= 180 ? 1 : 0;
      counted++;
    }

    bg = Math.max(
      40,
      bg +
        trueIsf * (basalGap[index]! - netEffect[index]!) +
        carbRise[index]!,
    );
  }
  closeDelivery();

  return {
    input: {
      days: Array.from({length: options.days}, (_, day) => ({
        startMs: START_MS + day * DAY_MS,
        endMs: START_MS + (day + 1) * DAY_MS,
      })),
      glucose,
      boluses,
      carbs,
      basalDeliveries,
      profile,
      minuteOfDay,
    },
    stats: {
      meanMgdl: sum / counted,
      minMgdl: min,
      maxMgdl: max,
      inRange: inRange / counted,
      deliveredByHour: deliveredSum.map((value, hour) =>
        scheduledSum[hour]! > 0 ? value / scheduledSum[hour]! : 1,
      ),
      automaticBoluses,
      mealsEaten,
      mealsLogged,
    },
  };
}

// Sanity checks of the patient itself; skipped when imported by a suite.
if (
  typeof expect !== 'undefined' &&
  (expect.getState().testPath ?? '').endsWith('virtualPatient.ts')
) {
  describe('virtual closed-loop patient', () => {
    it('holds glucose at target when fasting with correct settings', () => {
      const {stats, input} = simulateClosedLoop({days: 3, meals: []});
      expect(stats.minMgdl).toBeGreaterThan(104);
      expect(stats.maxMgdl).toBeLessThan(106);
      expect(input.basalDeliveries).toHaveLength(0);
      expect(input.boluses).toHaveLength(0);
    });

    it('covers a higher basal need with temp basals, not with glucose', () => {
      const closed = simulateClosedLoop({
        days: 3,
        meals: [],
        basalFactor: () => 1.2,
      });
      const open = simulateClosedLoop({
        days: 3,
        meals: [],
        basalFactor: () => 1.2,
        openLoop: true,
      });
      expect(open.stats.meanMgdl).toBeGreaterThan(300);
      expect(closed.stats.maxMgdl).toBeLessThan(140);
      // Steady state: the loop ends up delivering the true need.
      expect(closed.stats.deliveredByHour[12]!).toBeGreaterThan(1.17);
      expect(closed.stats.deliveredByHour[12]!).toBeLessThan(1.23);
    });

    it('keeps meals in a plausible range with correct settings', () => {
      const {stats} = simulateClosedLoop({days: 7});
      expect(stats.minMgdl).toBeGreaterThan(70);
      expect(stats.maxMgdl).toBeLessThan(240);
      expect(stats.mealsLogged).toBe(stats.mealsEaten);
    });

    it('gives automatic boluses instead of high temp basals when asked', () => {
      const {stats, input} = simulateClosedLoop({
        days: 3,
        meals: [],
        basalFactor: () => 1.2,
        strategy: 'automaticBolus',
      });
      expect(stats.automaticBoluses).toBeGreaterThan(10);
      expect(stats.maxMgdl).toBeLessThan(150);
      const scheduledUnits = (ms: number) => ms / 3_600_000;
      for (const delivery of input.basalDeliveries) {
        expect(delivery.units).toBeLessThanOrEqual(
          scheduledUnits(delivery.endMs - delivery.startMs) + 1e-9,
        );
      }
    });

    it('is reproducible for a seed', () => {
      const a = simulateClosedLoop({days: 2, noiseMgdl: 5, seed: 7});
      const b = simulateClosedLoop({days: 2, noiseMgdl: 5, seed: 7});
      expect(a.input.glucose).toEqual(b.input.glucose);
    });
  });
}
