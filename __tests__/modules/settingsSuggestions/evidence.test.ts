import {
  insulinCurve,
  tuneSettings,
  type TuneInput,
  type TuneProfile,
  type TuneResult,
} from '../../../src/modules/settingsSuggestions/domain/autotune';
import {
  buildSettingsEvidence,
  describeEvidence,
} from '../../../src/modules/settingsSuggestions/domain/evidence';

const STEP = 300_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
// Days start at 04:00 on the local clock, so a window crosses a day boundary.
const START = Date.UTC(2026, 0, 5, 4);
const minuteOfDay = (ms: number) => Math.floor(ms / 60_000) % 1440;
const profile: TuneProfile = {
  basal: [{minutes: 0, value: 1}],
  isf: [{minutes: 0, value: 50}],
  carbRatio: [{minutes: 0, value: 10}],
  diaHours: 6,
};

interface Truth {
  basalNeed?: (hour: number, day: number) => number;
  isf?: number;
  carbRatio?: number;
  boluses?: (day: number) => {hour: number; units: number}[];
  meals?: (day: number) => {hour: number; grams: number}[];
  /** Unlogged glucose rise in mg/dL per five minutes. */
  drift?: (hour: number, minute: number) => number;
}

/** The same small physiological model the engine tests use. */
function simulate(days: number, truth: Truth): TuneInput {
  const isf = truth.isf ?? 50;
  const carbRatio = truth.carbRatio ?? 10;
  const boluses: {timestampMs: number; units: number}[] = [];
  const carbs: {timestampMs: number; grams: number}[] = [];
  const midnight = START - 4 * HOUR;
  for (let day = -1; day < days; day++) {
    for (const bolus of truth.boluses?.(day) ?? []) {
      boluses.push({
        timestampMs: midnight + day * DAY + bolus.hour * HOUR,
        units: bolus.units,
      });
    }
    for (const meal of truth.meals?.(day) ?? []) {
      carbs.push({
        timestampMs: midnight + day * DAY + meal.hour * HOUR,
        grams: meal.grams,
      });
    }
  }
  const glucose: {timestampMs: number; mgdl: number}[] = [];
  let bg = 110;
  for (let at = START - HOUR; at < START + days * DAY; at += STEP) {
    const minute = minuteOfDay(at);
    const hour = Math.floor(minute / 60);
    const day = Math.floor((at - midnight) / DAY);
    let activity = 0;
    for (const bolus of boluses) {
      activity +=
        bolus.units *
        insulinCurve((at - bolus.timestampMs) / 60_000, 6).activity;
    }
    let carbEffect = 0;
    for (const meal of carbs) {
      const since = at - meal.timestampMs;
      if (since >= 0 && since < 3 * HOUR) {
        carbEffect += (meal.grams * (isf / carbRatio)) / 36;
      }
    }
    const need = truth.basalNeed?.(hour, day) ?? 1;
    bg +=
      -activity * isf * 5 +
      carbEffect +
      ((need - 1) * isf) / 12 +
      (truth.drift?.(hour, minute % 60) ?? 0);
    glucose.push({timestampMs: at, mgdl: Math.max(40, bg)});
  }
  return {
    days: Array.from({length: days}, (_, index) => ({
      startMs: START + index * DAY,
      endMs: START + (index + 1) * DAY,
    })),
    glucose,
    boluses,
    carbs,
    basalDeliveries: [],
    profile,
    minuteOfDay,
  };
}

/** An engine result written by hand, to test one direction at a time. */
function handResult(change: {
  basal?: (hour: number) => number;
  isf?: number;
  carbRatio?: number;
}): TuneResult {
  return {
    daysRequested: 14,
    daysUsed: 14,
    basal: Array.from({length: 24}, (_, hour) => ({
      hour,
      current: 1,
      suggested: change.basal?.(hour) ?? 1,
      samples: 100,
    })),
    isf: {
      multiplier: change.isf ?? 1,
      samples: 100,
      slots: [{minutes: 0, current: 50, suggested: 50 * (change.isf ?? 1)}],
    },
    carbRatio: {
      multiplier: change.carbRatio ?? 1,
      meals: 14,
      slots: [
        {minutes: 0, current: 10, suggested: 10 * (change.carbRatio ?? 1)},
      ],
    },
    counts: {basal: 0, isf: 0, meal: 0, unannounced: 0},
    carbEntries: 0,
  };
}

const nightlyRise = () =>
  simulate(14, {
    basalNeed: hour => (hour < 6 ? 1.2 : 1),
    boluses: () => [{hour: 7, units: 1.2}],
  });
const nightlyFall = () =>
  simulate(14, {
    basalNeed: hour => (hour < 5 ? 0.8 : 1),
    drift: (hour, minute) => (hour === 8 && minute < 30 ? 50 / 6 : 0),
  });
const raiseNight = handResult({basal: hour => (hour < 3 ? 1.15 : 1)});
const lowerNight = handResult({basal: hour => (hour < 3 ? 0.85 : 1)});

describe('basal evidence', () => {
  it('counts the nights glucose rose while fasting', () => {
    const [window, ...rest] = buildSettingsEvidence(
      nightlyRise(),
      raiseNight,
    ).basal;
    expect(rest).toHaveLength(0);
    expect(window).toMatchObject({
      from: '00:00',
      until: '03:00',
      observedFrom: '02:00',
      observedUntil: '05:00',
      isNight: true,
      suggested: 'raise',
      observed: 'raise',
      agreement: 'agrees',
      confidence: 'consistent',
    });
    // 0.2 U/h short at 50 mg/dL per unit is 10 mg/dL an hour.
    expect(window!.medianChange).toBe(30);
    expect(window!.medianChangeAtSchedule).toBe(30);
    expect(window!.days).toBeGreaterThanOrEqual(13);
    expect(window!.rose).toBe(window!.days);
    expect(window!.agreeing).toBe(window!.days);
  });

  it('counts the nights glucose fell while fasting', () => {
    const [window] = buildSettingsEvidence(nightlyFall(), lowerNight).basal;
    expect(window).toMatchObject({
      suggested: 'lower',
      observed: 'lower',
      agreement: 'agrees',
      confidence: 'consistent',
    });
    expect(window!.medianChange!).toBeLessThanOrEqual(-28);
    expect(window!.fell).toBe(window!.days);
  });

  it('agrees with the real engine on a nightly rise', () => {
    const input = nightlyRise();
    const windows = buildSettingsEvidence(input, tuneSettings(input)!).basal;
    expect(windows.length).toBeGreaterThan(0);
    // Small opposite ripples next to the raised hours are expected and unclear.
    expect(windows[0]!.suggested).toBe('raise');
    expect(windows.some(window => window.agreement === 'agrees')).toBe(true);
    expect(windows.some(window => window.agreement === 'opposes')).toBe(false);
  });

  it('flags a suggestion that points against the fasting nights', () => {
    const evidence = buildSettingsEvidence(nightlyRise(), lowerNight);
    expect(evidence.basal[0]).toMatchObject({
      suggested: 'lower',
      observed: 'raise',
      agreement: 'opposes',
    });
    const text = describeEvidence(evidence, 'en')[0]!;
    expect(text.opposes).toBe(true);
    expect(text.sentences.join(' ')).toContain('opposite way');
  });

  it('sees through insulin Loop added while glucose stayed flat', () => {
    const input = simulate(14, {});
    const evidence = buildSettingsEvidence(
      {
        ...input,
        // 1.6 U/h instead of 1 U/h from midnight to 05:00, with no fall.
        basalDeliveries: input.days.map(day => ({
          startMs: day.startMs + 20 * HOUR,
          endMs: day.startMs + 25 * HOUR,
          units: 8,
        })),
      },
      raiseNight,
    );
    const window = evidence.basal[0]!;
    expect(window.steady).toBe(window.days);
    expect(window.medianChange).toBe(0);
    expect(window.medianNetInsulin).toBeGreaterThan(0.5);
    expect(window.medianChangeAtSchedule).toBeGreaterThan(25);
    expect(window.observed).toBe('raise');
    expect(window.agreement).toBe('agrees');
    expect(describeEvidence(evidence, 'en')[0]!.sentences[1]).toMatch(
      /^A median \d\.\d\d U more than scheduled basal acted there/,
    );
  });

  it('skips a night with carbs in the four hours before', () => {
    const input = nightlyRise();
    const clean = buildSettingsEvidence(input, raiseNight).basal[0]!;
    const withSnack = buildSettingsEvidence(
      {
        ...input,
        carbs: [{timestampMs: START + 3 * DAY + 19 * HOUR, grams: 20}],
      },
      raiseNight,
    ).basal[0]!;
    expect(withSnack.days).toBe(clean.days - 1);
  });

  it('calls two or three nights thin and takes no side', () => {
    const evidence = buildSettingsEvidence(
      simulate(4, {
        basalNeed: hour => (hour < 6 ? 1.2 : 1),
        boluses: () => [{hour: 7, units: 1.2}],
      }),
      lowerNight,
    );
    expect(evidence.basal[0]).toMatchObject({
      confidence: 'thin',
      agreement: 'unclear',
    });
    expect(describeEvidence(evidence, 'en')[0]!.sentences.slice(-1)[0]).toMatch(
      /^Thin: \d nights qualified; at least 5 are needed\.$/,
    );
  });

  it('calls nights that go both ways mixed', () => {
    const evidence = buildSettingsEvidence(
      simulate(14, {
        // Rises two nights in five, falls one in five, flat otherwise.
        basalNeed: (hour, day) =>
          hour >= 6 ? 1 : day % 5 < 2 ? 1.3 : day % 5 === 2 ? 0.8 : 1,
        boluses: day => (day % 5 < 2 ? [{hour: 7, units: 1.8}] : []),
        drift: (hour, minute) => (hour === 8 && minute < 30 ? 4 : 0),
      }),
      raiseNight,
    );
    const window = evidence.basal[0]!;
    expect(window.rose).toBeGreaterThan(0);
    expect(window.fell).toBeGreaterThan(0);
    expect(window.confidence).toBe('mixed');
  });

  it('splits a long run of changed hours into checks of four hours', () => {
    const windows = buildSettingsEvidence(
      simulate(3, {}),
      handResult({basal: hour => (hour < 8 ? 1.1 : hour >= 20 ? 0.9 : 1)}),
    ).basal;
    expect(windows.map(window => `${window.from}-${window.until}`)).toEqual([
      '00:00-04:00',
      '04:00-08:00',
      '20:00-24:00',
    ]);
    expect(windows[2]!.observedFrom).toBe('22:00');
    expect(windows[2]!.observedUntil).toBe('02:00');
  });
});

describe('sensitivity evidence', () => {
  const corrections = (isf: number) =>
    simulate(14, {
      isf,
      drift: (hour, minute) => (hour === 10 && minute < 30 ? 100 / 6 : 0),
      boluses: () => [{hour: 11, units: 100 / isf}],
    });

  it('reports corrections that fell further than predicted', () => {
    const input = corrections(65);
    const result = tuneSettings(input)!;
    const isf = buildSettingsEvidence(input, result).isf;
    expect(result.isf.multiplier).toBeGreaterThan(1.02);
    expect(isf.corrections).toBe(14);
    expect(isf.medianRatio).toBeCloseTo(1.3, 1);
    expect(isf.fellMore).toBe(14);
    expect(isf).toMatchObject({
      suggested: 'raise',
      observed: 'raise',
      agreement: 'agrees',
      confidence: 'consistent',
    });
  });

  it('reports corrections that fell less than predicted', () => {
    const isf = buildSettingsEvidence(
      corrections(38),
      handResult({isf: 0.85}),
    ).isf;
    expect(isf.medianRatio).toBeCloseTo(0.76, 1);
    expect(isf.fellLess).toBe(14);
    expect(isf).toMatchObject({observed: 'lower', agreement: 'agrees'});
    expect(isf.medianObservedFall!).toBeLessThan(isf.medianExpectedFall!);
  });

  it('flags a suggestion that points against the corrections', () => {
    const evidence = buildSettingsEvidence(
      corrections(65),
      handResult({isf: 0.85}),
    );
    expect(evidence.isf.agreement).toBe('opposes');
    expect(describeEvidence(evidence, 'he')[0]!.opposes).toBe(true);
  });

  it('ignores a bolus taken with food or at an ordinary glucose', () => {
    const input = corrections(50);
    const withFood = buildSettingsEvidence(
      {
        ...input,
        carbs: input.days.map(day => ({
          timestampMs: day.startMs + 8 * HOUR,
          grams: 5,
        })),
      },
      handResult({}),
    ).isf;
    expect(withFood.corrections).toBe(0);
    expect(withFood.confidence).toBe('thin');
    const flat = buildSettingsEvidence(
      simulate(6, {boluses: () => [{hour: 11, units: 0.2}]}),
      handResult({}),
    ).isf;
    expect(flat.corrections).toBe(0);
  });
});

describe('carb ratio evidence', () => {
  const meals = (carbRatio: number) =>
    simulate(14, {
      carbRatio,
      meals: () => [{hour: 13, grams: 50}],
      boluses: () => [{hour: 13, units: 5}],
      // Whatever the ratio leaves over is undone in the evening.
      drift: (hour, minute) =>
        hour === 22 && minute < 30 ? (250 - 2500 / carbRatio) / 6 : 0,
    });

  it('reports meals that ended higher', () => {
    const input = meals(8);
    const result = tuneSettings(input)!;
    const evidence = buildSettingsEvidence(input, result).carbRatio;
    expect(result.carbRatio.multiplier).toBeLessThan(0.98);
    expect(evidence.meals).toBe(14);
    expect(evidence.medianChange!).toBeGreaterThan(50);
    expect(evidence.endedHigher).toBe(14);
    expect(evidence).toMatchObject({
      suggested: 'lower',
      observed: 'lower',
      agreement: 'agrees',
      confidence: 'consistent',
    });
  });

  it('reports meals that ended lower', () => {
    const evidence = buildSettingsEvidence(
      meals(13),
      handResult({carbRatio: 1.15}),
    ).carbRatio;
    expect(evidence.medianChangeAtRatio!).toBeLessThan(-40);
    expect(evidence.endedLower).toBe(14);
    expect(evidence).toMatchObject({observed: 'raise', agreement: 'agrees'});
  });

  it('does not blame the ratio for insulin still active after four hours', () => {
    const evidence = buildSettingsEvidence(meals(10), handResult({}));
    const meal = evidence.carbRatio;
    // The sensor is still above the start; the rest of the bolus covers it.
    expect(meal.medianChange!).toBeGreaterThanOrEqual(8);
    expect(Math.abs(meal.medianChangeAtRatio!)).toBeLessThan(12);
    expect(meal.medianInsulinShare!).toBeLessThan(0.95);
    expect(meal).toMatchObject({
      observed: 'none',
      agreement: 'agrees',
      confidence: 'consistent',
    });
  });

  it('flags a suggestion that points against the meals', () => {
    const evidence = buildSettingsEvidence(
      meals(8),
      handResult({carbRatio: 1.15}),
    );
    expect(evidence.carbRatio.agreement).toBe('opposes');
    expect(describeEvidence(evidence, 'en')[1]!.opposes).toBe(true);
  });

  it('leaves out a meal followed by more carbs two hours later', () => {
    const input = meals(8);
    const evidence = buildSettingsEvidence(
      {
        ...input,
        carbs: [
          ...input.carbs,
          {timestampMs: START + 2 * DAY + 11 * HOUR, grams: 10},
        ],
      },
      handResult({}),
    ).carbRatio;
    expect(evidence.meals).toBe(13);
  });
});

describe('describeEvidence', () => {
  const input = nightlyRise();
  const evidence = buildSettingsEvidence(input, raiseNight);

  it('states the basal fact the way a person would check it', () => {
    const [basal] = describeEvidence(evidence, 'en');
    expect(basal).toMatchObject({
      section: 'basal',
      window: {from: '00:00', until: '03:00'},
      confidence: 'consistent',
      confidenceLabel: 'Consistent',
      opposes: false,
    });
    const days = evidence.basal[0]!.days;
    expect(basal!.sentences).toEqual([
      `${days} of ${days} nights with no carbs and little active insulin: glucose rose 02:00–05:00, median change \u200e+30 mg/dL.`,
      `Consistent: ${days} of ${days} nights lean the same way.`,
    ]);
  });

  it('writes Hebrew and converts to mmol/L', () => {
    const texts = describeEvidence(evidence, 'he', 'mmol/L');
    expect(texts.map(text => text.section)).toEqual([
      'basal',
      'isf',
      'carbRatio',
    ]);
    expect(texts[0]!.confidenceLabel).toBe('עקבי');
    expect(texts[0]!.sentences[0]).toContain('הסוכר עלה בין 02:00 ל-05:00');
    expect(texts[0]!.sentences[0]).toContain('+1.7 mmol/L');
    expect(texts[1]!.sentences[0]).toContain('8.3 mmol/L');
  });

  it('keeps every sentence short and free of advice', () => {
    const sets = [
      evidence,
      buildSettingsEvidence(nightlyFall(), raiseNight),
      buildSettingsEvidence(
        simulate(14, {
          carbRatio: 8,
          isf: 65,
          meals: () => [{hour: 13, grams: 50}],
          boluses: () => [{hour: 13, units: 5}],
        }),
        handResult({isf: 0.8, carbRatio: 1.2}),
      ),
      buildSettingsEvidence(simulate(2, {}), handResult({})),
    ];
    for (const set of sets) {
      for (const locale of ['en', 'he'] as const) {
        for (const text of describeEvidence(set, locale)) {
          expect(text.sentences.length).toBeGreaterThan(0);
          for (const sentence of text.sentences) {
            expect(sentence.split(/\s+/).length).toBeLessThanOrEqual(22);
            expect(sentence).not.toMatch(
              /should|consider|recommend|try |increase|decrease|כדאי|מומלץ|צריך|להעלות|להוריד/i,
            );
          }
        }
      }
    }
  });
});
