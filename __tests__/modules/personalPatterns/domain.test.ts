import {
  buildPersonalPatterns,
  isPatternStale,
  parsePersonalPattern,
  patternFactText,
  readPatternSamples,
  samePatternFingerprint,
  type PersonalPattern,
  type PersonalPatternKind,
} from 'app/modules/personalPatterns';
import type {TrendsGlucoseSample} from 'app/modules/trends';

const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const now = new Date(2026, 11, 15, 12).getTime();
const midnight = (daysAgo: number) =>
  new Date(2026, 11, 15 - daysAgo).getTime();
type Value = (input: {
  daysAgo: number;
  hour: number;
  minute: number;
  weekday: number;
}) => number | undefined;

const history = (days: number, value: Value): TrendsGlucoseSample[] => {
  const samples: TrendsGlucoseSample[] = [];
  for (let daysAgo = days; daysAgo >= 1; daysAgo -= 1) {
    for (
      let at = midnight(daysAgo);
      at < midnight(daysAgo - 1);
      at += 300_000
    ) {
      const date = new Date(at);
      const valueMgDl = value({
        daysAgo,
        hour: date.getHours(),
        minute: date.getMinutes(),
        weekday: date.getDay(),
      });
      if (valueMgDl !== undefined) {
        samples.push({timestampMs: at, valueMgDl});
      }
    }
  }
  return samples;
};
const build = (samples: readonly TrendsGlucoseSample[]) =>
  buildPersonalPatterns(samples, {nowMs: now, thresholds});
const kinds = (samples: readonly TrendsGlucoseSample[]) =>
  build(samples).patterns.map(pattern => pattern.kind);
const find = <K extends PersonalPatternKind>(
  patterns: readonly PersonalPattern[],
  kind: K,
) =>
  patterns.find(
    (item): item is Extract<PersonalPattern, {kind: K}> => item.kind === kind,
  );

// 28 days: lows on 7 nights at 03:00, a morning ramp, high weekend evenings.
const injected = history(28, ({daysAgo, hour, minute, weekday}) => {
  if (daysAgo % 4 === 0 && hour === 3 && minute < 25) {
    return 60;
  }
  if (hour >= 6 && hour < 12) {
    return 150;
  }
  if (hour >= 18 && (weekday === 0 || weekday === 6)) {
    return 220;
  }
  return 110;
});

describe('personal patterns', () => {
  it('finds exactly the patterns present in 28 days, with their sample sizes', () => {
    const result = build(injected);
    expect(result).toMatchObject({
      status: 'ready',
      windowDays: 28,
      daysCovered: 28,
      coveragePercent: 100,
    });
    expect(result.patterns.map(item => item.id)).toEqual([
      'bright-spot',
      'low-cluster:03',
      'morning-rise',
      'weekday-weekend',
      'highest-part',
    ]);
    expect(find(result.patterns, 'low-cluster')).toMatchObject({
      n: 7,
      daysCovered: 28,
      numbers: {
        startHour: 3,
        endHour: 4,
        events: 7,
        days: 7,
        totalEvents: 7,
        lowMgDl: 70,
      },
    });
    expect(find(result.patterns, 'morning-rise')).toMatchObject({
      // The 7 nights with a low at 03:00 are left out: recovery is not a rise.
      n: 21,
      numbers: {nightsRose: 21, medianRiseMgDl: 40},
    });
    expect(find(result.patterns, 'weekday-weekend')?.numbers).toMatchObject({
      weekdayInRangePercent: 100,
      weekendInRangePercent: 75,
      weekdayDays: 20,
      weekendDays: 8,
    });
    expect(find(result.patterns, 'highest-part')?.numbers).toEqual({
      startHour: 6,
      medianMgDl: 150,
    });
    expect(find(result.patterns, 'bright-spot')?.numbers).toMatchObject({
      startHour: 6,
      inRangePercent: 100,
    });
  });

  it('is deterministic whatever the input order, duplicates or invalid rows', () => {
    const noisy = [
      ...injected,
      ...injected.slice(0, 50),
      {timestampMs: now, valueMgDl: 40},
      {timestampMs: NaN, valueMgDl: 40},
    ].reverse();
    expect(build(noisy)).toEqual(build(injected));
  });

  it('returns nothing from short, sparse or empty history', () => {
    const empty = {status: 'insufficient', patterns: []};
    expect(build([])).toMatchObject({...empty, windowDays: 0});
    expect(
      build(injected.filter(item => item.timestampMs >= midnight(13))),
    ).toMatchObject({...empty, daysCovered: 13});
    // Half of the readings on every day.
    expect(build(injected.filter((_, i) => i % 2 === 0))).toMatchObject({
      ...empty,
      daysCovered: 0,
      coveragePercent: 50,
    });
    // A long recent gap counts as missing, even after 15 full days.
    expect(
      build(injected.filter(item => item.timestampMs < midnight(13))),
    ).toMatchObject({...empty, daysCovered: 15});
  });

  it('does not treat the time before a new connection as missing data', () => {
    expect(
      build(injected.filter(item => item.timestampMs >= midnight(14))),
    ).toMatchObject({status: 'ready', windowDays: 14, coveragePercent: 100});
  });

  it('does not let one-minute readings hide missing hours', () => {
    const minutes: TrendsGlucoseSample[] = [];
    for (let day = 28; day >= 1; day -= 1) {
      for (let minute = 0; minute < 6 * 60; minute += 1) {
        minutes.push({
          timestampMs: midnight(day) + minute * 60_000,
          valueMgDl: 110,
        });
      }
    }
    expect(build(minutes)).toMatchObject({
      status: 'insufficient',
      coveragePercent: 25,
    });
  });

  it('suppresses each pattern below its own minimum', () => {
    const lowOn = (nights: number, hourOf: (daysAgo: number) => number) =>
      history(28, ({daysAgo, hour, minute}) =>
        daysAgo <= nights && hour === hourOf(daysAgo) && minute < 25 ? 60 : 110,
      );
    expect(kinds(lowOn(4, () => 3))).not.toContain('low-cluster');
    expect(kinds(lowOn(5, () => 3))).toContain('low-cluster');
    // Many lows spread around the clock are not a cluster.
    expect(kinds(lowOn(24, daysAgo => daysAgo % 24))).not.toContain(
      'low-cluster',
    );
    // A single reading below the threshold is not a low.
    expect(
      kinds(
        history(28, ({hour, minute}) =>
          hour === 3 && minute === 0 ? 60 : 110,
        ),
      ),
    ).not.toContain('low-cluster');
    const rise = (nights: number, amount: number) =>
      kinds(
        history(28, ({daysAgo, hour}) =>
          daysAgo <= nights && hour === 6 ? 110 + amount : 110,
        ),
      );
    expect(rise(14, 40)).not.toContain('morning-rise');
    expect(rise(20, 40)).toContain('morning-rise');
    expect(rise(28, 19)).not.toContain('morning-rise');
  });

  it('does not name a weekend pattern from ordinary day-to-day variation', () => {
    // Alternating very good and very poor days, both on weekdays and weekends.
    const samples = history(28, ({daysAgo, hour, weekday}) =>
      hour < (daysAgo % 2 ? 2 : 22) - (weekday === 6 ? 4 : 0) ? 110 : 220,
    );
    expect(kinds(samples)).not.toContain('weekday-weekend');
  });

  it('withholds a bright spot after a single low reading', () => {
    const calm = history(28, () => 110);
    expect(kinds(calm)).toEqual(['bright-spot']);
    const lows = history(28, ({daysAgo, hour, minute}) =>
      daysAgo === 5 && hour % 6 === 0 && minute === 0 ? 69 : 110,
    );
    expect(kinds(lows)).toEqual([]);
  });

  it('treats lows on both sides of midnight as one cluster', () => {
    const samples = history(28, ({daysAgo, hour, minute}) =>
      minute < 25 &&
      ((daysAgo % 4 === 0 && hour === 23) || (daysAgo % 4 === 1 && hour === 0))
        ? 60
        : 110,
    );
    const cluster = find(build(samples).patterns, 'low-cluster');
    expect(cluster?.numbers).toMatchObject({startHour: 23, endHour: 1});
    expect(cluster && patternFactText(cluster)).toContain(
      'between 23:00 and 01:00',
    );
  });

  it('uses the weekend of the person and counts a brief recovery as one low', () => {
    const samples = history(28, ({hour, weekday, daysAgo, minute}) => {
      if (daysAgo % 4 === 0 && hour === 3 && minute < 40) {
        return minute === 20 ? 72 : 60;
      }
      return hour >= 18 && (weekday === 5 || weekday === 6) ? 220 : 110;
    });
    const result = buildPersonalPatterns(samples, {
      nowMs: now,
      thresholds,
      weekendStartDay: 5,
    });
    expect(find(result.patterns, 'weekday-weekend')?.numbers).toMatchObject({
      weekendStartDay: 5,
      // 75% less the lows on two of the eight weekend days.
      weekendInRangePercent: 74,
    });
    expect(find(result.patterns, 'low-cluster')?.n).toBe(7);
  });

  it('keeps a fingerprint through small shifts and drops it for material ones', () => {
    const base =
      'low-cluster|days=7;endHour=4;events=7;lowMgDl=70;startHour=3;totalEvents=9';
    const change = (from: string, to: string) =>
      samePatternFingerprint(base, base.replace(from, to));
    expect(change('events=7', 'events=8')).toBe(true);
    expect(change('startHour=3', 'startHour=2')).toBe(true);
    expect(change('events=7', 'events=12')).toBe(false);
    expect(change('startHour=3', 'startHour=8')).toBe(false);
    expect(change('lowMgDl=70', 'lowMgDl=80')).toBe(false);
    expect(change('low-cluster', 'unknown')).toBe(false);
    expect(change('events=7', 'events=')).toBe(false);
  });

  it('round-trips through the strict storage boundary', () => {
    for (const pattern of build(injected).patterns) {
      const stored = JSON.parse(JSON.stringify(pattern));
      expect(parsePersonalPattern(stored)).toEqual(pattern);
      for (const invalid of [
        {...stored, kind: 'other'},
        {...stored, id: 'other'},
        {...stored, n: 0},
        {...stored, daysCovered: 90},
        {...stored, fingerprint: stored.fingerprint + '1'},
        {...stored, numbers: {...stored.numbers, extra: 1}},
        {...stored, numbers: {}},
      ]) {
        expect(() => parsePersonalPattern(invalid)).toThrow();
      }
    }
  });

  it('describes observations without causes, grades or treatment terms', () => {
    const texts = build(injected).patterns.map(patternFactText);
    expect(texts[1]).toBe(
      '7 of 7 recorded lows below 70 mg/dL (10 minutes or longer) started between 03:00 and 04:00, on 7 of 28 days',
    );
    expect(texts.join(' ')).not.toMatch(
      /dawn|basal|bolus|insulin|dose|because|caused|should|good|bad|poor/i,
    );
  });

  it('expires after 14 days and never trusts a future calculation', () => {
    const day = 86_400_000;
    expect(isPatternStale({computedAt: now - 13 * day}, now)).toBe(false);
    expect(isPatternStale({computedAt: now - 14 * day}, now)).toBe(true);
    expect(isPatternStale({computedAt: now + 1}, now)).toBe(true);
  });
});

describe('reading glucose for patterns', () => {
  const fresh = {complete: true, freshness: {kind: 'fresh' as const}};
  it('reads four adjoining weeks that end at the last midnight', async () => {
    const read = jest.fn(async (startMs: number) => ({
      ...fresh,
      records: [{date: startMs, sgv: 100}],
    }));
    const {signal} = new AbortController();
    const samples = await readPatternSamples({read, signal, nowMs: now});
    expect(samples.map(item => item.timestampMs)).toEqual(
      [28, 21, 14, 7].map(midnight),
    );
    expect(read).toHaveBeenLastCalledWith(midnight(7), midnight(0) - 1, signal);
  });
  it('refuses cached, partial and cancelled reads', async () => {
    const {signal} = new AbortController();
    for (const range of [
      {...fresh, complete: false},
      {...fresh, freshness: {kind: 'stale' as const}},
    ]) {
      await expect(
        readPatternSamples({
          read: async () => ({...range, records: []}),
          signal,
          nowMs: now,
        }),
      ).rejects.toThrow('incomplete');
    }
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      readPatternSamples({
        read: async () => ({...fresh, records: []}),
        signal: aborted.signal,
        nowMs: now,
      }),
    ).rejects.toMatchObject({name: 'AbortError'});
  });
});
