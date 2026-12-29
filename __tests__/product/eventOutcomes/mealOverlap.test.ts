import type {
  DayGraphDataSource,
  DayGraphSnapshot,
  DayGraphTimelineItem,
} from 'app/modules/dayGraph';
import {
  loadEventOutcomeFromDayGraph,
  loadMealObservation,
} from 'app/product/eventOutcomes/runtime';

const minute = 60_000;
const start = 1_700_000_000_000;

const carb = (
  recordId: string,
  offsetMinutes: number,
  carbohydratesGrams: number,
): DayGraphTimelineItem => ({
  kind: 'external-carb',
  identity: {sourceId: 'ns', recordId},
  sourceLabel: 'Nightscout',
  timestampMs: start + offsetMinutes * minute,
  title: 'Carb Correction',
  carbohydratesGrams,
});

const treatment = (
  recordId: string,
  offsetMinutes: number,
  title: string,
): DayGraphTimelineItem => ({
  kind: 'treatment',
  identity: {sourceId: 'ns', recordId},
  sourceLabel: 'Nightscout',
  timestampMs: start + offsetMinutes * minute,
  title,
});

const journal = (
  kind: 'journal-meal' | 'journal-activity',
  recordId: string,
  offsetMinutes: number,
): DayGraphTimelineItem => ({
  kind,
  identity: {sourceId: 'journal', recordId},
  sourceLabel: 'Journal',
  timestampMs: start + offsetMinutes * minute,
  title: 'Entry',
});

/** What a Loop user's meal looks like in Nightscout. */
const loopItems = [
  journal('journal-meal', 'meal-a', 0),
  carb('loop-carb', 2, 45),
  treatment('bolus', -5, 'Correction Bolus'),
  treatment('auto-bolus', 40, 'Correction Bolus'),
  ...[5, 30, 60, 90, 150].map((offset, index) =>
    treatment(`temp-${index}`, offset, 'Temp Basal'),
  ),
];

const source = (
  timelineItems: readonly DayGraphTimelineItem[],
  extra: Partial<DayGraphSnapshot> = {},
): DayGraphDataSource => ({
  loadDayGraph: jest.fn(async period => ({
    glucoseSamples: Array.from({length: 46}, (_, index) => ({
      identity: {sourceId: 'ns', recordId: `bg-${index}`},
      timestampMs: start + (index - 9) * 5 * minute,
      valueMgDl: index < 10 ? 100 : index < 22 ? 150 : 115,
    })).filter(sample => sample.timestampMs >= period.dayStartMs),
    timelineItems,
    freshness: {kind: 'fresh' as const, fetchedAtMs: start},
    ...extra,
  })),
});

const subject = {kind: 'meal', id: 'meal-a', startedAtMs: start} as const;
const outcomeFor = (items: readonly DayGraphTimelineItem[]) =>
  loadEventOutcomeFromDayGraph({dataSource: source(items), subject});

describe('Meal Overlapping Context', () => {
  it('keeps an ordinary Loop meal suitable for a Repeated Observation', async () => {
    const outcome = await outcomeFor(loopItems);
    expect(outcome.quality.reasons).toEqual([]);
    expect(outcome.quality.suitableForRepeatedObservation).toBe(true);
  });

  it('counts a second carb entry at +70 minutes as overlap', async () => {
    const outcome = await outcomeFor([...loopItems, carb('snack', 70, 20)]);
    expect(outcome.quality.overlappingContext.map(item => item.id)).toEqual([
      'ns:snack',
    ]);
    expect(outcome.quality.suitableForRepeatedObservation).toBe(false);
  });

  it.each([
    ['journal-meal', 'meal'],
    ['journal-activity', 'activity'],
  ] as const)('counts another %s as overlap', async (kind, expected) => {
    const outcome = await outcomeFor([...loopItems, journal(kind, 'other', 10)]);
    expect(outcome.quality.overlappingContext.map(item => item.kind)).toEqual([
      expected,
    ]);
  });

  it('treats a late carb record linked to this meal as part of it', async () => {
    const linked = {
      ...source([...loopItems, carb('second-helping', 70, 20)]),
      linkedRecordIdsFor: (mealId: string) =>
        mealId === 'meal-a' ? ['second-helping'] : [],
    };
    const outcome = await loadEventOutcomeFromDayGraph({
      dataSource: linked,
      subject,
    });
    expect(outcome.quality.overlapCount).toBe(0);
  });

  it('leaves activity overlap rules unchanged', async () => {
    const outcome = await loadEventOutcomeFromDayGraph({
      dataSource: source([treatment('temp', 10, 'Temp Basal')]),
      subject: {
        kind: 'activity',
        id: 'walk',
        startedAtMs: start,
        endedAtMs: start + 30 * minute,
      },
    });
    expect(outcome.quality.overlapCount).toBe(1);
  });
});

describe('loadMealObservation', () => {
  it('returns the trace, the timed bolus and later boluses', async () => {
    const dataSource = source(loopItems, {
      insulinEvents: [
        {kind: 'bolus', timestampMs: start - 40 * minute, units: 4},
        {kind: 'bolus', timestampMs: start + 60 * minute, units: 1},
      ],
    });
    const result = await loadMealObservation({
      dataSource,
      meal: {id: 'meal-a', mealStartMs: start},
    });
    expect(dataSource.loadDayGraph).toHaveBeenCalledWith({
      dayStartMs: start - 45 * minute,
      dayEndMs: start + 180 * minute + 1,
    });
    expect(result.bolusTiming).toMatchObject({
      status: 'recorded',
      leadMinutes: 40,
    });
    expect(result.otherBolusCount).toBe(1);
    expect(result.trace[0]).toEqual({offsetMinutes: -30, valueMgDl: 100});
    expect(result.trace[result.trace.length - 1]?.offsetMinutes).toBe(180);
    expect(result.treatmentsKnown).toBe(true);
  });

  it('does not claim "no bolus" when treatments could not be read', async () => {
    const result = await loadMealObservation({
      dataSource: source([journal('journal-meal', 'meal-a', 0)], {
        insulinEvents: [],
        freshness: {kind: 'stale', fetchedAtMs: start},
      }),
      meal: {id: 'meal-a', mealStartMs: start},
    });
    expect(result.treatmentsKnown).toBe(false);
    expect(result.bolusTiming.status).toBe('unknown');
  });
});
