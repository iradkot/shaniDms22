import {
  CLINIC_REPORT_THRESHOLDS,
  buildClinicReport,
  clinicReportPeriod,
  type ClinicReportDays,
} from 'app/modules/clinicReport';
import type {LoopSettingChange} from 'app/modules/loopChanges';
import {
  buildTrendsOverview,
  type TrendsGlucoseSample,
} from 'app/modules/trends';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const OFFSET = 120;
const NOW = Date.UTC(2026, 4, 20, 12);

const fixture = (
  days: ClinicReportDays,
  value: (day: number, hour: number) => number | undefined,
) => {
  const period = clinicReportPeriod(NOW, days, OFFSET);
  const samples: TrendsGlucoseSample[] = [];
  for (let at = period.startMs; at < period.endMs; at += 5 * MINUTE_MS) {
    const elapsed = at - period.startMs;
    const valueMgDl = value(
      Math.floor(elapsed / DAY_MS),
      (elapsed % DAY_MS) / HOUR_MS,
    );
    if (valueMgDl !== undefined) {
      samples.push({timestampMs: at, valueMgDl});
    }
  }
  return {days, period, samples, timeZoneOffsetMinutes: OFFSET};
};

const patterned = (day: number, hour: number): number =>
  hour >= 1 && hour < 2 && day % 3 === 0
    ? day % 6 === 0
      ? 50
      : 62
    : hour >= 16 && hour < 18
      ? 210
      : hour >= 20 && hour < 21
        ? 260
        : 120;

const change = (id: string, changedAtMs: number): LoopSettingChange => ({
  id,
  changedAtMs,
  kind: 'basal',
  summary: 'Recorded change',
  source: {
    authority: 'observed',
    kind: 'nightscout-profile',
    label: 'Profile',
  },
});

describe('buildClinicReport', () => {
  it('covers whole local days that end at the latest local midnight', () => {
    const period = clinicReportPeriod(NOW, 14, OFFSET);
    expect(period.endMs).toBe(Date.UTC(2026, 4, 19, 22));
    expect(period.endMs - period.startMs).toBe(14 * DAY_MS);
    // 23:30 UTC on the 19th is already the 20th locally.
    expect(
      clinicReportPeriod(Date.UTC(2026, 4, 19, 23, 30), 14, OFFSET),
    ).toEqual(period);
  });

  it('builds the 30-day report from the shared Trends calculations', () => {
    const input = fixture(30, patterned);
    const report = buildClinicReport(input);
    const {gri, ...overview} = buildTrendsOverview({
      ...input,
      expectedSampleIntervalMs: 5 * MINUTE_MS,
      thresholds: CLINIC_REPORT_THRESHOLDS,
    });
    expect(gri).toBeDefined();
    expect(report.overview).toEqual(overview);
    expect(report.overview).not.toHaveProperty('gri');
    expect(report.lowCoverage).toBe(false);
    expect(report.overview.daysWithData).toBe(30);
    expect(report.overview.coveragePercent).toBe(100);
    expect(report.overview.ranges).toEqual({
      veryLowPercent: 0.69,
      lowPercent: 0.69,
      targetPercent: 86.11,
      highPercent: 8.33,
      veryHighPercent: 4.17,
    });
    expect(report.agp.buckets[17]!.medianMgDl).toBe(210);
    expect(report.lowBlocks).toEqual([
      {
        startHour: 0,
        endHour: 4,
        percent: 8.3,
        daysAffected: 10,
        daysWithReadings: 30,
      },
    ]);
    expect(report.highBlocks).toEqual([
      expect.objectContaining({startHour: 16, percent: 50, daysAffected: 30}),
      expect.objectContaining({startHour: 20, percent: 25, daysAffected: 30}),
    ]);
  });

  it('flags coverage under 70%, withholds GMI, and asks about the gaps first', () => {
    const report = buildClinicReport(
      fixture(14, (day, hour) => (day % 2 ? patterned(day, hour) : undefined)),
    );
    expect(report.overview.coveragePercent).toBe(50);
    expect(report.lowCoverage).toBe(true);
    expect(report.overview.gmiPercent).toBeUndefined();
    expect(report.questions[0]).toEqual({
      kind: 'data-gaps',
      coveragePercent: 50,
    });
  });

  it('chooses the same questions regardless of input order and caps them at three', () => {
    const input = fixture(14, patterned);
    const settingsChanges = [
      change('a', input.period.startMs + DAY_MS),
      change('b', input.period.startMs + 2 * DAY_MS),
      change('outside', input.period.endMs + 1),
    ];
    const first = buildClinicReport({...input, settingsChanges});
    const second = buildClinicReport({
      ...input,
      samples: [...input.samples].reverse(),
      settingsChanges: [...settingsChanges].reverse(),
    });
    expect(first.questions).toEqual(second.questions);
    expect(first.questions).toEqual([
      {
        kind: 'recurring-lows',
        block: expect.objectContaining({
          startHour: 0,
          daysAffected: 5,
          daysWithReadings: 14,
        }),
      },
      {
        kind: 'recurring-highs',
        block: expect.objectContaining({startHour: 16}),
      },
      {kind: 'settings-changes', count: 2},
    ]);
    expect(first.settingsChanges?.map(item => item.id)).toEqual(['b', 'a']);
  });

  it('does not call one isolated low, or a block with too few days, a pattern', () => {
    const once = buildClinicReport(
      fixture(14, (day, hour) => (day === 2 && hour < 1 ? 60 : 120)),
    );
    expect(once.lowBlocks).toHaveLength(1);
    expect(once.questions).toEqual([{kind: 'open-focus'}]);

    const thin = buildClinicReport(
      fixture(14, day => (day < 2 ? 60 : undefined)),
    );
    expect(thin.lowBlocks).toEqual([]);
  });

  it('handles no readings and distinguishes missing from empty settings history', () => {
    const input = fixture(90, () => undefined);
    const report = buildClinicReport(input);
    expect(report.overview.ranges).toBeUndefined();
    expect(report.lowCoverage).toBe(true);
    expect(report.questions).toEqual([]);
    expect(report.settingsChanges).toBeUndefined();
    expect(
      buildClinicReport({...input, settingsChanges: []}).settingsChanges,
    ).toEqual([]);
  });
});
