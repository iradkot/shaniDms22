import {
  computeOracleInsights,
  computeOracleInsightsProgressive,
  type OracleComputeProgress,
} from 'app/services/oracle/oracleMatching';
import type {OracleInsights} from 'app/services/oracle/oracleTypes';
import type {BgSample} from 'app/types/day_bgs.types';

const minute = 60_000;
const past = Date.parse('2026-08-01T12:00:00Z');
const now = past + 1440 * minute;
const sample = (date: number, sgv = 120) => ({date, sgv} as BgSample);
const history = Array.from({length: 85}, (_, i) =>
  sample(past + (i * 5 - 120) * minute),
);
const recentBg = [-15, -10, -5, 0].map(t => sample(now + t * minute));
const input = {
  anchor: sample(now),
  history,
  recentBg,
  treatments: [
    {ts: past + 5 * minute, carbs: 21, insulinBasis: 'none' as const},
    {
      ts: past - 10 * minute,
      endTs: past + 10 * minute,
      insulin: 2,
      insulinBasis: 'recorded-bolus' as const,
    },
  ],
  deviceStatus: [
    {ts: now, iob: 1, cob: 10},
    {ts: past, iob: 4, cob: 10},
  ],
};

describe('Oracle matching parity', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([true, false])(
    'shares criteria, traces, treatment windows and strategies with load matching %s',
    async includeLoadInMatching => {
      const params = {...input, includeLoadInMatching, slopePointCount: 5};
      const direct = computeOracleInsights(params);
      const result = await computeOracleInsightsProgressive(params);
      expect(result).toEqual(direct);
      expect(result.matchCount).toBeGreaterThan(0);
      expect(result.anchorIob).toBe(1);
      expect(result.medianSeries[0]).toEqual({tMin: 0, sgv: 120});
      expect(result.strategies.length).toBeGreaterThan(0);
      const match = result.matches.find(item => item.anchorTs === past);
      if (includeLoadInMatching) {
        expect(match).toBeUndefined();
      } else {
        expect(match?.actions30m).toEqual({insulin: 1, carbs: 21});
      }
    },
  );

  it('uses validated cache rows when the recent window is empty', async () => {
    const params = {
      ...input,
      history: [
        sample(now + 5 * minute),
        sample(now, 151),
        ...[...history].reverse(),
        null,
        sample(now - minute, NaN),
        sample(now - 5 * minute, 117),
        sample(now - 5 * minute, 118),
      ] as BgSample[],
      recentBg: [],
    };
    const result = computeOracleInsights(params);
    expect(result.currentSeries).toEqual([
      {tMin: -5, sgv: 118},
      {tMin: 0, sgv: 120},
    ]);
    expect(await computeOracleInsightsProgressive(params)).toEqual(result);
    expect(params.history[0]?.date).toBe(now + 5 * minute);
  });

  it('yields even for rejected candidates, honors cancellation and throttles partial updates', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const progress: OracleComputeProgress[] = [];
    const partials: OracleInsights[] = [];
    let cancel = false;
    const result = await computeOracleInsightsProgressive(
      {...input, history: history.map(item => sample(item.date, 250))},
      {
        chunkSize: 50,
        partialThrottleMs: 300,
        onProgress: event => {
          progress.push(event);
          if (event.scanned === 50) cancel = true;
        },
        shouldAbort: () => cancel,
        onPartialInsights: insights => partials.push(insights),
      },
    );
    expect(progress.map(event => event.scanned)).toEqual([0, 50, 50, 50]);
    expect(progress[3]).toMatchObject({
      total: 85,
      stage: 'finalizing',
      matchCount: 0,
      percent: 50 / 85,
    });
    expect(partials).toHaveLength(2);
    expect(partials[1]).toBe(result);
  });

  it('keeps partial arrays stable and finalizes only matches scanned before abort', async () => {
    let clock = 1_000;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const partials: OracleInsights[] = [];
    const result = await computeOracleInsightsProgressive(input, {
      chunkSize: 50,
      onProgress: event => {
        if (event.scanned === 50) clock = 1_500;
      },
      shouldAbort: () => partials.length > 1,
      onPartialInsights: insights => partials.push(insights),
    });
    expect(partials[0]?.matches).toHaveLength(0);
    expect(partials[1]?.matches).toEqual(result.matches);
    expect(partials[1]?.medianSeries).toEqual([]);
    expect(partials[1]?.strategies).toEqual([]);
    expect(result.matchCount).toBeGreaterThan(0);
    expect(result.matches.every(m => m.anchorTs >= history[35]!.date)).toBe(
      true,
    );
    expect(result.medianSeries.length).toBeGreaterThan(0);
    expect(partials[2]).toBe(result);
  });
});
