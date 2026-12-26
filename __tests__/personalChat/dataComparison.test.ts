import {createChatData} from '../../src/services/personalChat/data';

const signal = new AbortController().signal;
const minute = 60_000;
const now = +new Date(2026, 11, 15, 12);
const thresholds = {
  veryLowMaxMgDl: 60,
  targetMinMgDl: 80,
  targetMaxMgDl: 150,
  highMaxMgDl: 240,
};
const request = {
  kind: 'compare' as const,
  startDate: '2026-12-08',
  endDate: '2026-12-14',
};
const range = <T>(records: T[]) => ({
  records,
  freshness: {kind: 'fresh' as const, fetchedAtMs: now},
  complete: true,
});
function fixture() {
  const glucose = jest.fn(async (from: number, through: number) => {
    const records = [];
    for (let date = from; date <= through; date += 5 * minute) {
      const local = new Date(date);
      const slot = (local.getHours() - 18) * 12 + local.getMinutes() / 5;
      const sgv =
        date < +new Date(2026, 11, 8)
          ? slot >= 0 && slot < 4
            ? 180
            : 100
          : [50, 65, 75, 180][slot] ?? 100;
      records.push({date, sgv});
    }
    return range(records);
  });
  const bolus = {
    _id: 'private',
    eventType: 'Meal Bolus',
    date: +new Date(2026, 11, 9, 18),
    carbs: 37,
    deliveredUnits: 2.1,
    notes: 'private',
  };
  const treatments = jest.fn(async () =>
    range<Record<string, unknown>>([
      bolus,
      bolus,
      {...bolus, _id: 'removed', deleted: true},
      {...bolus, _id: 'pending', mutable: true},
      {...bolus, _id: 'later', date: +new Date(2026, 11, 9, 22)},
    ]),
  );
  const profile = jest.fn(async () => undefined);
  const read = createChatData({
    glucose,
    treatments,
    profile,
    thresholds,
    assertCurrentSource: () => {},
    now: () => now,
  });
  return {read, glucose, treatments, profile};
}

it('uses the same local hours for both periods, independent nested low thresholds, and exact percentage point changes', async () => {
  const {read, glucose, profile} = fixture();
  const result = await read(request, signal);
  expect(result).toMatchObject({
    source: 'Nightscout',
    thresholdsMgDl: thresholds,
    previous: {startDate: '2026-12-01', endDate: '2026-12-07', days: 7},
    current: {startDate: '2026-12-08', endDate: '2026-12-14', days: 7},
    windows: expect.arrayContaining([
      expect.objectContaining({
        localHours: '18:00–22:00',
        current: expect.objectContaining({
          quality: 'adequate',
          daysObserved: 7,
          daysAdequate: 7,
          observedMinutes: 1680,
          possibleMinutes: 1680,
          coveragePercent: 100,
          minutes: {
            below70: 70,
            below54: 35,
            belowTarget: 105,
            aboveTarget: 35,
            inTarget: 1540,
          },
          percent: {
            below70: 4.17,
            below54: 2.08,
            belowTarget: 6.25,
            aboveTarget: 2.08,
            inTarget: 91.67,
          },
          daysWithAny: expect.objectContaining({below70: 7, below54: 7}),
          datesWithMostMinutesBelow70: ['2026-12-14', '2026-12-13'],
          daysWithBothBelow70AndAboveTarget: 7,
          logged: {carbEntries: 1, bolusStarts: 1},
        }),
        previous: expect.objectContaining({
          logged: {carbEntries: 0, bolusStarts: 0},
        }),
        changePercentagePoints: expect.objectContaining({
          aboveTarget: -6.25,
          below70: 4.17,
          inTarget: 0,
        }),
      }),
      expect.objectContaining({
        localHours: '22:00–24:00',
        current: expect.objectContaining({
          observedMinutes: 840,
          logged: {carbEntries: 1, bolusStarts: 1},
        }),
      }),
    ]),
  });
  expect(glucose).toHaveBeenCalledTimes(2);
  expect(profile).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toMatch(
    /private|_id|deliveredUnits|notes/,
  );
  expect(JSON.stringify(result).length).toBeLessThan(12500);
});

it('selects two local dates by time below 70, then below 54, then recency, excluding sparse days', async () => {
  const {read, glucose} = fixture();
  const rows = [];
  for (let day = 8; day <= 14; day++) {
    const at = +new Date(2026, 11, day, 18);
    // A short, low-only fragment on the 12th must not outrank full evenings.
    for (let i = 0; i < (day === 12 ? 6 : 48); i++) {
      const low = day === 12 || i < (day === 8 ? 3 : 2);
      const veryLow = (day === 9 || day === 10) && i === 0;
      rows.push({
        date: at + i * 5 * minute,
        sgv: veryLow ? 50 : low ? 60 : 100,
      });
    }
  }
  glucose.mockResolvedValue(range(rows));
  const result = await read(request, signal);
  expect(result).toHaveProperty(
    'windows.6.current.datesWithMostMinutesBelow70',
    ['2026-12-08', '2026-12-10'],
  );
  expect(result).not.toHaveProperty(
    'windows.6.previous.datesWithMostMinutesBelow70',
  );
  expect(result).not.toHaveProperty(
    'windows.0.current.datesWithMostMinutesBelow70',
  );
});

it('counts only observed intervals, clips carry-in to the same local hour and does not calculate sparse differences', async () => {
  const {read, glucose, treatments} = fixture();
  const at = +new Date(2026, 11, 8, 18);
  glucose.mockResolvedValueOnce(range([])).mockResolvedValueOnce(
    range([
      {date: at - 2 * minute, sgv: 52},
      {date: at - 2 * minute, sgv: 200},
      {date: at + minute, sgv: 110},
      {date: at + 2 * minute, sgv: 10},
      {date: at + 15 * minute, sgv: 160},
    ]),
  );
  treatments.mockRejectedValueOnce(new Error('private'));
  const result = await read(request, signal);
  expect(result).toMatchObject({
    windows: expect.arrayContaining([
      expect.objectContaining({
        localHours: '18:00–22:00',
        previous: expect.objectContaining({
          quality: 'no-data',
          daysObserved: 0,
        }),
        current: expect.objectContaining({
          quality: 'sparse',
          observedMinutes: 11,
          daysObserved: 1,
          daysAdequate: 0,
          minutes: {
            belowTarget: 1,
            below70: 1,
            below54: 1,
            inTarget: 5,
            aboveTarget: 5,
          },
        }),
      }),
    ]),
  });
  expect(result).not.toHaveProperty('windows.0.previous.minutes');
  expect(result).not.toHaveProperty('windows.0.previous.logged');
  expect(JSON.stringify(result)).not.toMatch(/changePercentagePoints|private/);
});

it.each([
  [2, 27, '2026-03-27'],
  [9, 25, '2026-10-25'],
] as const)(
  'uses calendar boundaries on month %i day %i across DST and marks single-day evidence short',
  async (month, day, iso) => {
    const {read} = fixture();
    const start = +new Date(2026, month, day);
    const duration = (+new Date(2026, month, day + 1) - start) / minute;
    const overnight = (+new Date(2026, month, day, 6) - start) / minute;
    const result = await read(
      {...request, startDate: iso, endDate: iso},
      signal,
    );
    expect(result).toHaveProperty(
      'windows.0.current.possibleMinutes',
      duration,
    );
    expect(result).toHaveProperty(
      'windows.0.current.observedMinutes',
      duration,
    );
    expect(result).toHaveProperty(
      'windows.1.current.possibleMinutes',
      overnight,
    );
    expect(result).toHaveProperty(
      'windows.1.current.observedMinutes',
      overnight,
    );
    expect(result).toHaveProperty('windows.0.current.quality', 'short');
    expect(result).not.toHaveProperty('windows.0.changePercentagePoints');
  },
);

it('rejects incomplete and future days, invalid dates and periods longer than 31 days before any API call', async () => {
  const {read, glucose, treatments} = fixture();
  for (const invalid of [
    {endDate: '2026-12-15'},
    {endDate: '2026-12-16'},
    {startDate: '2026-11-31'},
    {startDate: '2026-11-13'},
    {endDate: '2026-12-07'},
  ]) {
    await expect(read({...request, ...invalid}, signal)).rejects.toThrow();
  }
  expect(glucose).not.toHaveBeenCalled();
  expect(treatments).not.toHaveBeenCalled();
});
