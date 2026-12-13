import {
  buildDailyOverview,
  createDailySummaryCache,
  getLocalDayPeriod,
  moveLocalDay,
  type DailySummaryQuery,
  type DailySummaryStorage,
} from 'app/modules/dailyOverview';
import {DEFAULT_GLUCOSE_RANGE_THRESHOLDS as thresholds} from 'app/modules/settings/glucoseRanges';
import {DEFAULT_DAILY_CGM_INTERVAL_MS as interval} from 'app/modules/trends';

const asOfMs = new Date(2026, 11, 13, 15).getTime();
const query: DailySummaryQuery = {
  thresholds,
  period: getLocalDayPeriod(asOfMs),
  asOfMs,
  expectedSampleIntervalMs: interval,
};
const buildDay = (q = query, valueMgDl = 116) =>
  buildDailyOverview({
    ...q,
    source: {
      glucoseSamples: [
        {valueMgDl, timestampMs: q.period.startMs},
        {valueMgDl, timestampMs: q.period.startMs + interval},
      ],
      glucoseFreshness: {kind: 'fresh', fetchedAtMs: q.asOfMs},
      insulinSummary: {quality: 'available', basalUnits: 1.5, bolusUnits: 1},
    },
  });
const memory = () => {
  let raw: string | null = null;
  return {
    scopeKey: 'test-source',
    productUserId: 'test-user',
    isCurrent: () => true,
    read: jest.fn(async () => raw),
    write: jest.fn(async (serialized: string) => {
      raw = serialized;
    }),
  } satisfies DailySummaryStorage;
};

it('only reuses matching periods, cadence, thresholds and cutoffs, including after midnight', async () => {
  const store = memory();
  const cache = createDailySummaryCache(store);
  await cache.save(buildDay(), interval, asOfMs);
  const restored = createDailySummaryCache(store);
  expect((await restored.restore(query))?.meanGlucoseMgDl).toBe(116);
  expect(
    restored.peek({...query, thresholds: {...thresholds, targetMaxMgDl: 140}}),
  ).toBeUndefined();
  expect(
    restored.peek({...query, expectedSampleIntervalMs: 60000}),
  ).toBeUndefined();
  expect(restored.peek({...query, asOfMs: asOfMs - 1})).toBeUndefined();
  expect(restored.peek({...query, asOfMs: query.period.endMs})).toBeUndefined();
  expect(
    restored.peek({
      ...query,
      period: {...query.period, endMs: query.period.endMs - 3600000},
    }),
  ).toBeUndefined();
  expect(store.read).toHaveBeenCalledTimes(2);
});

it('bounds memory, prunes old days on disk and hydrates adjacent days in one read', async () => {
  const store = memory();
  const cache = createDailySummaryCache(store);
  const day = (n: number) => ({
    ...query,
    period: getLocalDayPeriod(moveLocalDay(query.period.startMs, -n)),
  });
  for (let n = 20; n >= 0; --n) {
    await cache.save(buildDay(day(n)), interval, asOfMs);
  }
  expect(cache.peek(day(13))).toBeDefined();
  expect(cache.peek(day(14))).toBeUndefined();
  const raw = await store.read();
  expect(JSON.parse(raw!).days).toHaveLength(14);
  expect(raw).not.toMatch(/glucoseSamples|treatments/);
  store.read.mockClear();
  const reopened = createDailySummaryCache(store);
  await reopened.restore(query);
  expect(reopened.peek(day(1))).toBeDefined();
  expect(reopened.peek(day(13))).toBeDefined();
  expect(store.read).toHaveBeenCalledTimes(1);
  expect(
    await createDailySummaryCache(store).restore({
      ...day(1),
      asOfMs: moveLocalDay(asOfMs, 16),
    }),
  ).toBeUndefined();
});

it('rejects an older save, a stale response and data from a different owner or source', async () => {
  const store = memory();
  const cache = createDailySummaryCache(store);
  await cache.save(buildDay(), interval, asOfMs);
  const earlier = {...query, asOfMs: asOfMs - 1000};
  await cache.save(buildDay(earlier, 180), interval, earlier.asOfMs);
  await cache.save(
    {
      ...buildDay(query, 180),
      glucoseFreshness: {kind: 'stale', fetchedAtMs: asOfMs - 2000},
    },
    interval,
    asOfMs,
  );
  expect(cache.peek(query)?.meanGlucoseMgDl).toBe(116);
  expect(
    await createDailySummaryCache({...store, productUserId: 'another'}).restore(
      query,
    ),
  ).toBeUndefined();
  expect(
    await createDailySummaryCache({...store, scopeKey: 'another'}).restore(
      query,
    ),
  ).toBeUndefined();
});
it('keeps memory usable when persistence is corrupt or unavailable', async () => {
  const store = memory();
  store.read.mockResolvedValueOnce('{');
  store.write.mockRejectedValueOnce(new Error('full'));
  const cache = createDailySummaryCache(store);
  expect(await cache.restore(query)).toBeUndefined();
  await cache.save(buildDay(), interval, asOfMs);
  expect(cache.peek(query)?.meanGlucoseMgDl).toBe(116);
  await cache.save(buildDay(query, 141), interval, asOfMs);
  expect(
    (await createDailySummaryCache(store).restore(query))?.meanGlucoseMgDl,
  ).toBe(141);
});
