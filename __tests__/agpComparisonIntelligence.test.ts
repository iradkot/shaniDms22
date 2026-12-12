import {
  buildAgpComparisonEvidence,
  runAgpComparisonOrchestra,
} from '../src/services/agpComparisonIntelligence';
import {BgSample} from '../src/types/day_bgs.types';
import {cgmRange, CGM_STATUS_CODES} from '../src/constants/PLAN_CONFIG';

const range = {
  current: {
    start: new Date(2026, 0, 8, 0, 0, 0),
    end: new Date(2026, 0, 10, 23, 59, 59),
  },
  previous: {
    start: new Date(2026, 0, 1, 0, 0, 0),
    end: new Date(2026, 0, 3, 23, 59, 59),
  },
};

describe('AGP comparison intelligence', () => {
  it('uses edited target bounds in both periods, meal recovery and correction lows after module load', () => {
    const previousLow = cgmRange.TARGET.min;
    const previousHigh = cgmRange[CGM_STATUS_CODES.VERY_HIGH];
    const startMs = +range.current.start;
    const HOUR = 3_600_000;
    const bg = (start: number) => [
      ...[75, 80, 120, 160, 175, 190].map((value, index) =>
        sample(start + 8 * HOUR + index * 5 * 60_000, value)),
      sample(start + 12 * HOUR, 120),
      sample(start + 15 * HOUR, 175),
      sample(start + 18 * HOUR, 160),
      sample(start + 21 * HOUR, 75),
    ];
    const input = {
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: bg(startMs),
      previousBgData: bg(+range.previous.start),
      currentTreatments: [
        {eventType: 'Carb Correction', created_at: new Date(startMs + 12 * HOUR).toISOString(), carbs: 20},
        {eventType: 'Correction Bolus', created_at: new Date(startMs + 18 * HOUR).toISOString(), insulin: 1},
      ],
      previousTreatments: [],
    };
    try {
      cgmRange.TARGET.min = 70;
      cgmRange[CGM_STATUS_CODES.VERY_HIGH] = 200;
      const initial = buildAgpComparisonEvidence(input);
      expect(initial.segments.find(segment => segment.key === 'morning')!.current.tirPct).toBe(100);
      expect(initial.meals.find(meal => meal.mealType === 'lunch')!.examples[0]!.returnedToTargetBy3h).toBe(true);
      expect(initial.corrections.currentLowAfterCorrectionPct).toBe(0);

      cgmRange.TARGET.min = 80;
      cgmRange[CGM_STATUS_CODES.VERY_HIGH] = 160;
      const updated = buildAgpComparisonEvidence(input);
      const morning = updated.segments.find(segment => segment.key === 'morning')!;
      expect(morning.current.tirPct).toBe(50);
      expect(morning.previous.tirPct).toBe(50);
      expect(morning.current.lowPct).toBeCloseTo(100 / 6);
      expect(morning.current.highPct).toBeCloseTo(100 / 3);
      expect(updated.meals.find(meal => meal.mealType === 'lunch')!.examples[0]!.returnedToTargetBy3h).toBe(false);
      expect(updated.corrections.currentLowAfterCorrectionPct).toBe(100);
      const lowMeal = buildAgpComparisonEvidence({
        ...input,
        currentBgData: input.currentBgData.map(reading =>
          reading.date === startMs + 15 * HOUR ? {...reading, sgv: 75} : reading),
      });
      expect(lowMeal.meals.find(meal => meal.mealType === 'lunch')!.examples[0]!.returnedToTargetBy3h).toBe(false);
    } finally {
      cgmRange.TARGET.min = previousLow;
      cgmRange[CGM_STATUS_CODES.VERY_HIGH] = previousHigh!;
    }
  });

  it.each(['current', 'previous'] as const)(
    'retains glucose patterns but withholds insulin drivers when %s bolus evidence is missing',
    async missing => {
      const evidence = buildAgpComparisonEvidence({
        currentRange: range.current,
        previousRange: range.previous,
        currentBgData: buildPeriodSamples(range.current.start, 60, 215),
        previousBgData: buildPeriodSamples(range.previous.start, 130, 130),
        currentTreatments: missing === 'current' ? undefined : [],
        previousTreatments: missing === 'previous' ? undefined : [],
      });
      const result = await runAgpComparisonOrchestra({evidence});
      const patterns = result.insights.filter(item =>
        item.id.startsWith('agp-'),
      );
      expect(patterns.length).toBeGreaterThan(0);
      for (const pattern of patterns) {
        expect(pattern.possibleDriversEn.join(' ')).not.toMatch(
          /bolus|correction|insulin|basal|carb ratio/i,
        );
        expect(pattern.possibleDriversHe.join(' ')).not.toMatch(
          /בולוס|תיקון|אינסולין|בזאל|יחס פחמימות/,
        );
      }
    },
  );

  it.each([
    {name: 'missing transport', currentTreatments: undefined},
    {
      name: 'incomplete transport',
      currentTreatments: [],
      currentTreatmentsComplete: false,
    },
    {name: 'malformed transport row', currentTreatments: [null]},
  ])('does not turn $name into a known zero correction count', input => {
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: [],
      previousBgData: [],
      previousTreatments: [],
      ...input,
    });
    expect(evidence.corrections.currentCount).toBeNull();
    expect(evidence.corrections.previousCount).toBe(0);
    expect(evidence.dataQuality.currentBolusEvidenceComplete).toBe(false);
    expect(evidence.dataQuality.previousBolusEvidenceComplete).toBe(true);
  });

  it('uses the original treatment observation even after an extended bolus would have ended', () => {
    const startMs = +range.current.start;
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: [],
      previousBgData: [],
      previousTreatments: [],
      currentTreatmentsObservedAtMs: startMs + 12.5 * 3_600_000,
      currentTreatments: [
        {
          eventType: 'Extended Bolus',
          created_at: new Date(startMs + 12 * 3_600_000).toISOString(),
          duration: 60,
          insulin: 2,
        },
      ],
    });
    expect(evidence.corrections.currentCount).toBeNull();
    expect(evidence.dataQuality.currentBolusEvidenceComplete).toBe(false);
  });

  it('excludes pre-period corrections and carbs while retaining a nearby carry-in bolus for meal timing', () => {
    const startMs = +range.current.start;
    const mealMs = startMs + 10 * 60_000;
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: [sample(mealMs, 120), sample(mealMs + 3_600_000, 160)],
      previousBgData: [],
      previousTreatments: [],
      currentTreatments: [
        {
          eventType: 'Correction Bolus',
          created_at: new Date(startMs - 2 * 3_600_000).toISOString(),
          insulin: 1,
        },
        {
          eventType: 'Bolus',
          created_at: new Date(startMs - 10 * 60_000).toISOString(),
          insulin: 2,
        },
        {
          eventType: 'Carb Correction',
          created_at: new Date(mealMs).toISOString(),
          carbs: 20,
        },
        {
          eventType: 'Carb Correction',
          created_at: new Date(startMs - 20 * 60_000).toISOString(),
          carbs: 50,
        },
      ],
    });
    expect(evidence.corrections.currentCount).toBe(0);
    expect(
      evidence.meals.reduce((sum, item) => sum + item.currentCount, 0),
    ).toBe(1);
    expect(
      evidence.meals.find(item => item.currentCount === 1)?.examples[0],
    ).toMatchObject({
      carbsG: 20,
      bolusU: 2,
      minutesFromBolusToCarbs: -20,
    });
  });

  it('withholds correction conclusions when a bolus is unknown while retaining glucose comparisons', async () => {
    const currentStart = +range.current.start;
    const previousStart = +range.previous.start;
    const correctionTreatments = (startMs: number) =>
      [8, 16].map(hour => ({
        eventType: 'Correction Bolus',
        created_at: new Date(startMs + hour * 3_600_000).toISOString(),
        insulin: 1,
      }));
    const correctionSamples = (startMs: number, after: number) =>
      [8, 16].flatMap(hour => [
        sample(startMs + hour * 3_600_000, 180),
        sample(startMs + (hour + 3) * 3_600_000, after),
      ]);
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: correctionSamples(currentStart, 100),
      previousBgData: correctionSamples(previousStart, 160),
      currentTreatments: [
        ...correctionTreatments(currentStart),
        {
          eventType: 'Correction Bolus',
          created_at: new Date(currentStart + 9 * 3_600_000).toISOString(),
        },
      ],
      previousTreatments: correctionTreatments(previousStart),
    });
    expect(evidence.corrections.currentCount).toBeNull();
    expect(evidence.corrections.currentAvgDrop3h).toBeNull();
    expect(evidence.dataQuality.warnings.join(' ')).toContain('bolus');
    expect(evidence.current.sampleCount).toBe(4);
    expect(
      (await runAgpComparisonOrchestra({evidence})).insights.some(
        item => item.category === 'correction',
      ),
    ).toBe(false);
  });

  it('retains meal glucose and carb comparisons without inventing insulin timing when a bolus is unfinished', async () => {
    const currentStart = +range.current.start;
    const previousStart = +range.previous.start;
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: mealResponseSamples(currentStart, 110, 230),
      previousBgData: mealResponseSamples(previousStart, 110, 155),
      currentTreatments: [
        ...mealTreatments(currentStart),
        {
          eventType: 'Bolus',
          created_at: new Date(currentStart + 12 * 3_600_000).toISOString(),
          insulin: 5,
          isMutable: true,
        },
      ],
      previousTreatments: mealTreatments(previousStart),
    });
    const lunch = evidence.meals.find(item => item.mealType === 'lunch')!;
    expect(lunch.currentAvgBolusMinutesBefore).toBeNull();
    expect(lunch.currentAvgCarbs).toBe(45);
    expect(lunch.currentAvgRise).toBeGreaterThan(lunch.previousAvgRise!);
    expect(
      lunch.examples.every(
        item => item.bolusU === null && item.minutesFromBolusToCarbs === null,
      ),
    ).toBe(true);
    const meal = (await runAgpComparisonOrchestra({evidence})).insights.find(
      item => item.category === 'meal',
    )!;
    expect(meal).toBeDefined();
    expect(meal.possibleDriversEn.join(' ')).not.toMatch(
      /bolus|carb ratio|insulin/i,
    );
  });

  it('keeps correction wording, signed precision and confidence aligned at the coverage threshold', async () => {
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData: [],
      previousBgData: [],
    });
    evidence.corrections = {
      currentCount: 5,
      previousCount: 5,
      currentAvgDrop3h: 55,
      previousAvgDrop3h: 30,
      currentLowAfterCorrectionPct: 2.5,
      previousLowAfterCorrectionPct: 10,
    };
    evidence.dataQuality = {
      currentCoveragePct: 70,
      previousCoveragePct: 70,
      currentBolusEvidenceComplete: true,
      previousBolusEvidenceComplete: true,
      warnings: [],
    };
    const result = await runAgpComparisonOrchestra({evidence});
    const correction = result.insights.find(i => i.category === 'correction');
    expect(correction?.whatChangedHe).toContain(
      'הירידה אחרי 3 שעות עלתה מ־30 ל־55',
    );
    expect(correction?.whatChangedHe).toContain(
      'זמן נמוך אחרי תיקון ירד מ־10% ל־3%',
    );
    expect(correction?.whatChangedEn).toContain('+25 mg/dL');
    expect(correction?.whatChangedEn).toContain('-7.5 points');
    expect(correction?.confidence).toBe('medium');
    expect(result.summaryEn).not.toContain('Data coverage is limited');

    evidence.dataQuality.previousCoveragePct = 69.9;
    const limited = await runAgpComparisonOrchestra({evidence});
    expect(
      limited.insights.find(i => i.category === 'correction')?.confidence,
    ).toBe('low');
    expect(limited.summaryEn).toContain('Data coverage is limited');
  });

  it('detects a meaningful AGP segment difference and related settings diff', async () => {
    const previousBgData = buildPeriodSamples(range.previous.start, 130, 130);
    const currentBgData = buildPeriodSamples(range.current.start, 130, 215);

    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData,
      previousBgData,
      currentProfile: profileWith({carbRatioMidday: 12.126}),
      previousProfile: profileWith({carbRatioMidday: 9}),
    });

    const midday = evidence.segments.find(segment => segment.key === 'midday');
    expect(midday?.deltas.averageBg).toBeGreaterThan(50);
    expect(midday?.deltas.tirPct).toBeLessThan(-50);
    expect(
      evidence.settingsDiffs.some(
        diff => diff.setting === 'carbRatio' && diff.windowKey === 'midday',
      ),
    ).toBe(true);

    const result = await runAgpComparisonOrchestra({evidence});
    const middayInsight = result.insights.find(
      insight => insight.id === 'agp-midday',
    );
    const settingsInsight = result.insights.find(
      insight => insight.category === 'settings',
    );

    expect(middayInsight?.whatChangedHe).toContain('נקודות אחוז');
    expect(middayInsight?.whatChangedHe).toContain('מ־');
    expect(middayInsight?.whatChangedHe).toContain('ל־');
    expect(middayInsight?.settingsContextHe).toContain('מ־9 ל־12.13');
    expect(middayInsight?.settingsContextEn).toContain('9 -> 12.13');
    expect(settingsInsight?.whatChangedHe).toContain(
      middayInsight?.settingsContextHe,
    );
    expect(settingsInsight?.whatChangedEn).toContain(
      middayInsight?.settingsContextEn,
    );
    expect(settingsInsight?.possibleDriversHe.join(' ')).not.toContain(
      'נקודות אחוז',
    );
    expect(settingsInsight?.titleHe).toContain('המלצות לבדיקה');
    expect(settingsInsight?.possibleDriversHe.join(' ')).toContain(
      'בפועל בחלון צהריים',
    );
    expect(settingsInsight?.possibleDriversHe.join(' ')).toContain(
      'נראה החמרה',
    );
    expect(settingsInsight?.possibleDriversHe.join(' ')).toContain(
      'יכול להיות קשור לשינוי בתכנית',
    );
  });

  it('builds meal insights when post-meal rise changes between periods', async () => {
    const previousStart = range.previous.start.getTime();
    const currentStart = range.current.start.getTime();
    const previousBgData = [
      ...mealResponseSamples(previousStart, 110, 155),
      ...backgroundSamples(range.previous.start, 125),
    ];
    const currentBgData = [
      ...mealResponseSamples(currentStart, 110, 230),
      ...backgroundSamples(range.current.start, 125),
    ];

    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData,
      previousBgData,
      currentTreatments: mealTreatments(currentStart),
      previousTreatments: mealTreatments(previousStart),
    });

    const result = await runAgpComparisonOrchestra({evidence});
    const mealInsight = result.insights.find(
      insight => insight.category === 'meal',
    );

    expect(mealInsight?.titleHe).toContain('פחות מאוזנת אחרי אוכל');
    expect(mealInsight?.whatChangedHe).toContain(
      'הסוכר נוטה לעלות יותר אחרי הארוחה',
    );
    expect(result.summaryHe).toContain('נמצאו');
  });

  it('adds loop-context insights when closed-loop coverage changes', async () => {
    const previousBgData = buildPeriodSamples(range.previous.start, 130, 130);
    const currentBgData = buildPeriodSamples(range.current.start, 130, 130);
    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData,
      previousBgData,
      currentLoopMode: loopMode({closedPct: 82, openPct: 12}),
      previousLoopMode: loopMode({closedPct: 48, openPct: 44}),
    });

    const result = await runAgpComparisonOrchestra({evidence});

    expect(
      result.insights.some(insight => insight.category === 'loop_context'),
    ).toBe(true);
    const loopInsight = result.insights.find(
      insight => insight.category === 'loop_context',
    );
    expect(loopInsight?.whatChangedHe).toContain('נקודות אחוז');
    expect(loopInsight?.whatChangedHe).not.toContain('כיסוי לופ ידוע');
    expect(loopInsight?.possibleDriversHe.join(' ')).toContain(
      'כמה מהזמן ידענו אם הלופ פתוח או סגור',
    );
    expect(result.evidence.loopMode?.deltas.closedPct).toBeGreaterThan(30);
  });

  it('keeps low confidence and cautious summary when data coverage is limited', async () => {
    const previousStart = range.previous.start.getTime();
    const currentStart = range.current.start.getTime();
    const previousBgData = repeatedLunchResponses(previousStart, 110, 150);
    const currentBgData = repeatedLunchResponses(currentStart, 110, 230);

    const evidence = buildAgpComparisonEvidence({
      currentRange: range.current,
      previousRange: range.previous,
      currentBgData,
      previousBgData,
      currentTreatments: repeatedLunchTreatments(currentStart),
      previousTreatments: repeatedLunchTreatments(previousStart),
    });

    const result = await runAgpComparisonOrchestra({evidence});
    const mealInsight = result.insights.find(
      insight => insight.category === 'meal',
    );

    expect(evidence.dataQuality.currentCoveragePct).toBeLessThan(70);
    expect(mealInsight?.confidence).toBe('low');
    expect(result.summaryHe).toContain('כיסוי הנתונים חלקי');
  });
});

function buildPeriodSamples(
  startDate: Date,
  defaultBg: number,
  middayBg: number,
) {
  const samples: BgSample[] = [];
  const startMs = startDate.getTime();
  for (let day = 0; day < 3; day++) {
    for (let hour = 0; hour < 24; hour++) {
      for (const minute of [0, 15, 30, 45]) {
        const ts =
          startMs +
          day * 24 * 60 * 60_000 +
          hour * 60 * 60_000 +
          minute * 60_000;
        samples.push(
          sample(ts, hour >= 12 && hour < 16 ? middayBg : defaultBg),
        );
      }
    }
  }
  return samples;
}

function backgroundSamples(startDate: Date, bg: number) {
  const samples: BgSample[] = [];
  const startMs = startDate.getTime();
  for (let day = 0; day < 3; day++) {
    for (let hour = 0; hour < 24; hour += 2) {
      const ts = startMs + day * 24 * 60 * 60_000 + hour * 60 * 60_000;
      samples.push(sample(ts, bg));
    }
  }
  return samples;
}

function mealResponseSamples(startMs: number, mealBg: number, peakBg: number) {
  const samples: BgSample[] = [];
  for (let day = 0; day < 3; day++) {
    const mealTs = startMs + day * 24 * 60 * 60_000 + 12 * 60 * 60_000;
    samples.push(sample(mealTs, mealBg));
    samples.push(sample(mealTs + 60 * 60_000, peakBg));
    samples.push(
      sample(mealTs + 2 * 60 * 60_000, Math.round((peakBg + mealBg) / 2)),
    );
    samples.push(sample(mealTs + 3 * 60 * 60_000, mealBg + 10));
  }
  return samples;
}

function mealTreatments(startMs: number) {
  return [0, 1, 2].flatMap(day => {
    const mealTs = startMs + day * 24 * 60 * 60_000 + 12 * 60 * 60_000;
    return [
      {
        _id: `carbs-${day}`,
        eventType: 'Carb Correction',
        created_at: new Date(mealTs).toISOString(),
        carbs: 45,
      },
      {
        _id: `bolus-${day}`,
        eventType: 'Bolus',
        created_at: new Date(mealTs - 10 * 60_000).toISOString(),
        insulin: 4.5,
      },
    ];
  });
}

function repeatedLunchResponses(
  startMs: number,
  mealBg: number,
  peakBg: number,
) {
  const samples: BgSample[] = [];
  for (let day = 0; day < 3; day++) {
    for (const hour of [12, 13]) {
      const mealTs = startMs + day * 24 * 60 * 60_000 + hour * 60 * 60_000;
      samples.push(sample(mealTs, mealBg));
      samples.push(sample(mealTs + 60 * 60_000, peakBg));
      samples.push(sample(mealTs + 2 * 60 * 60_000, mealBg + 30));
      samples.push(sample(mealTs + 3 * 60 * 60_000, mealBg + 10));
    }
  }
  return samples;
}

function repeatedLunchTreatments(startMs: number) {
  return [0, 1, 2].flatMap(day =>
    [12, 13].flatMap(hour => {
      const mealTs = startMs + day * 24 * 60 * 60_000 + hour * 60 * 60_000;
      return [
        {
          _id: `carbs-${day}-${hour}`,
          eventType: 'Carb Correction',
          created_at: new Date(mealTs).toISOString(),
          carbs: 45,
        },
        {
          _id: `bolus-${day}-${hour}`,
          eventType: 'Bolus',
          created_at: new Date(mealTs - 10 * 60_000).toISOString(),
          insulin: 4.5,
        },
      ];
    }),
  );
}

function profileWith(params: {carbRatioMidday: number}) {
  const profile = {
    _id: 'profile',
    defaultProfile: 'Default',
    enteredBy: 'test',
    startDate: '2026-01-01T00:00:00.000Z',
    mills: '1767225600000',
    units: 'mg/dL' as const,
    loopSettings: {} as any,
    store: {
      Default: {
        units: 'mg/dL' as const,
        timezone: 'Asia/Jerusalem',
        dia: 5,
        basal: [
          {time: '00:00', value: 0.8},
          {time: '12:00', value: 0.9},
        ],
        carbratio: [
          {time: '00:00', value: 10},
          {time: '12:00', value: params.carbRatioMidday},
        ],
        sens: [
          {time: '00:00', value: 45},
          {time: '12:00', value: 45},
        ],
        target_low: [{time: '00:00', value: 90}],
        target_high: [{time: '00:00', value: 110}],
      },
    },
  };
  return [profile];
}

function loopMode(params: {closedPct: number; openPct: number}) {
  return {
    closedPct: params.closedPct,
    openPct: params.openPct,
    unknownPct: 100 - params.closedPct - params.openPct,
    knownCoveragePct: params.closedPct + params.openPct,
    openHours: 8,
    closedHours: 16,
    openTirPct: 60,
    closedTirPct: 74,
    hasEnoughLoopCoverage: true,
    canCompareOpenClosed: true,
  };
}

function sample(ts: number, sgv: number): BgSample {
  return {
    sgv,
    date: ts,
    dateString: new Date(ts).toISOString(),
    trend: 4,
    direction: 'Flat',
    device: 'test',
    type: 'sgv',
  };
}
