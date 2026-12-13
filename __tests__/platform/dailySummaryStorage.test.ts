import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  configureNightscoutInstance,
  clearNightscoutInstance,
} from 'app/api/shaniNightscoutInstances';
import {
  buildDailyOverview,
  getLocalDayPeriod,
  type DailySummaryCache,
} from 'app/modules/dailyOverview';
import type {JournalWorkspace} from 'app/modules/journal';
import {belongsToAccount} from 'app/modules/privacy/localAccountCleanup';
import {DEFAULT_GLUCOSE_RANGE_THRESHOLDS} from 'app/modules/settings/glucoseRanges';
import {DEFAULT_DAILY_CGM_INTERVAL_MS} from 'app/modules/trends';
import {createNativeDailyOverviewDataSource} from 'app/platform/native/product/nativeDailyOverviewDataSource';
import {createBrowserNightscoutDataSources} from 'app/platform/web/nightscout/browserNightscoutDataSources';
import type {BrowserNightscoutClient} from 'app/platform/web/nightscout/browserNightscoutClient';
import {purgeAccountNightscoutCaches} from 'app/services/nightscoutAccountCleanup';
import {getActiveNightscoutCacheScope} from 'app/services/nightscoutCacheScope';

const asOfMs = new Date(2026, 11, 13, 11).getTime();
const query = {
  asOfMs,
  period: getLocalDayPeriod(asOfMs),
  expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
  thresholds: DEFAULT_GLUCOSE_RANGE_THRESHOLDS,
};
const day = buildDailyOverview({
  ...query,
  source: {
    glucoseFreshness: {kind: 'fresh', fetchedAtMs: asOfMs},
    glucoseSamples: [
      {timestampMs: query.period.startMs, valueMgDl: 90},
      {timestampMs: query.period.startMs + 300000, valueMgDl: 120},
    ],
    insulinSummary: {quality: 'available', basalUnits: 2, bolusUnits: 1},
  },
});
const save = (cache: DailySummaryCache) =>
  cache.save(day, query.expectedSampleIntervalMs, asOfMs);

const productUserId = 'daily-user';
const baseUrl = 'https://synthetic.invalid';

afterEach(async () => {
  clearNightscoutInstance();
  await AsyncStorage.clear();
});

it('restores native summaries after restart and uses the existing Nightscout account purge', async () => {
  const native = (ownerUserId = productUserId, url = baseUrl) => {
    configureNightscoutInstance({baseUrl: url, ownerUserId});
    return createNativeDailyOverviewDataSource({
      summaryOwner: {baseUrl: url, productUserId: ownerUserId},
      useE2EFixtures: false,
    }).summaryCache!;
  };
  const first = native();
  await save(first);
  expect(await native().restore(query)).toEqual(day);
  expect(await native('another-user').restore(query)).toBeUndefined();
  expect(first.peek(query)).toBeUndefined();
  expect(
    await native(productUserId, 'https://second.invalid').restore(query),
  ).toBeUndefined();
  await save(first);
  const keys = await AsyncStorage.getAllKeys();
  expect(keys).toHaveLength(1);
  const raw = await AsyncStorage.getItem(keys[0]!);
  expect([keys[0], raw].join('')).not.toMatch(/synthetic|glucoseSamples/);
  expect(belongsToAccount(keys[0]!, raw, productUserId)).toBe(true);
  const original = native();
  const source = getActiveNightscoutCacheScope()!;
  await purgeAccountNightscoutCaches([source.sourceIdentity]);
  expect(first.peek(query)).toBeUndefined();
  await save(original);
  expect(await AsyncStorage.getAllKeys()).toHaveLength(0);
});

it('keeps unconfigured and E2E sources out of the persisted native cache', () => {
  expect(createNativeDailyOverviewDataSource().summaryCache).toBeUndefined();
  expect(
    createNativeDailyOverviewDataSource({
      useE2EFixtures: true,
      summaryOwner: {productUserId, baseUrl},
    }).summaryCache,
  ).toBeUndefined();
});

it('isolates browser summaries by account, workspace and source and respects deletion', async () => {
  const records = new Map<string, string>();
  const store = {
    getItem: async (key: string) => records.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      records.set(key, value);
    },
  };
  let active = true;
  const assertCurrentSource = jest.fn();
  const browser = (
    owner = productUserId,
    workspaceId = 'one',
    sourceId = 'first',
  ) =>
    createBrowserNightscoutDataSources({
      sourceId,
      locale: 'he',
      journal: {
        scope: {
          productUserId: owner,
          workspaceId,
          nightscoutSourceId: sourceId,
        },
      } as unknown as JournalWorkspace,
      client: {assertCurrentSource} as unknown as BrowserNightscoutClient,
      summaryStorage: {
        store,
        assertCurrent: () => {
          if (!active) {
            throw new Error('signed out');
          }
        },
      },
    }).dailyOverview.summaryCache!;
  const first = browser();
  await save(first);
  expect(await browser().restore(query)).toEqual(day);
  expect(await browser('other').restore(query)).toBeUndefined();
  expect(await browser(productUserId, 'two').restore(query)).toBeUndefined();
  expect(
    await browser(productUserId, 'one', 'second').restore(query),
  ).toBeUndefined();
  expect(assertCurrentSource).toHaveBeenCalled();
  active = false;
  expect(first.peek(query)).toBeUndefined();
  active = true;
  records.set('privacy.deletion.pending:' + productUserId, 'requested');
  expect(await browser().restore(query)).toBeUndefined();
  const before = Array.from(records);
  await save(browser(productUserId, 'two'));
  expect(Array.from(records)).toEqual(before);
});
