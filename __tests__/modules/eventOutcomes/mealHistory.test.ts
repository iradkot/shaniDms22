import {
  buildBolusTimingBuckets,
  buildEventOutcome,
  buildMealHistory,
  countOtherBoluses,
  findBolusTiming,
  isMealInProgress,
  matchComparableMealFacts,
  mealTrace,
  type BolusTiming,
  type MealObservation,
} from 'app/modules/eventOutcomes';

const minute = 60_000;
const day = 24 * 60 * minute;
const start = new Date(2026, 5, 1, 12).getTime();

const lead = (leadMinutes: number): BolusTiming => ({
  status: 'recorded',
  leadMinutes,
  bolusTimestampMs: start - leadMinutes * minute,
});

/** Flat baseline, straight climb to the peak, straight fall to 3 hours. */
const observation = (
  mealStartMs: number,
  rise: number,
  peakAt = 60,
  extra: Partial<MealObservation> & {readonly overlap?: boolean} = {},
): MealObservation => {
  const samples = Array.from({length: 43}, (_, index) => {
    const offset = (index - 6) * 5;
    const share =
      offset <= 0
        ? 0
        : offset <= peakAt
        ? offset / peakAt
        : 1 - (offset - peakAt) / (180 - peakAt);
    return {
      timestampMs: mealStartMs + offset * minute,
      valueMgDl: 100 + rise * share,
    };
  });
  const {overlap, ...overrides} = extra;
  return {
    outcome: buildEventOutcome({
      subject: {kind: 'meal', id: `meal-${mealStartMs}`, startedAtMs: mealStartMs},
      glucoseSamples: samples,
      contextEvents: overlap
        ? [
            {
              id: 'other',
              kind: 'meal',
              timestampMs: mealStartMs + 60 * minute,
            },
          ]
        : [],
      expectedSampleIntervalMs: 5 * minute,
    }),
    trace: mealTrace(samples, mealStartMs),
    bolusTiming: lead(12),
    otherBolusCount: 0,
    treatmentsKnown: true,
    ...overrides,
  };
};

const candidate = (index: number, value: MealObservation) => ({
  meal: {id: `meal-${index}`, mealStartMs: start - index * day, tags: []},
  observation: value,
});

describe('buildMealHistory', () => {
  it('describes each meal and summarises with median and range', () => {
    const history = buildMealHistory(
      [30, 90, 60].map((rise, index) =>
        candidate(index, observation(start - index * day, rise, 60 + index * 30)),
      ),
    );
    expect(history.rows.map(row => row.mealId)).toEqual([
      'meal-0',
      'meal-1',
      'meal-2',
    ]);
    expect(history.rows[0]).toMatchObject({
      startGlucoseMgDl: 100,
      peakRiseMgDl: 30,
      minutesToPeak: 60,
      twoHourChangeMgDl: 15,
    });
    expect(history.summary).toMatchObject({
      status: 'available',
      sampleSize: 3,
      dateCount: 3,
      startMs: start - 2 * day,
      endMs: start,
      peakRiseMgDl: {median: 60, minimum: 30, maximum: 90, count: 3},
      minutesToPeak: {median: 90, minimum: 60, maximum: 120},
    });
  });

  it('keeps rows but gives no summary under three meals', () => {
    const history = buildMealHistory([
      candidate(0, observation(start, 40)),
      candidate(1, observation(start - day, 50)),
    ]);
    expect(history.rows).toHaveLength(2);
    expect(history.summary).toEqual({
      status: 'insufficient',
      sampleSize: 2,
      minimumSampleSize: 3,
    });
  });

  it('counts what it leaves out, by reason', () => {
    const history = buildMealHistory([
      candidate(0, observation(start, 40, 60, {overlap: true})),
      candidate(1, observation(start - day, 40, 60, {treatmentsKnown: false})),
    ]);
    expect(history.rows).toEqual([]);
    expect(history.excluded).toEqual({overlap: 1, incompleteData: 1});
  });

  it('reports no time to peak when glucose never rose', () => {
    const history = buildMealHistory([candidate(0, observation(start, 0))]);
    expect(history.rows[0]?.minutesToPeak).toBeNull();
  });
});

describe('findBolusTiming', () => {
  const at = (offset: number, units: number) => ({
    timestampMs: start + offset * minute,
    units,
  });

  it('uses the largest bolus in the window, before or after Meal Start', () => {
    expect(
      findBolusTiming({
        mealStartMs: start,
        boluses: [at(-46, 9), at(-15, 4), at(5, 1), at(31, 8)],
      }),
    ).toMatchObject({status: 'recorded', leadMinutes: 15});
    expect(
      findBolusTiming({mealStartMs: start, boluses: [at(20, 3)]}),
    ).toMatchObject({leadMinutes: -20});
  });

  it('includes the window edges', () => {
    expect(
      findBolusTiming({mealStartMs: start, boluses: [at(-45, 0.5)]}),
    ).toMatchObject({leadMinutes: 45});
    expect(
      findBolusTiming({mealStartMs: start, boluses: [at(30, 0.5)]}),
    ).toMatchObject({leadMinutes: -30});
  });

  it('separates nothing recorded from nothing readable', () => {
    expect(
      findBolusTiming({mealStartMs: start, boluses: [at(0, 0.4)]}).status,
    ).toBe('none_recorded');
    expect(findBolusTiming({mealStartMs: start}).status).toBe('unknown');
  });

  it('counts the remaining boluses', () => {
    expect(
      countOtherBoluses([at(-10, 4), at(60, 1), at(70, 0.1)], lead(10)),
    ).toBe(1);
    expect(countOtherBoluses(undefined, {status: 'unknown'})).toBe(0);
  });
});

describe('buildBolusTimingBuckets', () => {
  const meals = (count: number, dates: number, leadMinutes: number) =>
    Array.from({length: count}, (_, index) => ({
      mealStartMs: start - (index % dates) * day + index * minute,
      peakRiseMgDl: 40 + index * 10,
      bolusTiming: lead(leadMinutes),
    }));

  it('shows a median only with five meals on three dates', () => {
    const results = (input: ReturnType<typeof meals>) =>
      buildBolusTimingBuckets(input)[0]?.result;
    expect(results(meals(5, 3, 15))).toEqual({
      status: 'available',
      medianPeakRiseMgDl: 60,
    });
    expect(results(meals(4, 4, 15))).toEqual({status: 'insufficient'});
    expect(results(meals(5, 2, 15))).toEqual({status: 'insufficient'});
  });

  it('splits at ten minutes and at Meal Start', () => {
    const buckets = buildBolusTimingBuckets(
      [10, 9, 0, -1].flatMap(value => meals(1, 1, value)),
    );
    expect(buckets.map(bucket => bucket.mealCount)).toEqual([1, 2, 1]);
  });

  it('ignores meals without a timed bolus', () => {
    const buckets = buildBolusTimingBuckets([
      {
        mealStartMs: start,
        peakRiseMgDl: 40,
        bolusTiming: {status: 'none_recorded'},
      },
    ]);
    expect(buckets.every(bucket => bucket.mealCount === 0)).toBe(true);
  });
});

describe('meal matching and progress', () => {
  it('matches on facts before any outcome is loaded, newest first', () => {
    const matches = matchComparableMealFacts({
      anchor: {id: 'a', mealStartMs: start, name: 'Pasta', tags: []},
      candidates: [
        {id: 'a', mealStartMs: start, name: 'Pasta', tags: []},
        {id: 'old', mealStartMs: start - 2 * day, name: ' pasta ', tags: []},
        {id: 'new', mealStartMs: start - day, name: 'PASTA', tags: []},
        {id: 'rice', mealStartMs: start - day, name: 'Rice', tags: []},
      ],
    });
    expect(matches.map(match => match.meal.id)).toEqual(['new', 'old']);
  });

  it('keeps a meal in progress for exactly three hours', () => {
    expect(isMealInProgress(start, start + 180 * minute - 1)).toBe(true);
    expect(isMealInProgress(start, start + 180 * minute)).toBe(false);
  });
});
