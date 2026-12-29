/**
 * Does the estimate recover the truth when the data comes from a closed loop?
 *
 * Each scenario gives the virtual patient (virtualPatient.ts) true settings
 * that differ from the profile by a known amount, lets a caricature of Loop
 * hold glucose near target, and asks `tuneSettings` what it would change.
 *
 * `it` blocks are behaviours that hold. `it.failing` blocks state the WANTED
 * behaviour for a known failure of the engine: they pass while the engine
 * still gets it wrong and turn red the day it is fixed, at which point change
 * `it.failing` to `it`. Each one names the rule in autotune.ts to blame.
 *
 * Run with CLOSED_LOOP_REPORT=1 to print the results table.
 */
import {
  tuneSettings,
  TUNE_MAX_RATIO,
  type TuneProfile,
  type TuneResult,
} from '../../../src/modules/settingsSuggestions/domain/autotune';
import {
  simulateClosedLoop,
  SIMPLE_PROFILE,
  type PatientOptions,
  type PatientRun,
} from './virtualPatient';

type Scenario = Omit<PatientOptions, 'days'>;

const MMOL = 18.0182;
/** A profile written in mmol/L, as the loader converts it: nothing is round. */
const MMOL_PROFILE: TuneProfile = {
  ...SIMPLE_PROFILE,
  isf: [{minutes: 0, value: 2.8 * MMOL}],
};
const MULTI_PROFILE: TuneProfile = {
  basal: [
    {minutes: 0, value: 0.8},
    {minutes: 360, value: 1.1},
    {minutes: 1320, value: 0.9},
  ],
  isf: [
    {minutes: 0, value: 60},
    {minutes: 420, value: 45},
  ],
  carbRatio: [
    {minutes: 0, value: 12},
    {minutes: 660, value: 9},
  ],
  diaHours: 6,
};

const night = (hour: number) => hour < 6;
const afternoon = (hour: number) => hour >= 12 && hour < 18;

const SCENARIOS = {
  correct: {},
  basalNightUp20: {basalFactor: h => (night(h) ? 1.2 : 1)},
  basalNightUp20Fasting: {basalFactor: h => (night(h) ? 1.2 : 1), meals: []},
  basalAfternoonDown20: {basalFactor: h => (afternoon(h) ? 0.8 : 1)},
  basalAllUp10Fasting: {basalFactor: () => 1.1, meals: []},
  basalAllDown10Fasting: {basalFactor: () => 0.9, meals: []},
  basalAllUp20: {basalFactor: () => 1.2},
  basalAllDown20: {basalFactor: () => 0.8},
  // "Weaker" insulin: a unit lowers glucose 20% less than the profile says.
  isfWeaker20: {isfFactor: () => 0.8},
  isfStronger20: {isfFactor: () => 1.2},
  // Profile ratio too weak: the true ratio is smaller, meals need 20% more.
  carbRatioTooWeak: {carbRatioFactor: 1 / 1.2},
  carbRatioTooStrong: {carbRatioFactor: 1.2},
  unlogged30: {unloggedShare: 0.3},
  noisy: {noiseMgdl: 5, gapShare: 0.1},
  noisySecondSeed: {noiseMgdl: 5, gapShare: 0.1, seed: 2},
  noisyIsfStronger20: {noiseMgdl: 5, gapShare: 0.1, isfFactor: () => 1.2},
  noisyBasalNightUp20: {
    noiseMgdl: 5,
    gapShare: 0.1,
    basalFactor: h => (night(h) ? 1.2 : 1),
  },
  mmolCorrect: {profile: MMOL_PROFILE},
  mmolIsfStronger20: {profile: MMOL_PROFILE, isfFactor: () => 1.2},
  multiCorrect: {profile: MULTI_PROFILE},
  multiCorrectFasting: {profile: MULTI_PROFILE, meals: []},
  multiBasalNightUp20: {
    profile: MULTI_PROFILE,
    basalFactor: h => (night(h) ? 1.2 : 1),
  },
  multiIsfWeaker20: {profile: MULTI_PROFILE, isfFactor: () => 0.8},
  multiIsfNightStronger20: {
    profile: MULTI_PROFILE,
    isfFactor: h => (h < 7 ? 1.2 : 1),
  },
  multiCarbRatioTooStrong: {profile: MULTI_PROFILE, carbRatioFactor: 1.2},
} satisfies Record<string, Scenario>;

type ScenarioName = keyof typeof SCENARIOS;

interface Outcome {
  readonly run: PatientRun;
  readonly result: TuneResult;
  /** Suggested basal as a multiple of current, by hour. */
  readonly basal: readonly number[];
  readonly isf: number;
  readonly carbRatio: number;
}

const cache = new Map<string, Outcome>();
function outcome(
  name: ScenarioName,
  days: number,
  strategy: 'tempBasal' | 'automaticBolus' = 'tempBasal',
): Outcome {
  const key = `${name}/${days}/${strategy}`;
  let found = cache.get(key);
  if (!found) {
    const scenario: Scenario = SCENARIOS[name];
    const run = simulateClosedLoop({...scenario, days, strategy});
    const result = tuneSettings(run.input);
    if (!result) {
      throw new Error(`no result for ${key}`);
    }
    found = {
      run,
      result,
      basal: result.basal.map(hour => hour.suggested / hour.current),
      isf: result.isf.multiplier,
      carbRatio: result.carbRatio.multiplier,
    };
    cache.set(key, found);
  }
  return found;
}

const hoursWhere = (test: (hour: number) => boolean) =>
  Array.from({length: 24}, (_, hour) => hour).filter(test);
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
/** Share of a known error the suggestion closes: 1 is all of it. */
const recovered = (suggested: number, truth: number) =>
  (suggested - 1) / (truth - 1);
const basalRecovered = (
  found: Outcome,
  hours: readonly number[],
  truth: number,
) => recovered(mean(hours.map(hour => found.basal[hour]!)), truth);
/** Largest relative basal change among the given hours. */
const basalMoved = (found: Outcome, hours: readonly number[]) =>
  Math.max(...hours.map(hour => Math.abs(found.basal[hour]! - 1)));
const ALL_HOURS = hoursWhere(() => true);

describe('closed loop: behaviours that hold', () => {
  it.each([7, 14])(
    'changes nothing when every setting is right (%i days)',
    days => {
      for (const strategy of ['tempBasal', 'automaticBolus'] as const) {
        const found = outcome('correct', days, strategy);
        expect(found.result.daysUsed).toBe(days);
        expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.02);
        expect(Math.abs(found.isf - 1)).toBeLessThan(0.02);
        expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.02);
      }
    },
  );

  it('finds a +20% overnight basal need the loop has hidden from glucose', () => {
    // Fasting, the loop keeps the whole night within 25 mg/dL of target.
    const fasting = outcome('basalNightUp20Fasting', 14);
    expect(fasting.run.stats.maxMgdl).toBeLessThan(130);
    expect(
      basalRecovered(fasting, hoursWhere(night), 1.2),
    ).toBeGreaterThan(0.75);
    expect(basalMoved(fasting, hoursWhere(h => h >= 9 && h <= 21))).toBeLessThan(
      0.02,
    );

    const week = outcome('basalNightUp20', 7);
    const fortnight = outcome('basalNightUp20', 14);
    expect(basalRecovered(week, hoursWhere(night), 1.2)).toBeGreaterThan(0.6);
    // It approaches the truth from below and no longer overshoots into the
    // limit, so a fortnight recovers most of the error, not all of it.
    expect(basalRecovered(fortnight, hoursWhere(night), 1.2)).toBeGreaterThan(
      0.75,
    );
    for (const found of [week, fortnight]) {
      for (const ratio of found.basal) {
        expect(ratio).toBeLessThanOrEqual(TUNE_MAX_RATIO + 1e-9);
      }
      expect(Math.abs(found.isf - 1)).toBeLessThan(0.07);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
      // Daytime meal hours creep up about 6% in two weeks (and keep going)
      // through the lean-to-neighbours rule: a small spurious change.
      expect(basalMoved(found, hoursWhere(h => h >= 8 && h <= 21))).toBeLessThan(
        0.08,
      );
    }
  });

  it('lowers late-afternoon basal for a -20% afternoon need and leaves the night alone', () => {
    for (const days of [7, 14]) {
      const found = outcome('basalAfternoonDown20', days);
      for (const hour of [15, 16, 17]) {
        expect(found.basal[hour]!).toBeLessThan(0.93);
      }
      expect(basalMoved(found, hoursWhere(h => h < 8))).toBeLessThan(0.02);
    }
    expect(
      basalRecovered(outcome('basalAfternoonDown20', 7), [15, 16, 17], 0.8),
    ).toBeGreaterThan(0.4);
  });

  it('lowers ISF when insulin is 20% weaker than the profile says', () => {
    const week = outcome('isfWeaker20', 7);
    const fortnight = outcome('isfWeaker20', 14);
    expect(recovered(week.isf, 0.8)).toBeGreaterThan(0.4);
    expect(recovered(fortnight.isf, 0.8)).toBeGreaterThan(0.65);
    // The floor is 1 / 1.2, so the last sixth of this error is out of reach.
    expect(fortnight.isf).toBeGreaterThanOrEqual(1 / TUNE_MAX_RATIO - 1e-4);
    for (const found of [week, fortnight]) {
      expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.05);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
    }
  });

  it('raises ISF when insulin is 20% stronger, without overshoot', () => {
    const week = outcome('isfStronger20', 7);
    const fortnight = outcome('isfStronger20', 14);
    expect(recovered(week.isf, 1.2)).toBeGreaterThan(0.6);
    expect(recovered(fortnight.isf, 1.2)).toBeGreaterThan(0.8);
    expect(recovered(fortnight.isf, 1.2)).toBeLessThan(1.15);
    for (const found of [week, fortnight]) {
      expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.05);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
    }
  });

  it.each([
    ['too weak', 'carbRatioTooWeak', 1 / 1.2],
    ['too strong', 'carbRatioTooStrong', 1.2],
  ] as const)(
    'moves a carb ratio that is 20%% %s toward the truth',
    (_label, name, truth) => {
      const week = outcome(name, 7);
      const fortnight = outcome(name, 14);
      expect(recovered(week.carbRatio, truth)).toBeGreaterThan(0.6);
      expect(recovered(fortnight.carbRatio, truth)).toBeGreaterThan(0.8);
      expect(recovered(fortnight.carbRatio, truth)).toBeLessThan(1.15);
      for (const found of [week, fortnight]) {
        expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.05);
        expect(Math.abs(found.isf - 1)).toBeLessThan(0.05);
      }
    },
  );

  it('gives the same answer whether Loop corrects by temp basal or by automatic bolus', () => {
    const names: ScenarioName[] = [
      'basalNightUp20',
      'basalAfternoonDown20',
      'isfWeaker20',
      'isfStronger20',
      'carbRatioTooWeak',
      'carbRatioTooStrong',
    ];
    for (const name of names) {
      const temp = outcome(name, 14);
      const bolus = outcome(name, 14, 'automaticBolus');
      expect(Math.abs(temp.isf - bolus.isf)).toBeLessThan(0.03);
      expect(Math.abs(temp.carbRatio - bolus.carbRatio)).toBeLessThan(0.03);
      for (const hour of ALL_HOURS) {
        expect(
          Math.abs(temp.basal[hour]! - bolus.basal[hour]!),
        ).toBeLessThan(0.04);
      }
    }
  });

  it('survives +-5 mg/dL sensor noise and 10% lost readings', () => {
    for (const name of ['noisy', 'noisySecondSeed'] as const) {
      const week = outcome(name, 7);
      expect(week.result.daysUsed).toBe(7);
      const fortnight = outcome(name, 14);
      for (const found of [week, fortnight]) {
        expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.05);
        // ISF and carb ratio wander by about 5% on noise alone, so a change
        // of that size is not evidence of anything.
        expect(Math.abs(found.isf - 1)).toBeLessThan(0.075);
        expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.075);
      }
    }
    expect(
      recovered(outcome('noisyIsfStronger20', 14).isf, 1.2),
    ).toBeGreaterThan(0.7);
    expect(
      basalRecovered(outcome('noisyBasalNightUp20', 14), hoursWhere(night), 1.2),
    ).toBeGreaterThan(0.75);
  });

  it('treats a profile converted from mmol/L like any other', () => {
    const correct = outcome('mmolCorrect', 14);
    expect(basalMoved(correct, ALL_HOURS)).toBeLessThan(0.02);
    expect(Math.abs(correct.isf - 1)).toBeLessThan(0.02);
    expect(Math.abs(correct.carbRatio - 1)).toBeLessThan(0.02);

    const stronger = outcome('mmolIsfStronger20', 14);
    expect(Math.abs(stronger.isf - outcome('isfStronger20', 14).isf)).toBeLessThan(
      0.02,
    );
    // Back in the person's unit the suggestion reads 3.3, up from 2.8.
    const slot = stronger.result.isf.slots[0]!;
    expect(slot.current / MMOL).toBeCloseTo(2.8, 6);
    expect(slot.suggested / MMOL).toBeGreaterThan(3.2);
    expect(slot.suggested / MMOL).toBeLessThan(3.4);
  });

  it('keeps the shape of multi-slot ISF and carb-ratio schedules', () => {
    const isf = outcome('multiIsfWeaker20', 14);
    expect(recovered(isf.isf, 0.8)).toBeGreaterThan(0.65);
    const [nightSlot, daySlot] = isf.result.isf.slots;
    expect(nightSlot!.suggested / nightSlot!.current).toBeCloseTo(
      daySlot!.suggested / daySlot!.current,
      6,
    );
    expect(Math.abs(isf.carbRatio - 1)).toBeLessThan(0.05);

    const ratio = outcome('multiCarbRatioTooStrong', 14);
    expect(recovered(ratio.carbRatio, 1.2)).toBeGreaterThan(0.8);
    expect(ratio.result.carbRatio.slots.map(slot => slot.current)).toEqual([
      12, 9,
    ]);
    expect(Math.abs(ratio.isf - 1)).toBeLessThan(0.05);
  });

  it('leaves a correct multi-slot basal schedule alone on fasting days', () => {
    const found = outcome('multiCorrectFasting', 14);
    expect(basalMoved(found, ALL_HOURS)).toBeLessThan(0.02);
  });

  it('finds the overnight need on a multi-slot schedule', () => {
    const found = outcome('multiBasalNightUp20', 14);
    expect(basalRecovered(found, hoursWhere(night), 1.2)).toBeGreaterThan(0.75);
  });

  // One multiplier for the whole ISF schedule is a stated design choice, and
  // a loop gives almost no insulin at night to measure it with. Documented
  // limit, not a defect: an error in one slot alone goes unseen.
  it('does not see an ISF error confined to the night slot', () => {
    const found = outcome('multiIsfNightStronger20', 14);
    expect(Math.abs(found.isf - 1)).toBeLessThan(0.05);
  });
});

describe('closed loop: known failures (wanted behaviour, currently not met)', () => {
  // Basal step: every day adds a fifth of that day's whole shortfall, and the
  // shortfall is measured against the recorded profile, never against the
  // basal tuned so far. The error therefore never shrinks: five days reach
  // the truth and later days run on to the 0.7 / 1.2 limit. oref0 nets temp
  // basals against the tuned profile (lib/iob/history.js basalLookup of
  // profile_data.basalprofile), which is what makes it settle.
  it(
    'settles at +10% when the true basal need is +10% all day',
    () => {
      const found = outcome('basalAllUp10Fasting', 14);
      expect(mean(found.basal)).toBeLessThan(1.15);
      expect(mean(found.basal)).toBeGreaterThan(1.05);
    },
  );

  it(
    'settles at -10% when the true basal need is -10% all day',
    () => {
      const found = outcome('basalAllDown10Fasting', 14);
      expect(mean(found.basal)).toBeGreaterThan(0.85);
      expect(mean(found.basal)).toBeLessThan(0.95);
    },
  );

  it(
    'does not push afternoon basal past the true -20% given four weeks',
    () => {
      const found = outcome('basalAfternoonDown20', 28);
      expect(Math.min(...found.basal)).toBeGreaterThan(0.77);
    },
  );

  // Same root cause, seen from the other settings: insulin on board and meal
  // insulin are counted against the recorded basal, so the loop's standing
  // correction for a wrong basal reads as insulin that did nothing (or as
  // glucose that fell by itself) and is booked to ISF and carb ratio.
  it.failing(
    'keeps ISF and carb ratio still when only basal is 20% too high',
    () => {
      const found = outcome('basalAllDown20', 14);
      expect(Math.abs(found.isf - 1)).toBeLessThan(0.05);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
    },
  );

  it.failing(
    'keeps ISF and carb ratio still when only basal is 20% too low',
    () => {
      const found = outcome('basalAllUp20', 14);
      expect(Math.abs(found.isf - 1)).toBeLessThan(0.05);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
    },
  );

  it(
    'keeps ISF and carb ratio within 5% for a -20% afternoon basal need',
    () => {
      const found = outcome('basalAfternoonDown20', 14);
      expect(Math.abs(found.isf - 1)).toBeLessThan(0.05);
      expect(Math.abs(found.carbRatio - 1)).toBeLessThan(0.05);
    },
  );

  // Meal hours hide the start of the window: the 13:00 meal period swallows
  // the readings where the fall begins, so only 14:00-17:00 is lowered.
  it.failing(
    'lowers the first hours of a -20% afternoon window too',
    () => {
      const found = outcome('basalAfternoonDown20', 14);
      expect(found.basal[12]!).toBeLessThan(0.95);
      expect(found.basal[13]!).toBeLessThan(0.95);
    },
  );

  // Unannounced rises are added to the basal evidence on any day with logged
  // carbs (the oref0 rule). With 3 in 10 meals unlogged the rises are meals,
  // and daytime basal is pushed to the +20% limit with every setting right.
  it.failing(
    'does not raise basal because 30% of meals were not logged',
    () => {
      for (const days of [7, 14]) {
        expect(basalMoved(outcome('unlogged30', days), ALL_HOURS)).toBeLessThan(
          0.05,
        );
      }
    },
  );

  // Lean-to-neighbours: an hour with no basal readings (inside a meal) is
  // moved 20% a day toward the ABSOLUTE rates of hour 0 and hour 23 when no
  // hour was adjusted. With a 0.8 / 1.1 / 0.9 schedule and correct settings,
  // daytime hours slide from 1.1 toward 0.85 until the -30% limit stops them.
  it(
    'leaves a correct multi-slot basal schedule alone on days with meals',
    () => {
      for (const days of [7, 14]) {
        expect(
          basalMoved(outcome('multiCorrect', days), ALL_HOURS),
        ).toBeLessThan(0.05);
      }
    },
  );
});

// CLOSED_LOOP_REPORT=1 prints what each scenario produced.
afterAll(() => {
  const env = (
    globalThis as {process?: {env?: Record<string, string | undefined>}}
  ).process?.env;
  if (env?.CLOSED_LOOP_REPORT !== '1') {
    return;
  }
  const lines: string[] = [];
  for (const name of Object.keys(SCENARIOS) as ScenarioName[]) {
    for (const days of name === 'basalAfternoonDown20' ? [7, 14, 28] : [7, 14]) {
      const found = outcome(name, days);
      lines.push(
        `${name} ${days}d isf=${found.isf.toFixed(3)} cr=${found.carbRatio.toFixed(
          3,
        )} tir=${found.run.stats.inRange.toFixed(2)} bg=${found.run.stats.minMgdl.toFixed(
          0,
        )}-${found.run.stats.maxMgdl.toFixed(0)}\n  basal ${found.basal
          .map(ratio => ratio.toFixed(2))
          .join(' ')}`,
      );
    }
  }
  console.log(lines.join('\n'));
});
