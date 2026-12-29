import {
  buildSettingsSuggestion,
  describeSettingsSuggestion,
  insulinCurve,
  sanitizeSettingsSuggestion,
  tuneSettings,
  TUNE_MAX_RATIO,
  TUNE_MIN_RATIO,
  type TuneInput,
  type TuneProfile,
} from '../../../src/modules/settingsSuggestions';

const STEP = 300_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 4);
const minuteOfDay = (ms: number) => Math.floor(ms / 60_000) % 1440;
const profile: TuneProfile = {
  basal: [{minutes: 0, value: 1}],
  isf: [{minutes: 0, value: 50}],
  carbRatio: [{minutes: 0, value: 10}],
  diaHours: 6,
};

interface Truth {
  /** Real basal need in U/h for a local hour. */
  basalNeed?: (hour: number) => number;
  isf?: number;
  carbRatio?: number;
  boluses?: (day: number) => {hour: number; units: number}[];
  meals?: (day: number) => {hour: number; grams: number}[];
  /** Unlogged glucose rise in mg/dL per five minutes. */
  drift?: (hour: number, minute: number) => number;
}

/** A small physiological model that the estimate is then asked to recover. */
function simulate(days: number, truth: Truth): TuneInput {
  const isf = truth.isf ?? 50;
  const carbRatio = truth.carbRatio ?? 10;
  const boluses: {timestampMs: number; units: number}[] = [];
  const carbs: {timestampMs: number; grams: number}[] = [];
  for (let day = -1; day < days; day++) {
    for (const bolus of truth.boluses?.(day) ?? []) {
      boluses.push({
        timestampMs: START - 4 * 3_600_000 + day * DAY + bolus.hour * 3_600_000,
        units: bolus.units,
      });
    }
    for (const meal of truth.meals?.(day) ?? []) {
      carbs.push({
        timestampMs: START - 4 * 3_600_000 + day * DAY + meal.hour * 3_600_000,
        grams: meal.grams,
      });
    }
  }
  const glucose: {timestampMs: number; mgdl: number}[] = [];
  let bg = 110;
  for (let at = START - 3_600_000; at < START + days * DAY; at += STEP) {
    const minute = minuteOfDay(at);
    const hour = Math.floor(minute / 60);
    let activity = 0;
    for (const bolus of boluses) {
      activity +=
        bolus.units *
        insulinCurve((at - bolus.timestampMs) / 60_000, 6).activity;
    }
    let carbEffect = 0;
    for (const meal of carbs) {
      const since = at - meal.timestampMs;
      if (since >= 0 && since < 3 * 3_600_000) {
        carbEffect += (meal.grams * (isf / carbRatio)) / 36;
      }
    }
    const need = truth.basalNeed?.(hour) ?? 1;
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

describe('insulinCurve', () => {
  it('delivers the whole unit over the duration and ends at zero', () => {
    let total = 0;
    for (let minute = 0; minute < 360; minute++) {
      total += insulinCurve(minute, 6).activity;
    }
    expect(total).toBeCloseTo(1, 2);
    expect(insulinCurve(0, 6).iob).toBeCloseTo(1, 5);
    expect(insulinCurve(359, 6).iob).toBeLessThan(0.001);
    expect(insulinCurve(360, 6)).toEqual({activity: 0, iob: 0});
  });
});

describe('tuneSettings', () => {
  it('leaves settings alone when glucose is flat', () => {
    const result = tuneSettings(simulate(10, {}))!;
    expect(result.daysUsed).toBe(10);
    for (const hour of result.basal) {
      expect(hour.suggested).toBeCloseTo(1, 2);
    }
    expect(result.isf.multiplier).toBe(1);
    expect(result.carbRatio.multiplier).toBe(1);
  });

  it('raises basal ahead of a nightly rise and not in the afternoon', () => {
    const result = tuneSettings(
      simulate(14, {
        basalNeed: hour => (hour < 6 ? 1.2 : 1),
        // The rise is corrected every morning with the profile sensitivity.
        boluses: () => [{hour: 7, units: 1.2}],
      }),
    )!;
    const at = (hour: number) => result.basal[hour]!.suggested;
    expect(at(1)).toBeGreaterThan(1.1);
    expect(at(3)).toBeGreaterThan(1.1);
    expect(at(22)).toBeGreaterThan(1.05);
    expect(at(15)).toBeLessThan(1.05);
    expect(at(15)).toBeGreaterThan(0.95);
    for (const hour of result.basal) {
      expect(hour.suggested).toBeLessThanOrEqual(TUNE_MAX_RATIO + 1e-9);
      expect(hour.suggested).toBeGreaterThanOrEqual(TUNE_MIN_RATIO - 1e-9);
    }
  });

  it('lowers basal for a nightly fall', () => {
    const result = tuneSettings(
      simulate(14, {
        basalNeed: hour => (hour < 5 ? 0.8 : 1),
        drift: (hour, minute) => (hour === 8 && minute < 30 ? 50 / 6 : 0),
      }),
    )!;
    expect(result.basal[1]!.suggested).toBeLessThan(0.92);
    expect(result.basal[2]!.suggested).toBeLessThan(0.92);
  });

  it('raises sensitivity when corrections fall further than expected', () => {
    const result = tuneSettings(
      simulate(14, {
        isf: 60,
        drift: (hour, minute) => (hour === 10 && minute < 30 ? 100 / 6 : 0),
        boluses: () => [{hour: 11, units: 100 / 60}],
      }),
    )!;
    expect(result.isf.samples).toBeGreaterThan(50);
    expect(result.isf.multiplier).toBeGreaterThan(1.1);
    expect(result.isf.multiplier).toBeLessThanOrEqual(1 / TUNE_MIN_RATIO);
    expect(result.isf.slots[0]!.suggested).toBeGreaterThan(55);
  });

  it('lowers the carb ratio when meals need more insulin than given', () => {
    const result = tuneSettings(
      simulate(14, {
        carbRatio: 8,
        meals: () => [{hour: 13, grams: 50}],
        // Bolused by the profile ratio, then corrected in the evening.
        boluses: () => [
          {hour: 13, units: 5},
          {hour: 21, units: 1.25},
        ],
      }),
    )!;
    expect(result.carbRatio.meals).toBeGreaterThanOrEqual(10);
    expect(result.carbRatio.multiplier).toBeLessThan(0.9);
    expect(result.carbRatio.multiplier).toBeGreaterThanOrEqual(TUNE_MIN_RATIO);
    expect(result.carbRatio.slots[0]!.suggested).toBeLessThan(9);
  });

  it('counts a temporary basal above schedule as extra insulin', () => {
    const input = simulate(6, {});
    const withTemp = tuneSettings({
      ...input,
      // Two units per hour for an hour each night with no fall in glucose.
      basalDeliveries: input.days.map(day => ({
        startMs: day.startMs + 20 * 3_600_000,
        endMs: day.startMs + 21 * 3_600_000,
        units: 2,
      })),
    })!;
    // Insulin that did not lower glucose reads as a need for more basal.
    const total = withTemp.basal.reduce((sum, hour) => sum + hour.suggested, 0);
    expect(total).toBeGreaterThan(24.2);
  });

  it('skips days with too few readings and rejects an unusable profile', () => {
    const input = simulate(4, {});
    const sparse = {
      ...input,
      glucose: input.glucose.filter(
        reading => reading.timestampMs < START + DAY || reading.timestampMs >= START + 2 * DAY,
      ),
    };
    expect(tuneSettings(sparse)!.daysUsed).toBe(3);
    expect(
      tuneSettings({...input, profile: {...profile, isf: []}}),
    ).toBeNull();
    expect(
      tuneSettings({
        ...input,
        profile: {...profile, basal: [{minutes: 60, value: 1}]},
      }),
    ).toBeNull();
  });
});

describe('settings suggestion card', () => {
  const tuned = tuneSettings(
    simulate(14, {
      basalNeed: hour => (hour < 6 ? 1.2 : 1),
      boluses: () => [{hour: 7, units: 1.2}],
    }),
  )!;
  const card = buildSettingsSuggestion(
    tuned,
    {startDate: '2026-01-05', endDate: '2026-01-18'},
    'mg/dL/U',
  );

  it('covers the whole day in pump-sized steps', () => {
    expect(card.basal[0]!.from).toBe('00:00');
    expect(card.basal[card.basal.length - 1]!.until).toBe('24:00');
    for (const block of card.basal) {
      expect(Math.round(block.suggested * 100) % 5).toBe(0);
    }
    expect(card.dailyBasal.current).toBe(24);
    expect(card.dailyBasal.suggested).toBeGreaterThan(24);
    expect(card.limits).toContain('noCarbs');
  });

  it('survives storage unchanged and drops a tampered copy', () => {
    const stored = JSON.parse(JSON.stringify(card));
    expect(sanitizeSettingsSuggestion(stored)).toEqual(card);
    expect(
      sanitizeSettingsSuggestion({
        ...stored,
        basal: [{from: '00:00', until: '24:00', current: 1, suggested: 3}],
      }),
    ).toBeUndefined();
    expect(
      sanitizeSettingsSuggestion({...stored, isfUnit: 'units'}),
    ).toBeUndefined();
    expect(sanitizeSettingsSuggestion(null)).toBeUndefined();
  });

  it('states the bottom line in both languages', () => {
    const he = describeSettingsSuggestion(card, 'he');
    const en = describeSettingsSuggestion(card, 'en');
    expect(he).toContain('השורה התחתונה');
    expect(he).toMatch(/בזאל \d\d:\d\d–\d\d:\d\d:\*\* מ־1 ל־1\.\d+ יח׳\/שעה \(\u200e\+\d+%\u200e\)/);
    expect(en).toMatch(/Basal \d\d:\d\d–\d\d:\d\d:\*\* 1 → 1\.\d+ U\/h \(\u200e\+\d+%\u200e\)/);
    expect(en).toContain('no logged meals');
  });

  it('shows sensitivity in mmol when the profile uses it', () => {
    const mmol = buildSettingsSuggestion(
      tuned,
      {startDate: '2026-01-05', endDate: '2026-01-18'},
      'mmol/L/U',
    );
    expect(mmol.isf[0]!.current).toBe(2.8);
  });
});
