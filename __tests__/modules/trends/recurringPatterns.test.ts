import {
  buildOvernightPattern,
  buildRecurringPatterns,
  detectGlucoseEpisodes,
  type TrendsGlucoseSample,
} from 'app/modules/trends';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const INTERVAL = 5 * MINUTE;
const OFFSET = 180;
/** Local midnight, Sunday 6 September 2026 at UTC+3. */
const START = Date.UTC(2026, 8, 6) - OFFSET * MINUTE;

const readings = (
  days: number,
  value: (day: number, minute: number) => number | undefined,
): TrendsGlucoseSample[] => {
  const result: TrendsGlucoseSample[] = [];
  for (let index = 0; index < (days * DAY) / INTERVAL; index += 1) {
    const day = Math.floor(index / 288);
    const valueMgDl = value(day, (index % 288) * 5);
    if (valueMgDl !== undefined) {
      result.push({timestampMs: START + index * INTERVAL, valueMgDl});
    }
  }
  return result;
};
const input = (days: number, samples: readonly TrendsGlucoseSample[]) => ({
  period: {startMs: START, endMs: START + days * DAY},
  expectedSampleIntervalMs: INTERVAL,
  timeZoneOffsetMinutes: OFFSET,
  samples,
});
const patterns = (
  days: number,
  value: (day: number, minute: number) => number | undefined,
) => buildRecurringPatterns(input(days, readings(days, value)));
const between = (minute: number, from: number, length: number) =>
  minute >= from && minute < from + length;
const series = (values: readonly (number | undefined)[]) =>
  values.flatMap((valueMgDl, index) =>
    valueMgDl === undefined
      ? []
      : [{timestampMs: START + index * INTERVAL, valueMgDl}],
  );
const detect = (
  values: readonly (number | undefined)[],
  kind: 'low' | 'high' = 'low',
  level: 1 | 2 = 1,
) =>
  detectGlucoseEpisodes({
    samples: series(values),
    expectedSampleIntervalMs: INTERVAL,
    kind,
    level,
  });

describe('glucose episodes', () => {
  it('counts one 40-minute low as one episode', () => {
    const episodes = detect([100, ...Array(8).fill(62), 90, 95, 100, 100]);
    expect(episodes).toEqual([
      {
        kind: 'low',
        startMs: START + INTERVAL,
        endMs: START + 9 * INTERVAL,
        startObserved: true,
        extremeMgDl: 62,
      },
    ]);
  });

  it('needs 15 minutes to begin and 15 minutes of recovery to end', () => {
    expect(detect([100, 65, 65, 100, 100, 100])).toHaveLength(0);
    expect(detect([100, 65, 65, 65, 100, 100, 100])).toHaveLength(1);
    expect(detect([65, 65, 65, 72, 72, 65, 65, 65, 90, 90, 90])).toHaveLength(
      1,
    );
    expect(
      detect([65, 65, 65, 72, 72, 72, 65, 65, 65, 90, 90, 90]),
    ).toHaveLength(2);
  });

  it('treats 70 and 180 as in range and detects level 2 separately', () => {
    expect(detect([70, 70, 70, 70])).toHaveLength(0);
    expect(detect([180, 180, 180, 180], 'high')).toHaveLength(0);
    expect(detect([181, 181, 181, 181], 'high')).toHaveLength(1);
    expect(detect([60, 54, 54, 54, 60], 'low', 2)).toHaveLength(0);
    // Still below 70 between the dips: one level 2 episode.
    expect(
      detect([53, 53, 53, 60, 60, 60, 60, 53, 53, 53], 'low', 2),
    ).toHaveLength(1);
  });

  it('tolerates timestamp jitter but not silence', () => {
    const jittered = [0, 298, 596, 897].map((seconds, index) => ({
      timestampMs: START + seconds * 1000,
      valueMgDl: index < 3 ? 60 : 100,
    }));
    expect(
      detectGlucoseEpisodes({
        samples: jittered,
        expectedSampleIntervalMs: INTERVAL,
        kind: 'low',
      }),
    ).toHaveLength(1);
    const gap = Array(10).fill(undefined);
    expect(detect([60, 60, ...gap, 60, 100])).toHaveLength(0);
    expect(detect([90, 60, 60, 60, ...gap, 60, 60, 60])).toEqual([
      expect.objectContaining({endMs: undefined, startObserved: true}),
      expect.objectContaining({startObserved: false}),
    ]);
  });
});

describe('recurring patterns', () => {
  it('flags only the 00:00-04:00 block for a 03:00 low on 5 of 14 nights', () => {
    const result = patterns(14, (day, minute) =>
      [0, 3, 5, 9, 12].includes(day) && between(minute, 180, 30) ? 60 : 110,
    );
    expect(
      result.blocks.filter(
        block => block.low.recurring || block.high.recurring,
      ),
    ).toEqual([
      {
        startHour: 0,
        endHour: 4,
        coveredDays: 14,
        status: 'ready',
        low: {episodeDays: 5, recurring: true},
        high: {episodeDays: 0, recurring: false},
      },
    ]);
    expect(result.lowEpisodes).toHaveLength(5);
    expect(result.lowEpisodesPerWeek).toBe(2.5);
  });

  it('does not flag lows on 2 nights, nor several lows on one night', () => {
    const two = patterns(14, (day, minute) =>
      day < 2 && between(minute, 180, 30) ? 60 : 110,
    );
    expect(two.blocks[0]!.low).toEqual({episodeDays: 2, recurring: false});
    const sameNight = patterns(14, (day, minute) =>
      day === 1 && minute < 240 && minute % 60 < 20 ? 60 : 110,
    );
    expect(sameNight.lowEpisodes).toHaveLength(4);
    expect(sameNight.blocks[0]!.low).toEqual({
      episodeDays: 1,
      recurring: false,
    });
  });

  it('applies both the 3-day and the 30% rule', () => {
    const lowOn = (lowDays: number, days: number) =>
      patterns(days, (day, minute) =>
        day < lowDays && between(minute, 180, 30) ? 60 : 110,
      ).blocks[0]!.low.recurring;
    expect(lowOn(3, 10)).toBe(true);
    expect(lowOn(3, 11)).toBe(false);
  });

  it('requires 7 days covered in the block itself', () => {
    const result = patterns(14, (day, minute) =>
      day >= 6 && minute < 240
        ? undefined
        : between(minute, 180, 30) || between(minute, 600, 30)
        ? 60
        : 110,
    );
    expect(result.blocks[0]).toMatchObject({
      coveredDays: 6,
      status: 'not-enough-data',
      low: {episodeDays: 6, recurring: false},
    });
    expect(result.blocks[2]).toMatchObject({
      coveredDays: 14,
      low: {recurring: true},
    });
  });

  it('includes 70 and 140 in the tight range', () => {
    const result = buildRecurringPatterns(
      input(1, series([69, 70, 100, 140, 141])),
    );
    expect(result.tightRangePercent).toBe(60);
    expect(result.lowEpisodesPerWeek).toBeUndefined();
    expect(
      buildRecurringPatterns(input(1, [])).tightRangePercent,
    ).toBeUndefined();
  });

  it('builds Sunday-first local cells and withholds sparse ones', () => {
    const result = patterns(14, (day, minute) => {
      if (day % 7 === 1 && between(minute, 360, 60)) {
        return day === 1 && minute < 385 ? 100 : undefined;
      }
      return day === 0 && between(minute, 180, 30)
        ? 60
        : day % 7 === 6 && between(minute, 1380, 60)
        ? 200
        : 110;
    });
    expect(result.weekdayHours).toHaveLength(7);
    expect(result.weekdayHours[0]![3]).toEqual({
      weekday: 0,
      hour: 3,
      sampleCount: 24,
      dayCount: 2,
      lowPercent: 25,
      highPercent: 0,
    });
    expect(result.weekdayHours[6]![23]!.highPercent).toBe(100);
    expect(result.weekdayHours[1]![6]).toMatchObject({
      sampleCount: 5,
      lowPercent: undefined,
      highPercent: undefined,
    });
  });

  it('reports highs within 3 hours after a low, from 3 low episodes', () => {
    const value = (lowDays: number) => (day: number, minute: number) =>
      day < lowDays && between(minute, 180, 30)
        ? 60
        : day < 2 && between(minute, 270, 30)
        ? 200 + day * 20
        : day === 2 && between(minute, 400, 30)
        ? 230
        : 110;
    expect(patterns(7, value(2)).highAfterLow).toEqual({
      status: 'not-enough-data',
      evaluatedLowEpisodes: 2,
    });
    // Day 2 rises after 190 minutes, outside the window.
    expect(patterns(7, value(3)).highAfterLow).toEqual({
      status: 'ready',
      evaluatedLowEpisodes: 3,
      followedByHigh: 2,
      medianPeakMgDl: 210,
    });
  });
});

describe('overnight pattern', () => {
  const overnight = (
    days: number,
    value: (day: number, minute: number) => number | undefined,
  ) => buildOvernightPattern(input(days, readings(days, value)));

  it('reports the median change and nights that rose by at least 20', () => {
    const rises = [0, 19, 20, 40, 60];
    expect(
      overnight(5, (day, minute) => (minute >= 360 ? 100 + rises[day]! : 100)),
    ).toMatchObject({
      status: 'ready',
      medianDeltaMgDl: 20,
      roseNights: 3,
      nights: {length: 5},
    });
  });

  it('excludes nights with a gap over 30 minutes or under 70% coverage', () => {
    const result = overnight(7, (day, minute) =>
      (day === 0 && between(minute, 300, 35)) ||
      (day === 1 && between(minute, 180, 240) && minute % 10 === 0) ||
      (day === 2 && between(minute, 300, 25))
        ? undefined
        : 100,
    );
    expect(result.status).toBe('ready');
    expect(result.nights).toHaveLength(5);
    expect(result.nights[0]!.dayStartMs).toBe(START + 2 * DAY);
  });

  it('withholds the pattern under 5 nights', () => {
    const result = overnight(4, () => 100);
    expect(result.status).toBe('not-enough-data');
    expect(result.nights).toHaveLength(4);
  });
});
