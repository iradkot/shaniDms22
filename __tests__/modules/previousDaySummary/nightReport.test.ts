import {
  buildNightReport,
  buildPreviousDaySummary,
  getPreviousDaySummaryWindow,
} from 'app/modules/previousDaySummary';

const MINUTE = 60_000;
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const nominalPeriod = {
  startMs: new Date(2026, 6, 29, 22).getTime(),
  endMs: new Date(2026, 6, 30, 6).getTime(),
};
const at = (hour: number, minute = 0): number =>
  new Date(2026, 6, hour >= 22 ? 29 : 30, hour, minute).getTime();
const readings = (value: (ms: number) => number | undefined) =>
  Array.from({length: 96}, (_, index) => {
    const timestampMs = nominalPeriod.startMs + index * 5 * MINUTE;
    const valueMgDl = value(timestampMs);
    return valueMgDl === undefined ? [] : [{timestampMs, valueMgDl}];
  }).flat();
const report = (samples: ReturnType<typeof readings>, period = nominalPeriod) =>
  buildNightReport({
    nominalPeriod,
    period,
    samples,
    thresholds,
    expectedSampleIntervalMs: 5 * MINUTE,
  });

describe('Night report', () => {
  it('describes a 02:00 low and a 40 mg/dL early morning rise', () => {
    const samples = readings(ms => {
      if (ms === nominalPeriod.startMs) {
        return 142;
      }
      if (ms >= at(2) && ms < at(2, 25)) {
        return ms === at(2, 10) ? 58 : 64;
      }
      return ms >= at(5, 30) ? 150 : ms >= at(3) ? 110 : 120;
    });
    expect(report(samples)).toMatchObject({
      status: 'available',
      coveragePercent: 100,
      startReading: {timestampMs: at(22), valueMgDl: 142},
      ranges: {lowPercent: 5.21, targetPercent: 94.79},
      lowEpisodes: [
        {
          startMs: at(2),
          endMs: at(2, 25),
          durationMinutes: 25,
          lowestMgDl: 58,
        },
      ],
      lowest: {timestampMs: at(2, 10), valueMgDl: 58},
      morningRise: {
        riseMgDl: 40,
        lowestMgDl: 110,
        lowestAtMs: at(3),
        morningMedianMgDl: 150,
      },
    });
  });

  it('needs 15 consecutive minutes and does not join lows across a gap', () => {
    const tenMinutes = readings(ms =>
      ms >= at(1) && ms < at(1, 10) ? 60 : 120,
    );
    expect(report(tenMinutes)).toMatchObject({lowEpisodes: []});
    const acrossGap = readings(ms => {
      if (ms > at(1, 5) && ms < at(1, 40)) {
        return undefined;
      }
      return ms >= at(1) && ms < at(1, 50) ? 60 : 120;
    });
    expect(report(acrossGap)).toMatchObject({lowEpisodes: []});
  });

  it('is unavailable under 70% coverage', () => {
    const sparse = readings(ms => (ms < at(3) ? 60 : undefined));
    expect(report(sparse)).toMatchObject({
      status: 'unavailable',
      reason: 'not-enough-data',
    });
  });

  it('shows an unfinished night as in progress without findings', () => {
    const result = report(
      readings(ms => (ms < at(2) ? 60 : undefined)),
      {...nominalPeriod, endMs: at(2)},
    );
    expect(result.status).toBe('in-progress');
    expect(result).not.toHaveProperty('lowEpisodes');
  });

  it('omits the morning rise when the last half hour has no readings', () => {
    expect(
      report(readings(ms => (ms < at(5, 30) ? 120 : undefined))),
    ).toMatchObject({status: 'available', morningRise: undefined});
  });
});

describe('Steady segment insight', () => {
  const window = getPreviousDaySummaryWindow({
    anchorDayStartMs: new Date(2026, 6, 29).getTime(),
    nowMs: new Date(2026, 6, 30, 10).getTime(),
  });
  const insights = (value: (ms: number) => number | undefined) =>
    buildPreviousDaySummary({
      window,
      thresholds,
      expectedSampleIntervalMs: 5 * MINUTE,
      source: {
        glucoseSamples: Array.from({length: 360}, (_, index) => {
          const timestampMs = window.period.startMs + index * 5 * MINUTE;
          const valueMgDl = value(timestampMs);
          return valueMgDl === undefined ? [] : [{timestampMs, valueMgDl}];
        }).flat(),
        insulinSummary: {quality: 'unavailable'},
        events: [],
      },
    }).insights;

  it('comes first when the night stayed in range, before the low observation', () => {
    const result = insights(ms =>
      ms >= nominalPeriod.startMs ? 120 : ms % (50 * MINUTE) === 0 ? 65 : 200,
    );
    expect(result[0]).toEqual({
      kind: 'steady-segment-observation',
      segment: 'closing-night',
      targetPercent: 100,
      coveragePercent: 100,
    });
    expect(result).toContainEqual(
      expect.objectContaining({kind: 'segment-low-observation'}),
    );
  });

  it.each([
    ['a low reading', (ms: number) => (ms % (120 * MINUTE) === 0 ? 65 : 120)],
    [
      'under 90% in range',
      (ms: number) => (ms % (25 * MINUTE) === 0 ? 200 : 120),
    ],
    [
      'low coverage',
      (ms: number) => (ms % (10 * MINUTE) === 0 ? 120 : undefined),
    ],
  ])('is absent with %s', (_, value) => {
    expect(insights(value)).not.toContainEqual(
      expect.objectContaining({kind: 'steady-segment-observation'}),
    );
  });
});
