import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {
  buildDailyOverview,
  createDailySummaryCache,
  getLocalDayPeriod,
  type DailyOverviewDataSource,
  type DailyOverviewSourceSnapshot,
  type DailySummaryStorage,
} from 'app/modules/dailyOverview';
import {DEFAULT_GLUCOSE_RANGE_THRESHOLDS as thresholds} from 'app/modules/settings/glucoseRanges';
import {DEFAULT_DAILY_CGM_INTERVAL_MS as interval} from 'app/modules/trends';
import {DailyOverviewModuleView} from 'app/product/dailyOverview';

const now = () => new Date(2026, 11, 13, 12).getTime();
const period = getLocalDayPeriod(now());
const snapshot = (valueMgDl: number): DailyOverviewSourceSnapshot => ({
  glucoseSamples: [
    {timestampMs: period.startMs, valueMgDl},
    {timestampMs: period.startMs + interval, valueMgDl},
  ],
  glucoseFreshness: {kind: 'fresh', fetchedAtMs: now()},
  insulinSummary: {quality: 'available', basalUnits: 7, bolusUnits: 1},
});
const cached = buildDailyOverview({
  period,
  thresholds,
  expectedSampleIntervalMs: interval,
  source: snapshot(115),
  asOfMs: now() - interval,
});
const pending = <T,>() => {
  let resolve!: (data: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return {promise, resolve};
};
const storage = (): DailySummaryStorage => {
  let raw: string | null = null;
  return {
    scopeKey: 'source',
    productUserId: 'user',
    isCurrent: () => true,
    read: async () => raw,
    write: async data => {
      raw = data;
    },
  };
};
let tree: renderer.ReactTestRenderer;
const view = (
  source: DailyOverviewDataSource,
  max = thresholds.targetMaxMgDl,
) => (
  <DailyOverviewModuleView
    dataSource={source}
    locale="he"
    now={now}
    thresholds={{...thresholds, targetMaxMgDl: max}}
  />
);
const find = (id: string) =>
  tree.root.findAllByProps({testID: 'daily-overview-' + id})[0];
const mean = () => find('mean')?.props.children;
afterEach(() => act(() => tree.unmount()));

it('restores a summary before a slow fetch, keeps it on failure and retries in place', async () => {
  const store = storage();
  await createDailySummaryCache(store).save(cached, interval, now() - interval);
  const request = pending<DailyOverviewSourceSnapshot>();
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(request.promise);
  const source = {
    summaryCache: createDailySummaryCache(store),
    loadDailyOverview: load,
  };
  await act(async () => {
    tree = renderer.create(view(source));
  });
  expect(mean()).toBe('115');
  expect(find('refresh-failed')).toBeDefined();
  expect(find('updated')).toBeUndefined();
  const card = find('card-insulin');
  act(() => find('retry')!.props.onPress());
  expect(find('refreshing')).toBeDefined();
  expect(mean()).toBe('115');
  expect(find('placeholders')).toBeUndefined();
  await act(async () => request.resolve(snapshot(132)));
  expect(find('refreshing')).toBeUndefined();
  expect(find('card-insulin')).toBe(card);
  expect(mean()).toBe('132');
});
it('never lets a late disk read replace the live result, even on the next visit', async () => {
  const store = storage();
  await createDailySummaryCache(store).save(cached, interval, now() - interval);
  const read = pending<string | null>();
  const old = await store.read();
  const summaryCache = createDailySummaryCache({
    ...store,
    read: () => read.promise,
  });
  const source = {summaryCache, loadDailyOverview: async () => snapshot(148)};
  await act(async () => {
    tree = renderer.create(view(source));
  });
  expect(mean()).toBe('148');
  await act(async () => read.resolve(old));
  expect(mean()).toBe('148');
  expect(
    summaryCache.peek({
      period,
      asOfMs: now(),
      thresholds,
      expectedSampleIntervalMs: interval,
    })?.meanGlucoseMgDl,
  ).toBe(148);
});
it('hides all old values immediately when the source or personal range changes', async () => {
  const cache = createDailySummaryCache();
  await cache.save(cached, interval, now() - interval);
  const request = pending<DailyOverviewSourceSnapshot>();
  const source = {
    summaryCache: cache,
    loadDailyOverview: () => request.promise,
  };
  act(() => {
    tree = renderer.create(view(source));
  });
  expect(mean()).toBe('115');
  act(() => tree.update(view(source, 140)));
  expect(mean()).toBeUndefined();
  expect(find('placeholders')).toBeDefined();
  const other = pending<DailyOverviewSourceSnapshot>();
  act(() => tree.update(view({loadDailyOverview: () => other.promise})));
  await act(async () => request.resolve(snapshot(136)));
  expect(mean()).toBeUndefined();
  await act(async () => other.resolve(snapshot(96)));
  expect(mean()).toBe('96');
});

it('applies both rapid previous presses even when React batches them', async () => {
  const loadDailyOverview = jest.fn(async () => snapshot(110));
  await act(async () => {
    tree = renderer.create(view({loadDailyOverview}));
  });
  const previous = find('previous')!.props.onPress;
  await act(async () => {
    previous();
    previous();
  });
  expect(loadDailyOverview).toHaveBeenLastCalledWith(
    getLocalDayPeriod(new Date(2026, 11, 11).getTime()),
    {asOfMs: now()},
  );
});

it.each(['disk-first', 'network-first'])(
  'retains the saved insulin and retry action on glucose-only offline fallback (%s)',
  async order => {
    const store = storage();
    await createDailySummaryCache(store).save(
      cached,
      interval,
      now() - interval,
    );
    const read = pending<string | null>();
    const raw = await store.read();
    const summaryCache = createDailySummaryCache({
      ...store,
      read: () => read.promise,
    });
    const network = pending<DailyOverviewSourceSnapshot>();
    const source = {summaryCache, loadDailyOverview: () => network.promise};
    act(() => {
      tree = renderer.create(view(source));
    });
    const fromDisk = () => act(async () => read.resolve(raw));
    const fromNetwork = () =>
      act(async () =>
        network.resolve({
          ...snapshot(160),
          glucoseFreshness: {kind: 'stale', fetchedAtMs: now() - interval * 2},
          insulinSummary: {quality: 'unavailable'},
        }),
      );
    if (order === 'disk-first') {
      await fromDisk();
      expect(mean()).toBe('115');
      await fromNetwork();
    } else {
      await fromNetwork();
      expect(mean()).toBe('160');
      await fromDisk();
    }
    expect(mean()).toBe('115');
    expect(find('insulin-total')?.props.children).toBe('8 U');
    expect(find('retry')).toBeDefined();
  },
);
