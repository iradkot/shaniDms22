import {
  buildDailyOverview,
  getLocalDayPeriod,
  type DailyInsulinSourceSummary,
} from 'app/modules/dailyOverview';
import {isCachedDailyOverview} from 'app/modules/dailyOverview/domain/cachedOverview';
import {DEFAULT_DAILY_CGM_INTERVAL_MS} from 'app/modules/trends';

const period = getLocalDayPeriod(new Date(2026, 11, 13).getTime());
const {startMs, endMs} = period;
const insulin = {
  quality: 'available',
  basalUnits: 3.253,
  bolusUnits: 1,
} as const;
const saved = (
  asOfMs = endMs,
  insulinSummary: DailyInsulinSourceSummary = insulin,
) =>
  JSON.parse(
    JSON.stringify(
      buildDailyOverview({
        period,
        asOfMs,
        thresholds: {
          veryLowMaxMgDl: 54,
          targetMinMgDl: 70,
          targetMaxMgDl: 140,
          highMaxMgDl: 250,
        },
        expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
        source: {
          glucoseSamples: [
            {timestampMs: startMs - 60_000, valueMgDl: 90},
            {timestampMs: startMs + 60_000, valueMgDl: 110},
          ],
          glucoseFreshness: {kind: 'stale', fetchedAtMs: asOfMs},
          insulinSummary,
        },
      }),
    ),
  );

it('accepts complete, midnight and carry-in only snapshots, including partial basal estimates', () => {
  expect(isCachedDailyOverview(saved())).toBe(true);
  expect(isCachedDailyOverview(saved(startMs, {quality: 'unavailable'}))).toBe(
    true,
  );
  const partial = saved(startMs + 30_000, {
    quality: 'partial',
    basalCoveredMs: 0,
    basalCoveragePercent: 0,
    bolusUnits: 1,
    estimatedBasalUnits: 2,
    estimatedTotalUnits: 3,
  });
  expect(partial.validSampleCount).toBe(0);
  expect(partial.coveragePercent).toBe(100);
  expect(isCachedDailyOverview(partial)).toBe(true);
  partial.insulinSummary.estimatedTotalUnits = 4;
  expect(isCachedDailyOverview(partial)).toBe(false);
});

it('rejects invalid or incomplete cached fields without throwing', () => {
  const good = saved();
  expect(isCachedDailyOverview(null)).toBe(false);
  for (const invalid of [
    {period: null},
    {observedPeriod: {startMs, endMs: endMs + 1}},
    {isPartialDay: true},
    {thresholds: {...good.thresholds, targetMaxMgDl: 60}},
    {validSampleCount: -1},
    {meanGlucoseMgDl: null},
    {coefficientOfVariationPercent: '0'},
    {coveragePercent: 115},
    {coverageQuality: 'unknown'},
    {ranges: {...good.ranges, lowPercent: 90}},
    {glucoseFreshness: {kind: 'fresh'}},
    {insulinSummary: {...insulin, totalUnits: 1}},
    {insulinSummary: {quality: 'unavailable', basalUnits: 0}},
  ]) {
    expect(isCachedDailyOverview({...good, ...invalid})).toBe(false);
  }
});
