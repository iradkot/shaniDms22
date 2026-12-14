import React from 'react';
import {AppState, NativeModules, Platform} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {
  clearNightscoutInstance,
  configureNightscoutInstance,
  getNightscoutConfigurationRevision,
} from 'app/api/shaniNightscoutInstances';
import {buildCurrentDataSnapshot} from 'app/modules/currentData';
import {DEFAULT_GLUCOSE_RANGE_THRESHOLDS} from 'app/modules/settings';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from 'app/modules/workspaces';
import {
  buildIosWidgetSnapshot,
  widgetHistory,
} from 'app/platform/native/widgets/iosWidgetSnapshot';
import {useIosWidgetSnapshot} from 'app/platform/native/widgets/useIosWidgetSnapshot';

const MIN = 60_000;
const midnight = new Date(2026, 11, 14).getTime();
const now = midnight + 15 * MIN;
const ts = now - MIN;
const thresholds = {...DEFAULT_GLUCOSE_RANGE_THRESHOLDS, targetMaxMgDl: 140};
const owner = 'test-owner';
const baseUrl = 'https://example.invalid';
const freshness = {kind: 'fresh' as const, fetchedAtMs: now};
const status = {
  created_at: now,
  loop: {
    timestamp: ts,
    predicted: {startDate: ts, values: [124, 132, 145, 155]},
    iob: {iob: -0.2, timestamp: now - 3 * MIN},
    cob: {cob: 0, timestamp: now - 6 * MIN},
  },
};
const live = (stale = false) => {
  const currentData = buildCurrentDataSnapshot({
    observedAtMs: now,
    glucose: {
      freshness: stale ? {kind: 'stale', fetchedAtMs: now} : freshness,
      records: [{date: ts, sgv: 124, direction: 'DoubleUp'}],
    },
    deviceStatus: {freshness, records: [status]},
  });
  return {
    sourceBaseUrl: baseUrl,
    configurationRevision: getNightscoutConfigurationRevision(),
    enrichedBg: currentData.glucoseReading,
    deviceStatus: currentData.deviceStatus,
    currentData,
    predictions: [{sgv: 999}],
  };
};
const source = {
  glucoseFreshness: freshness,
  glucoseSamples: [
    {timestampMs: midnight, valueMgDl: 48},
    {timestampMs: midnight + 5 * MIN, valueMgDl: 140},
    {timestampMs: midnight + 10 * MIN, valueMgDl: 148},
  ],
  insulinSummary: {
    quality: 'partial' as const,
    basalCoveragePercent: 10,
    basalCoveredMs: 90_000,
    basalUnits: 0.1,
    bolusUnits: 0,
    estimatedBasalUnits: 0.8,
    estimatedTotalUnits: 0.8,
  },
};
const input = {
  now,
  locale: 'he' as const,
  thresholds,
  latest: live(),
  readFailed: false,
  history: widgetHistory([], source.glucoseSamples, now),
  today: {asOfMs: now, source},
  meals: [
    {
      mealStart: now - MIN,
      name: 'secret',
      notes: 'secret',
      mealCarbohydrates: {kind: 'meal_carbohydrates' as const, grams: 25},
    },
  ],
};

it('publishes only display values, elapsed ranges, labeled estimates and the two aligned Loop points', () => {
  const result = buildIosWidgetSnapshot(input);
  expect(result).toMatchObject({
    version: 1,
    locale: 'he',
    low: 70,
    high: 140,
    trend: '⇈',
    iob: {value: -0.2, ts: now - 3 * MIN},
    cob: {value: 0, ts: now - 6 * MIN},
    loop: {
      sourceMs: ts,
      glucoseMs: ts,
      points: [
        {ts: ts + 5 * MIN, sgv: 132},
        {ts: ts + 10 * MIN, sgv: 145},
      ],
    },
    daily: {
      startMs: midnight,
      asOfMs: now,
      lowPercent: 33.33,
      inRangePercent: 33.33,
      highPercent: 33.33,
      coveragePercent: 100,
      basal: 0.8,
      basalEstimated: true,
      basalPartial: false,
      bolus: 0,
    },
    meals: [{ts: now - MIN, carbs: 25}],
  });
  expect(JSON.stringify(result)).not.toMatch(
    /secret|example\.invalid|999|configurationRevision|deviceStatus/,
  );
});

it('does not borrow clocks, project past Loop points forward or present stale data as current', () => {
  const cached = buildIosWidgetSnapshot({...input, latest: live(true)});
  expect(cached.historyStale).toBe(true);
  expect(cached.trend).toBeUndefined();
  expect(cached.loop).toBeUndefined();
  const invalid = {
    ...status,
    loop: {...status.loop, predicted: {startDate: ts, values: [-1, 132, 145]}},
  };
  expect(
    buildIosWidgetSnapshot({
      ...input,
      latest: {...live(), deviceStatus: invalid},
    }).loop,
  ).toBeUndefined();
  const shifted = {
    ...status,
    loop: {
      ...status.loop,
      predicted: {...status.loop.predicted, startDate: ts - 2 * MIN},
    },
  };
  expect(
    buildIosWidgetSnapshot({
      ...input,
      latest: {...live(), deviceStatus: shifted},
    }).loop,
  ).toBeUndefined();
  expect(
    buildIosWidgetSnapshot({...input, now: ts + 5 * MIN}).loop,
  ).toBeUndefined();
  const aged = buildIosWidgetSnapshot({...input, now: now + 9 * MIN});
  expect(aged.cob).toBeUndefined();
  expect(aged.iob?.value).toBe(-0.2);
  expect(
    buildIosWidgetSnapshot({...input, now: now + 24 * 60 * MIN}).daily,
  ).toBeUndefined();
});

it('distinguishes pending data from deleting the last entry', () => {
  const pending = buildIosWidgetSnapshot({
    ...input,
    today: undefined,
    meals: undefined,
  });
  expect(pending.dailyPending).toBe(true);
  expect(pending.meals).toBeUndefined();
  const loaded = buildIosWidgetSnapshot({...input, meals: []});
  expect(loaded.dailyPending).toBe(false);
  expect(loaded.meals).toEqual([]);
});

it('keeps incomplete basal amounts separate from estimates and drops corrupt summaries', () => {
  const partial = {
    quality: 'partial' as const,
    basalUnits: 0.25,
    basalCoveredMs: MIN,
    basalCoveragePercent: 5,
  };
  const withBasal = (basalUnits: number) =>
    buildIosWidgetSnapshot({
      ...input,
      today: {
        asOfMs: now,
        source: {...source, insulinSummary: {...partial, basalUnits}},
      },
    });
  expect(withBasal(0.25).daily).toMatchObject({
    basal: 0.25,
    basalPartial: true,
    basalEstimated: false,
  });
  expect(withBasal(0.25).daily?.bolus).toBeUndefined();
  expect(withBasal(-1).daily).toBeUndefined();
  expect(withBasal(-1).history.at(-1)).toEqual({ts, sgv: 124});
});

it('preserves past readings across short reads while excluding invalid and future samples', () => {
  const data = widgetHistory(
    input.history,
    [
      {timestampMs: midnight, valueMgDl: 50},
      {timestampMs: now + 1, valueMgDl: 100},
      {timestampMs: now, valueMgDl: 1001},
      {timestampMs: now - 196 * MIN, valueMgDl: 95},
      {timestampMs: now - 182 * MIN, valueMgDl: 96},
    ],
    now,
  );
  expect(data).toEqual([
    {ts: now - 182 * MIN, sgv: 96},
    {ts: midnight, sgv: 50},
    ...input.history.slice(1),
  ]);
});

describe('iOS publication lifecycle', () => {
  const original = NativeModules.ShaniWidgets;
  const publishSnapshot = jest.fn();
  const hasWidgets = jest.fn();
  const loadDailyOverview = jest.fn();
  const loadGlucoseSamples = jest.fn();
  const daily = {loadDailyOverview};
  const trends = {loadGlucoseSamples};
  const identity = deriveWorkspaceIdentity(
    {firebaseUserId: owner, nightscoutBaseUrl: baseUrl},
    sha1WorkspaceIdentityDigest,
  );
  const getListSnapshot = jest.fn();
  const subscribe = jest.fn();
  const journal = {
    scope: identity.ok ? identity.value.scope : undefined,
    meals: {getListSnapshot, subscribe},
  } as unknown as NonNullable<
    Parameters<typeof useIosWidgetSnapshot>[0]['journal']
  >;
  const Host = () => {
    useIosWidgetSnapshot({
      owner,
      baseUrl,
      ready: true,
      locale: 'he',
      thresholds,
      daily,
      trends,
      journal,
      state: {snapshot: live(), isLoading: false, error: null},
    });
    return null;
  };
  let tree: renderer.ReactTestRenderer;
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    configureNightscoutInstance({baseUrl, ownerUserId: owner});
    NativeModules.ShaniWidgets = {hasWidgets, publishSnapshot};
    hasWidgets.mockReset().mockResolvedValue(true);
    publishSnapshot.mockReset();
    loadDailyOverview.mockReset().mockResolvedValue(source);
    loadGlucoseSamples
      .mockReset()
      .mockResolvedValue([{timestampMs: midnight - 90 * MIN, valueMgDl: 132}]);
    getListSnapshot.mockReset().mockReturnValue({items: []});
    subscribe.mockReset().mockReturnValue(() => undefined);
  });
  afterEach(() => {
    act(() => tree.unmount());
    NativeModules.ShaniWidgets = original;
    clearNightscoutInstance();
    jest.restoreAllMocks();
  });

  it('skips reads without widgets, loads on foreground, and republishes journal changes without refetching', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener').mockClear();
    hasWidgets.mockResolvedValueOnce(false);
    await act(async () => {
      tree = renderer.create(<Host />);
    });
    expect(loadDailyOverview).not.toHaveBeenCalled();
    expect(publishSnapshot).not.toHaveBeenCalled();
    const resume = listen.mock.calls.find(([event]) => event === 'change')![1];
    await act(async () => {
      resume('active');
    });
    expect(loadGlucoseSamples).toHaveBeenCalledWith({
      startMs: now - 195 * MIN,
      endMs: midnight,
    });
    expect(loadDailyOverview).toHaveBeenCalledTimes(1);
    const payload = () => JSON.parse(publishSnapshot.mock.calls.at(-1)![0]);
    expect(payload().history).toEqual([
      {ts: midnight - 90 * MIN, sgv: 132},
      ...input.history,
      {ts, sgv: 124},
    ]);
    expect(publishSnapshot.mock.calls.at(-1)![1]).toBe(
      getNightscoutConfigurationRevision(),
    );
    getListSnapshot.mockReturnValue({items: input.meals});
    act(() => {
      subscribe.mock.calls[0][0]();
    });
    expect(payload().meals).toEqual([{ts: now - MIN, carbs: 25}]);
    expect(loadDailyOverview).toHaveBeenCalledTimes(1);
    const count = publishSnapshot.mock.calls.length;
    await act(async () => {
      tree.update(<Host />);
    });
    expect(publishSnapshot).toHaveBeenCalledTimes(count);
  });

  it('does not write while backgrounded or after widgets are removed', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener').mockClear();
    await act(async () => {
      tree = renderer.create(<Host />);
    });
    const change = listen.mock.calls.find(([event]) => event === 'change')![1];
    publishSnapshot.mockClear();
    getListSnapshot.mockReturnValue({items: input.meals});
    await act(async () => {
      change('background');
      subscribe.mock.calls[0][0]();
    });
    hasWidgets.mockResolvedValueOnce(false);
    await act(async () => {
      change('active');
    });
    await act(async () => {
      tree.update(<Host />);
    });
    expect(publishSnapshot).not.toHaveBeenCalled();
    expect(loadDailyOverview).toHaveBeenCalledTimes(1);
  });

  it('discards a delayed daily response after disconnection', async () => {
    let finish!: (data: typeof source) => void;
    loadDailyOverview.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    await act(async () => {
      tree = renderer.create(<Host />);
    });
    const signal = loadDailyOverview.mock.calls[0][1].signal;
    await act(async () => {
      clearNightscoutInstance();
    });
    expect(signal.aborted).toBe(true);
    publishSnapshot.mockClear();
    await act(async () => {
      finish(source);
    });
    expect(publishSnapshot).not.toHaveBeenCalled();
  });
});
