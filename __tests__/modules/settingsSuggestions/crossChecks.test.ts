import {
  crossCheckSettings,
  describeCrossChecks,
  loopDirection,
  summarizeDelivery,
  type CrossCheckBasalHour,
  type CrossCheckSlot,
  type DailyInsulin,
  type DeliveryInput,
  type DeliverySummary,
} from '../../../src/modules/settingsSuggestions/domain/crossChecks';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 0, 5, 4);
const minuteOfDay = (ms: number) => Math.floor(ms / 60_000) % 1440;
const flat = (value: number) => new Array<number>(24).fill(value);
const days = (count: number) =>
  Array.from({length: count}, (_, index) => ({
    startMs: START + index * DAY,
    endMs: START + (index + 1) * DAY,
  }));
/** Wall-clock hour on a day that starts at 04:00. */
const at = (day: number, hour: number) =>
  START + day * DAY + ((hour - 4 + 24) % 24) * HOUR;

const basalHours = (
  current: number,
  suggested: (hour: number) => number = () => current,
): CrossCheckBasalHour[] =>
  flat(current).map((value, hour) => ({
    hour,
    current: value,
    suggested: suggested(hour),
  }));
const slot = (current: number, suggested = current): CrossCheckSlot[] => [
  {minutes: 0, current, suggested},
];

/** `count` days, each with a temp basal of `rate` U/h over [from, to). */
const tempDays = (
  count: number,
  rate: number,
  from: number,
  to: number,
  onDays: (day: number) => boolean = () => true,
): DeliveryInput['basalDeliveries'] =>
  days(count).flatMap((_, day) =>
    onDays(day)
      ? [
          {
            startMs: at(day, from),
            endMs: at(day, from) + (to - from) * HOUR,
            units: rate * (to - from),
          },
        ]
      : [],
  );

const delivery = (overrides: Partial<DeliveryInput> = {}): DeliverySummary =>
  summarizeDelivery({
    days: days(14),
    boluses: days(14).map((_, day) => ({timestampMs: at(day, 13), units: 20})),
    basalDeliveries: [],
    scheduledHourlyBasal: flat(1),
    carbs: days(14).map((_, day) => ({timestampMs: at(day, 13), grams: 200})),
    minuteOfDay,
    ...overrides,
  });

/** A summary with a chosen TDD and nothing else going on. */
const quiet = (tdd: number, carbsGrams: number | null = 200, count = 14) => {
  const day: DailyInsulin = {
    bolusUnits: tdd / 2,
    automaticBolusUnits: 0,
    basalUnits: tdd / 2,
    scheduledBasalUnits: tdd / 2,
    carbsGrams,
  };
  const base = delivery();
  return {...base, days: new Array<DailyInsulin>(count).fill(day)};
};

describe('summarizeDelivery', () => {
  it('counts time without a recorded delivery as scheduled basal', () => {
    const summary = delivery();
    expect(summary.days).toHaveLength(14);
    expect(summary.days[0]).toEqual({
      bolusUnits: 20,
      automaticBolusUnits: 0,
      basalUnits: 24,
      scheduledBasalUnits: 24,
      carbsGrams: 200,
    });
    expect(summary.deliveredVsScheduled).toHaveLength(24);
    for (const hour of summary.deliveredVsScheduled) {
      expect(hour).toMatchObject({ratio: 1, daysAbove: 0, daysBelow: 0});
      expect(hour.days).toBe(14);
    }
    expect(summary.strongestRun).toBeNull();
  });

  it('reports the ratio by hour and the share of days behind it', () => {
    const summary = delivery({
      basalDeliveries: tempDays(14, 1.18, 0, 6, day => day < 12),
    });
    const night = summary.deliveredVsScheduled[2]!;
    expect(night.daysAbove).toBe(12);
    expect(night.daysBelow).toBe(0);
    expect(night.ratio).toBeCloseTo(1 + (0.18 * 12) / 14, 2);
    expect(loopDirection(night)).toBe(1);
    expect(summary.deliveredVsScheduled[10]!.ratio).toBe(1);
    expect(summary.strongestRun).toMatchObject({
      direction: 'above',
      startHour: 0,
      endHour: 6,
      hours: 6,
      daysAgreeing: 12,
      days: 14,
    });
    // A day starts at 04:00, so it holds four hours of one night's temp.
    expect(summary.days[0]!.basalUnits).toBeCloseTo(24 + 0.18 * 4, 3);
    expect(summary.days[1]!.basalUnits).toBeCloseTo(24 + 0.18 * 6, 3);
  });

  it('follows a run across midnight and across the 04:00 day boundary', () => {
    const summary = delivery({
      basalDeliveries: [
        ...tempDays(14, 0, 22, 24),
        ...tempDays(14, 0, 0, 5),
      ],
    });
    expect(summary.strongestRun).toMatchObject({
      direction: 'below',
      startHour: 22,
      endHour: 5,
      hours: 7,
      daysAgreeing: 14,
    });
    // The window ends at 04:00, so the last 04:00-05:00 stays scheduled.
    expect(summary.strongestRun!.ratio).toBeCloseTo(0.01, 2);
    expect(summary.deliveredVsScheduled[23]!.daysBelow).toBe(14);
  });

  it('does not call an hour moved when only a minority of days moved', () => {
    const summary = delivery({
      basalDeliveries: tempDays(14, 3, 8, 9, day => day < 4),
    });
    const hour = summary.deliveredVsScheduled[8]!;
    expect(hour.ratio).toBeGreaterThan(1.1);
    expect(hour.daysAbove).toBe(4);
    expect(loopDirection(hour)).toBe(0);
    expect(summary.strongestRun).toBeNull();
  });

  it('counts automatic boluses as insulin the loop added in that hour', () => {
    const summary = delivery({
      boluses: days(14).flatMap((_, day) => [
        {timestampMs: at(day, 13), units: 20},
        {timestampMs: at(day, 2) + 600_000, units: 0.5, automatic: true},
      ]),
    });
    expect(summary.deliveredVsScheduled[2]).toMatchObject({
      ratio: 1.5,
      daysAbove: 14,
    });
    expect(summary.days[0]).toMatchObject({
      bolusUnits: 20.5,
      automaticBolusUnits: 0.5,
      basalUnits: 24,
    });
  });

  it('prorates a delivery that only partly falls in a day and ignores junk', () => {
    const summary = summarizeDelivery({
      days: days(1),
      boluses: [
        {timestampMs: START - 1, units: 5},
        {timestampMs: at(0, 9), units: Number.NaN},
      ],
      basalDeliveries: [
        {startMs: START - HOUR, endMs: START + HOUR, units: 4},
        {startMs: at(0, 9), endMs: at(0, 9), units: 3},
        {startMs: at(0, 10), endMs: at(0, 11), units: -1},
      ],
      scheduledHourlyBasal: flat(1),
      minuteOfDay,
    });
    expect(summary.days[0]).toEqual({
      bolusUnits: 0,
      automaticBolusUnits: 0,
      basalUnits: 25,
      scheduledBasalUnits: 24,
      carbsGrams: null,
    });
    expect(summary.deliveredVsScheduled[4]!.ratio).toBe(2);
  });

  it('gives no ratio for an hour with nothing scheduled', () => {
    const scheduled = flat(1);
    scheduled[3] = 0;
    const summary = delivery({scheduledHourlyBasal: scheduled});
    expect(summary.deliveredVsScheduled[3]!.ratio).toBeNull();
    expect(loopDirection(summary.deliveredVsScheduled[3]!)).toBe(0);
  });
});

describe('crossCheckSettings: total daily dose', () => {
  it('reports mean, spread and shares', () => {
    const base = delivery();
    const result = crossCheckSettings({
      delivery: {
        ...base,
        days: base.days.map((day, index) => ({
          ...day,
          bolusUnits: index % 2 === 0 ? 16 : 24,
        })),
      },
      basal: basalHours(1),
      isf: slot(40),
      carbRatio: slot(10),
    })!;
    expect(result.days).toBe(14);
    expect(result.tdd).toEqual({
      mean: 44,
      sd: 4,
      variation: 0.091,
      min: 40,
      max: 48,
    });
    expect(result.basal).toMatchObject({
      scheduledDaily: 24,
      deliveredDaily: 24,
      deliveredRatio: 1,
      scheduledShare: 0.545,
      deliveredShare: 0.545,
    });
    expect(result.dailyCarbs).toBe(200);
    expect(result.impliedTdd).toEqual({current: 44, suggested: 44});
    expect(result.notes).toEqual([]);
  });

  it('returns null without insulin or without 24 basal hours', () => {
    const empty = summarizeDelivery({
      days: [],
      boluses: [],
      basalDeliveries: [],
      scheduledHourlyBasal: flat(1),
      minuteOfDay,
    });
    const settings = {basal: basalHours(1), isf: slot(40), carbRatio: slot(10)};
    expect(crossCheckSettings({...settings, delivery: empty})).toBeNull();
    expect(
      crossCheckSettings({
        ...settings,
        delivery: delivery(),
        basal: basalHours(1).slice(1),
      }),
    ).toBeNull();
  });

  it('gives no verdicts on fewer than three days', () => {
    const result = crossCheckSettings({
      delivery: quiet(40, 200, 2),
      basal: basalHours(1, () => 1.2),
      isf: slot(80, 96),
      carbRatio: slot(20, 24),
    })!;
    expect(result.notes).toContain('fewDays');
    expect(result.basal.verdict).toBe('neutral');
    expect(result.isf).toMatchObject({verdict: 'neutral', applicable: false});
    expect(result.carbRatio.verdict).toBe('neutral');
  });

  it('flags an unsteady TDD and a high automatic-bolus share', () => {
    const base = delivery();
    const result = crossCheckSettings({
      delivery: {
        ...base,
        days: base.days.map((day, index) => ({
          ...day,
          bolusUnits: index % 2 === 0 ? 5 : 60,
          automaticBolusUnits: index % 2 === 0 ? 5 : 30,
        })),
      },
      basal: basalHours(1),
      isf: slot(40),
      carbRatio: slot(10),
    })!;
    expect(result.notes).toEqual(['unsteadyTdd', 'automaticBoluses']);
    expect(result.automaticBolusShare).toBeCloseTo(17.5 / 56.5, 3);
  });
});

describe('crossCheckSettings: basal against what Loop delivered', () => {
  const check = (
    deliveries: DeliveryInput['basalDeliveries'],
    suggested: (hour: number) => number,
  ) =>
    crossCheckSettings({
      // 24 U basal of 54 U: inside the 30-50% share range.
      delivery: delivery({
        basalDeliveries: deliveries,
        boluses: days(14).map((_, day) => ({
          timestampMs: at(day, 13),
          units: 30,
        })),
      }),
      basal: basalHours(1, suggested),
      isf: slot(40),
      carbRatio: slot(10),
    })!.basal;

  it('agrees when Loop added insulin in the hours the suggestion raises', () => {
    const basal = check(tempDays(14, 1.3, 0, 6), hour =>
      hour < 6 ? 1.15 : 1,
    );
    expect(basal).toMatchObject({
      verdict: 'agrees',
      hoursSame: 6,
      hoursOpposite: 0,
      hoursSuggestionOnly: 0,
      hoursLoopOnly: 0,
    });
    // The last night runs past the end of the window, so 2 of its 6 hours drop.
    expect(basal.deliveredRatio).toBeCloseTo(1 + (13 * 1.8 + 1.2) / 14 / 24, 3);
  });

  it('disagrees when Loop withheld insulin in the hours the suggestion raises', () => {
    const basal = check(tempDays(14, 0.5, 0, 6), hour =>
      hour < 6 ? 1.15 : 1,
    );
    expect(basal).toMatchObject({verdict: 'disagrees', hoursOpposite: 6});
  });

  it('is neutral when the suggestion moves hours Loop left alone', () => {
    const basal = check([], hour => (hour < 6 ? 1.15 : 1));
    expect(basal).toMatchObject({
      verdict: 'neutral',
      hoursSuggestionOnly: 6,
      hoursSame: 0,
    });
  });

  it('is neutral when Loop moved hours the suggestion leaves alone', () => {
    const basal = check(tempDays(14, 1.3, 0, 6), () => 1);
    expect(basal).toMatchObject({verdict: 'neutral', hoursLoopOnly: 6});
  });

  it('agrees when nothing is suggested and Loop ran the schedule', () => {
    expect(check([], () => 1).verdict).toBe('agrees');
  });

  it('is neutral on a mixed picture', () => {
    const basal = check(
      [...tempDays(14, 1.3, 0, 4), ...tempDays(14, 0.5, 12, 13)],
      hour => (hour < 4 || hour === 12 ? 1.15 : hour >= 18 ? 1.1 : 1),
    );
    expect(basal).toMatchObject({
      verdict: 'neutral',
      hoursSame: 4,
      hoursOpposite: 1,
      hoursSuggestionOnly: 6,
    });
  });

  it('falls back to the share of TDD when Loop is silent', () => {
    const share = (suggested: number, tdd: number, carbs: number | null = 200) =>
      crossCheckSettings({
        delivery: quiet(tdd, carbs),
        basal: basalHours(1, () => suggested),
        isf: slot(1700 / tdd),
        carbRatio: slot(450 / tdd),
      })!.basal;
    // 24 U scheduled of 40 U is 60%: above the 30-50% range.
    expect(share(1.2, 40)).toMatchObject({
      verdict: 'disagrees',
      scheduledShare: 0.6,
      suggestedShare: 0.72,
      shareApplicable: true,
    });
    expect(share(0.8, 40).verdict).toBe('agrees');
    // 24 of 60 is 40%: inside. Staying inside says nothing.
    expect(share(1.1, 60).verdict).toBe('neutral');
    expect(share(1.3, 60).verdict).toBe('disagrees');
    // Low-carb eating moves the basal share by design.
    expect(share(1.2, 40, 60)).toMatchObject({
      verdict: 'neutral',
      shareApplicable: false,
    });
    expect(share(1.2, 40, null).verdict).toBe('neutral');
  });
});

describe('crossCheckSettings: rules of thumb from TDD', () => {
  // TDD 40: ISF 37.5 to 50 (typical 42.5), carb ratio 7.5 to 12.5 (11.3).
  const check = (
    isf: CrossCheckSlot[],
    carbRatio: CrossCheckSlot[],
    carbs: number | null = 200,
    tdd = 40,
  ) =>
    crossCheckSettings({
      delivery: quiet(tdd, carbs),
      basal: basalHours(1),
      isf,
      carbRatio,
    })!;

  it('computes the ranges', () => {
    const result = check(slot(40), slot(10));
    expect(result.isf).toMatchObject({
      ruleLow: 37.5,
      ruleHigh: 50,
      ruleTypical: 42.5,
      position: 'inside',
      applicable: true,
    });
    expect(result.carbRatio).toMatchObject({
      ruleLow: 7.5,
      ruleHigh: 12.5,
      ruleTypical: 11.3,
      position: 'inside',
    });
  });

  it.each([
    ['unchanged inside the range', 40, 40, 'agrees', 'inside'],
    ['a move inside the range', 40, 46, 'neutral', 'inside'],
    ['a move from inside to above', 46, 55, 'disagrees', 'above'],
    ['a move from inside to below', 40, 34, 'disagrees', 'below'],
    ['a move from above toward the range', 60, 52, 'agrees', 'above'],
    ['a move from above further away', 60, 70, 'disagrees', 'above'],
    ['a move from below toward the range', 30, 36, 'agrees', 'below'],
    ['a move from below further away', 30, 25, 'disagrees', 'below'],
    ['unchanged outside the range', 60, 60, 'neutral', 'above'],
  ] as const)('ISF: %s', (_, current, suggested, verdict, position) => {
    const result = check(slot(current, suggested), slot(10));
    expect(result.isf).toMatchObject({verdict, position});
  });

  it.each([
    ['unchanged inside the range', 10, 10, 'agrees'],
    ['a move inside the range', 10, 12, 'neutral'],
    ['a move from inside to above', 12, 14.4, 'disagrees'],
    ['a move from above toward the range', 16, 13, 'agrees'],
    ['a move from below further away', 7, 5, 'disagrees'],
  ] as const)('carb ratio: %s', (_, current, suggested, verdict) => {
    const result = check(slot(40), slot(current, suggested));
    expect(result.carbRatio.verdict).toBe(verdict);
  });

  it('weights slots by how long they run', () => {
    const result = check(
      [
        {minutes: 0, current: 30, suggested: 30},
        {minutes: 360, current: 50, suggested: 60},
      ],
      slot(10),
    );
    expect(result.isf).toMatchObject({
      current: 45,
      suggested: 52.5,
      changePercent: 17,
      verdict: 'disagrees',
    });
  });

  it('does not judge the carb ratio on a low-carb diet or without carbs', () => {
    const low = check(slot(46, 55), slot(12, 14.4), 60);
    expect(low.notes).toContain('lowCarb');
    expect(low.carbRatio).toMatchObject({verdict: 'neutral', applicable: false});
    expect(low.isf.verdict).toBe('disagrees');
    const none = check(slot(40), slot(12, 14.4), null);
    expect(none.notes).toContain('noCarbs');
    expect(none.dailyCarbs).toBeNull();
    expect(none.impliedTdd).toBeNull();
    expect(none.carbRatio.applicable).toBe(false);
  });

  it('does not apply the adult constants to a small TDD', () => {
    const result = check(slot(100, 130), slot(30, 40), 150, 12);
    expect(result.notes).toContain('lowTdd');
    expect(result.isf).toMatchObject({verdict: 'neutral', applicable: false});
    expect(result.carbRatio.applicable).toBe(false);
    expect(result.isf.ruleLow).toBe(125);
  });

  it('reports the insulin the settings account for', () => {
    const result = check(slot(40), slot(10, 8));
    expect(result.impliedTdd).toEqual({current: 44, suggested: 49});
  });
});

describe('describeCrossChecks', () => {
  const basal = basalHours(1, hour => (hour < 6 ? 1.15 : 1));
  const result = crossCheckSettings({
    delivery: delivery({
      basalDeliveries: tempDays(14, 1.18, 0, 6, day => day < 12),
    }),
    basal,
    isf: slot(40, 44),
    carbRatio: slot(10),
  })!;

  it('states what Loop did and how the suggestion sits with it', () => {
    const lines = describeCrossChecks(result, 'en', basal);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Loop delivered 15% more basal than scheduled between 00:00 and 06:00 on 12 of 14 days.',
    );
    expect(lines[1]).toBe(
      'That points the same way as the suggested increase.',
    );
    expect(lines[2]).toBe(
      'At an average of 45 U a day, common rules of thumb put ISF between 33 and 45 mg/dL per U; the suggested 44 is inside that range.',
    );
  });

  it('says so when the suggestion goes the other way or is absent', () => {
    const down = basalHours(1, hour => (hour < 6 ? 0.9 : 1));
    expect(describeCrossChecks(result, 'en', down)[1]).toBe(
      'The suggestion for those hours goes the other way, a decrease.',
    );
    expect(describeCrossChecks(result, 'en', basalHours(1))[1]).toBe(
      'No basal change is suggested for those hours.',
    );
    expect(describeCrossChecks(result, 'en')).toHaveLength(2);
  });

  it('writes Hebrew', () => {
    const lines = describeCrossChecks(result, 'he', basal);
    expect(lines[0]).toBe(
      'Loop נתן 15% יותר בזאל מהמתוכנן בין 00:00 ל-06:00 ב-12 מתוך 14 ימים.',
    );
    expect(lines[1]).toBe('זה באותו כיוון כמו ההעלאה המוצעת.');
    expect(lines[2]).toContain('בתוך הטווח');
  });

  it('describes a quiet loop and falls back to plain TDD', () => {
    const steady = crossCheckSettings({
      delivery: quiet(12, 150),
      basal: basalHours(1),
      isf: slot(100),
      carbRatio: slot(30),
    })!;
    expect(describeCrossChecks(steady, 'en', basalHours(1))).toEqual([
      'Loop delivered within 10% of the scheduled basal at every hour over 14 days.',
      'Total daily insulin averaged 12 U (±0) over 14 days.',
    ]);
  });

  it('prefers the rule that has a verdict and never uses advice wording', () => {
    const mixed = crossCheckSettings({
      delivery: quiet(40),
      basal: basalHours(1),
      isf: slot(40, 46),
      carbRatio: slot(12, 14.4),
    })!;
    for (const locale of ['en', 'he'] as const) {
      const lines = describeCrossChecks(mixed, locale, basalHours(1));
      expect(lines.length).toBeLessThanOrEqual(3);
      expect(lines.join(' ')).not.toMatch(
        /should|recommend|must|good|bad|כדאי|מומלץ|צריך|חובה|טוב|רע/,
      );
    }
    expect(describeCrossChecks(mixed, 'en')[1]).toContain(
      'carb ratio between 7.5 and 12.5 g per U; the suggested 14.4 is above',
    );
  });
});
