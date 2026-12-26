import {formatISO} from 'date-fns';
import {createChatData} from '../../src/services/personalChat/data';

const date = '2026-12-12';
const request = {kind: 'events' as const, startDate: date, endDate: date};
const signal = new AbortController().signal;
const at = (minute: number) => +new Date(2026, 11, 12, 0, minute);
const now = at(1500);
const reading = (minute: number, sgv: number) => ({date: at(minute), sgv});
const bolus = (minute: number) => ({
  date: at(minute),
  eventType: 'Meal Bolus',
  deliveredUnits: 2,
});
const range = <T>(records: T[], fetchedAtMs = now) => ({
  records,
  freshness: {kind: 'fresh' as const, fetchedAtMs},
  complete: true,
});
function fixture(
  samples: ReturnType<typeof reading>[],
  records: Record<string, unknown>[],
  fetchedAtMs = now,
) {
  const glucose = jest.fn(async () => range(samples));
  const treatments = jest.fn(async () => range(records, fetchedAtMs));
  const read = createChatData({
    now: () => now,
    thresholds: {
      veryLowMaxMgDl: 60,
      targetMinMgDl: 80,
      targetMaxMgDl: 150,
      highMaxMgDl: 240,
    },
    glucose,
    treatments,
    profile: async () => undefined,
    assertCurrentSource: () => {},
  });
  return {read, glucose, treatments};
}

it('links a measured sample to the latest strictly earlier positive log of each kind, not to the hourly minimum', async () => {
  const {read, glucose, treatments} = fixture(
    [
      reading(1325, 42),
      reading(1315, 70),
      reading(1315, 41),
      reading(1318, 10),
      reading(1320, 68),
      reading(1330, 77),
    ],
    [
      {...bolus(1270), carbs: 10, _id: 'private'},
      {...bolus(1300), notes: 'private', duration: 30},
      {date: at(1290), carbs: 30},
      {...bolus(1310), carbs: 20, deleted: true},
      {...bolus(1315), deliveredUnits: 0, carbs: 0},
      {...bolus(1320), carbs: 25},
      {...bolus(1322), carbs: 10},
    ],
  );
  const result = await read(request, signal);
  expect(result).toHaveProperty('days.0.lowReadings.examples', [
    {
      at: formatISO(at(1320)),
      mgDl: 68,
      previousReading: 'at-or-above-70',
      logs: 'available',
      lastBolusStart: {at: formatISO(at(1300)), minutesBefore: 20},
      lastCarbEntry: {at: formatISO(at(1290)), minutesBefore: 30},
    },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/_id|private|notes/);
  expect(glucose).toHaveBeenCalledTimes(1);
  expect(treatments).toHaveBeenCalledTimes(1);
  await expect(
    read({...request, kind: 'summary'}, signal),
  ).resolves.not.toHaveProperty('days.0.lowReadings');
});

it('distinguishes a clipped local day, a CGM gap, and a low already present in a preceding comparison band', async () => {
  const {read} = fixture(
    [
      reading(-3, 45),
      reading(2, 60),
      reading(355, 57),
      reading(360, 54),
      reading(1440, 40),
    ],
    [bolus(-5), bolus(174), {date: at(175), carbs: 10}],
  );
  const result = await read(request, signal);
  expect(result).toHaveProperty('days.0.lowReadings.quality', 'low');
  expect(result).toHaveProperty('days.0.lowReadings.examples', [
    {
      at: formatISO(at(2)),
      mgDl: 60,
      previousReading: 'day-boundary',
      dayBoundary: true,
      logs: 'available',
    },
    {
      at: formatISO(at(355)),
      mgDl: 57,
      previousReading: 'gap',
      logs: 'available',
      lastCarbEntry: {at: formatISO(at(175)), minutesBefore: 180},
    },
    {
      at: formatISO(at(360)),
      mgDl: 54,
      previousReading: 'below-70',
      logs: 'available',
    },
  ]);
});

it('preserves missing versus partial evidence without claiming a meal or a bolus', async () => {
  const {read, treatments, glucose} = fixture(
    [reading(900, 52)],
    [{...bolus(840), mutable: true, carbs: 25}, bolus(895)],
    at(890),
  );
  const result = await read(request, signal);
  expect(result).toHaveProperty('days.0.lowReadings.examples.0', {
    at: formatISO(at(900)),
    mgDl: 52,
    previousReading: 'gap',
    logs: 'partial',
  });
  treatments.mockRejectedValueOnce(new Error('private'));
  await expect(read(request, signal)).resolves.toHaveProperty(
    'days.0.lowReadings.examples.0.logs',
    'unavailable',
  );
  glucose.mockRejectedValueOnce(new Error('private'));
  await expect(read(request, signal)).resolves.toHaveProperty(
    'days.0.lowReadings.quality',
    'unavailable',
  );
  glucose.mockResolvedValueOnce(range([]));
  await expect(read(request, signal)).resolves.toMatchObject({
    days: [{lowReadings: {quality: 'no-data', examples: []}}],
  });
});

it('bounds examples, retains late windows and uses events beyond the displayed list', async () => {
  const {read} = fixture(
    Array.from({length: 288}, (_, i) => reading(i * 5, i % 2 ? 103 : 64)),
    Array.from({length: 100}, (_, i) => ({...bolus(i * 14), carbs: 20})),
  );
  const result = await read(request, signal);
  expect(result).toHaveProperty('days.0.lowReadings.quality', 'adequate');
  expect(result).toHaveProperty('days.0.lowReadings.truncated', true);
  expect(result).toHaveProperty('days.0.eventsTruncated', true);
  expect(result).toHaveProperty('days.0.lowReadings.examples.length', 8);
  expect(result).toHaveProperty(
    'days.0.lowReadings.examples.7.lastBolusStart',
    {at: formatISO(at(1316)), minutesBefore: 4},
  );
  expect(JSON.stringify(result).length).toBeLessThan(16000);
});
