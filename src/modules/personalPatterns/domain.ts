import {buildHypoInvestigation} from '../hypoInvestigation';
import {moveLocalDays, startOfLocalDay} from '../shared/localDay';
import {roundTo} from '../shared/roundTo';
import {isRecord} from '../shared/values';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  assertTrendsRangeThresholds,
  prepareTrendsSampleSet,
  type TrendsGlucoseSample,
  type TrendsRangeThresholds,
} from '../trends';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const READINGS_PER_HOUR = 12;

export const PATTERN_WINDOW_DAYS = 28;
export const PATTERN_MINIMUM_DAYS = 14;
/** An approved pattern is no longer shared once its calculation is this old. */
export const PATTERN_STALE_AFTER_DAYS = 14;

// Display gates against reading noise. They are not clinical thresholds.
const LOW_MINIMUM_SPAN_MINUTES = 10;
const LOW_MERGE_GAP_MS = 20 * MINUTE_MS;
const LOW_CLUSTER_HOURS = 3;
const LOW_CLUSTER_MINIMUM_DAYS = 5;
const LOW_CLUSTER_MINIMUM_RATIO = 2.5;
const MAX_LOW_CLUSTERS = 2;
const RISE_MG_DL = 20;
const WEEKDAY_MINIMUM_DAYS = 10;
const WEEKEND_MINIMUM_DAYS = 4;
const WEEKEND_MINIMUM_POINTS = 10;
const HIGHEST_MINIMUM_GAP_MG_DL = 10;
const STEADIEST_MAXIMUM_RATIO = 0.85;
const BRIGHT_SPOT_IN_RANGE_PERCENT = 90;

export const PATTERN_DAY_PARTS = [
  {name: 'night', startHour: 0},
  {name: 'morning', startHour: 6},
  {name: 'afternoon', startHour: 12},
  {name: 'evening', startHour: 18},
] as const;
export type PatternDayPart = (typeof PATTERN_DAY_PARTS)[number]['name'];
const DAY_PART_HOURS = 6;

export const patternDayPart = (startHour: number): PatternDayPart =>
  PATTERN_DAY_PARTS.find(part => part.startHour === startHour)?.name ?? 'night';

/** Allowed values, and the difference that counts as a material change. */
type NumberRule = readonly [min: number, max: number, tolerance: number];
const GLUCOSE = 1000;
const RULES = {
  'low-cluster': {
    startHour: [0, 23, 1],
    /** Exclusive. A cluster crossing midnight ends before it starts. */
    endHour: [1, 24, 1],
    events: [1, 1000, 3],
    days: [1, PATTERN_WINDOW_DAYS, 3],
    totalEvents: [1, 1000, 1000],
    lowMgDl: [1, GLUCOSE, 0],
  },
  'morning-rise': {
    nightsRose: [1, PATTERN_WINDOW_DAYS, 5],
    medianRiseMgDl: [1, GLUCOSE, 15],
  },
  'weekday-weekend': {
    weekdayInRangePercent: [0, 100, 6],
    weekendInRangePercent: [0, 100, 6],
    weekdayDays: [1, PATTERN_WINDOW_DAYS, 100],
    weekendDays: [1, PATTERN_WINDOW_DAYS, 100],
    /** Date#getDay of the first weekend day: 5 Friday or 6 Saturday. */
    weekendStartDay: [5, 6, 0],
    targetMinMgDl: [1, GLUCOSE, 0],
    targetMaxMgDl: [1, GLUCOSE, 0],
  },
  'highest-part': {
    startHour: [0, 18, 0],
    medianMgDl: [1, GLUCOSE, 12],
  },
  'steadiest-part': {
    startHour: [0, 18, 0],
    medianMgDl: [1, GLUCOSE, 15],
    /** Width of the middle half of readings. */
    spreadMgDl: [0, GLUCOSE, 10],
  },
  'bright-spot': {
    startHour: [0, 18, 0],
    inRangePercent: [0, 100, 5],
    targetMinMgDl: [1, GLUCOSE, 0],
    targetMaxMgDl: [1, GLUCOSE, 0],
  },
} as const satisfies Record<string, Record<string, NumberRule>>;

export type PersonalPatternKind = keyof typeof RULES;
type PatternNumbers<K extends PersonalPatternKind> = {
  readonly [Name in keyof (typeof RULES)[K]]: number;
};

interface PatternEvidence {
  readonly id: string;
  /** Lows, nights or days behind the statement, depending on its kind. */
  readonly n: number;
  /** Local days with enough readings in the hours this pattern describes. */
  readonly daysCovered: number;
  /** Calendar days examined, starting at the first day with readings. */
  readonly windowDays: number;
  /** Reading coverage of the hours this pattern describes. */
  readonly coveragePercent: number;
  readonly computedAt: number;
  readonly fingerprint: string;
}

export type PersonalPattern = {
  [K in PersonalPatternKind]: PatternEvidence & {
    readonly kind: K;
    readonly numbers: PatternNumbers<K>;
  };
}[PersonalPatternKind];

export interface PersonalPatternSet {
  readonly status: 'ready' | 'insufficient';
  readonly patterns: readonly PersonalPattern[];
  readonly windowDays: number;
  readonly daysCovered: number;
  readonly coveragePercent: number;
  readonly computedAt: number;
}

export interface PersonalPatternOptions {
  readonly nowMs: number;
  readonly thresholds: TrendsRangeThresholds;
  /** Friday (5) or Saturday (6), by the person's calendar. */
  readonly weekendStartDay?: 5 | 6;
}

const fingerprintOf = (kind: string, numbers: Record<string, number>) =>
  kind +
  '|' +
  Object.keys(numbers)
    .sort()
    .map(name => name + '=' + numbers[name])
    .join(';');

const parseFingerprint = (value: string) => {
  const [kind = '', body = ''] = value.split('|');
  const numbers = new Map(
    body.split(';').map((part): [string, number] => {
      const [name = '', number] = part.split('=');
      return [name, number ? Number(number) : NaN];
    }),
  );
  return {kind, numbers};
};

const isKind = (value: unknown): value is PersonalPatternKind =>
  typeof value === 'string' &&
  Object.prototype.hasOwnProperty.call(RULES, value);

/**
 * True while two calculations still say materially the same thing. Tolerances
 * avoid bucket edges, where one extra event would revive a dismissed pattern.
 */
export const samePatternFingerprint = (a: string, b: string): boolean => {
  const left = parseFingerprint(a);
  const right = parseFingerprint(b);
  if (left.kind !== right.kind || !isKind(left.kind)) {
    return false;
  }
  return Object.entries<NumberRule>(RULES[left.kind]).every(
    ([name, [, , tolerance]]) => {
      const difference = Math.abs(
        (left.numbers.get(name) ?? NaN) - (right.numbers.get(name) ?? NaN),
      );
      return (
        difference <= tolerance ||
        // 23:00 and 00:00 are neighbours, as are the ends 24:00 and 01:00.
        (left.kind === 'low-cluster' &&
          name.endsWith('Hour') &&
          24 - difference <= tolerance)
      );
    },
  );
};

const integerIn = (value: unknown, min: number, max: number) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max;

/** Strict boundary for patterns read back from device storage. */
export const parsePersonalPattern = (value: unknown): PersonalPattern => {
  if (
    !isRecord(value) ||
    !isKind(value.kind) ||
    !isRecord(value.numbers) ||
    typeof value.id !== 'string' ||
    !(
      value.id === value.kind ||
      (value.kind === 'low-cluster' && /^low-cluster:\d\d$/.test(value.id))
    ) ||
    !integerIn(value.n, 1, 1000) ||
    !integerIn(value.daysCovered, 1, PATTERN_WINDOW_DAYS) ||
    !integerIn(value.windowDays, 1, PATTERN_WINDOW_DAYS) ||
    !integerIn(value.computedAt, 1, 8_640_000_000_000_000) ||
    typeof value.coveragePercent !== 'number' ||
    !(value.coveragePercent >= 0 && value.coveragePercent <= 100)
  ) {
    throw new Error('Invalid pattern');
  }
  const {kind, numbers: stored} = value;
  const numbers: Record<string, number> = {};
  for (const [name, [min, max]] of Object.entries<NumberRule>(RULES[kind])) {
    const number = stored[name];
    if (typeof number !== 'number' || !(number >= min && number <= max)) {
      throw new Error('Invalid pattern numbers');
    }
    numbers[name] = number;
  }
  if (
    Object.keys(stored).length !== Object.keys(numbers).length ||
    value.fingerprint !== fingerprintOf(kind, numbers)
  ) {
    throw new Error('Invalid pattern fingerprint');
  }
  return {
    id: value.id,
    kind,
    n: value.n,
    daysCovered: value.daysCovered,
    windowDays: value.windowDays,
    coveragePercent: value.coveragePercent,
    computedAt: value.computedAt,
    fingerprint: value.fingerprint,
    numbers,
  } as PersonalPattern;
};

/** Linear interpolation between closest ranks, over an ascending list. */
const quantile = (sorted: readonly number[], fraction: number): number => {
  const position = (sorted.length - 1) * fraction;
  const lower = sorted[Math.floor(position)] ?? NaN;
  const upper = sorted[Math.ceil(position)] ?? NaN;
  return lower + (upper - lower) * (position - Math.floor(position));
};
const ascending = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b);
const median = (values: readonly number[]) => quantile(ascending(values), 0.5);
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

interface HourCell {
  readonly values: number[];
  /** Readings spaced for coverage, so one-minute data cannot hide a gap. */
  spaced: number;
}
interface LocalDay {
  readonly weekday: number;
  readonly hours: readonly HourCell[];
}

/** The hours starting at `startHour`, continuing past midnight if needed. */
const hourRange = (startHour: number, length: number) =>
  Array.from({length}, (_, index) => (startHour + index) % 24);

const coverageOf = (day: LocalDay, hours: readonly number[]) =>
  (hours.reduce(
    (sum, hour) =>
      sum + Math.min(READINGS_PER_HOUR, day.hours[hour]?.spaced ?? 0),
    0,
  ) /
    (hours.length * READINGS_PER_HOUR)) *
  100;
const valuesOf = (day: LocalDay, hours: readonly number[]) =>
  hours.flatMap(hour => day.hours[hour]?.values ?? []);

const ALL_HOURS = hourRange(0, 24);
const covered = (days: readonly LocalDay[], hours: readonly number[]) => {
  const adequate = days.filter(
    day => coverageOf(day, hours) >= MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  );
  const coveragePercent = roundTo(
    mean(days.map(day => coverageOf(day, hours))),
    1,
  );
  return {
    days: adequate,
    coveragePercent,
    enough:
      adequate.length >= PATTERN_MINIMUM_DAYS &&
      coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  };
};

/**
 * Repeated observations in complete local days. Pure and deterministic: the
 * same readings and clock always give the same facts, in the same order. A
 * fact below its minimum is absent, never shown with a caveat.
 */
export const buildPersonalPatterns = (
  samples: readonly TrendsGlucoseSample[],
  options: PersonalPatternOptions,
): PersonalPatternSet => {
  const {nowMs, thresholds, weekendStartDay = 6} = options;
  assertTrendsRangeThresholds(thresholds);
  const {targetMinMgDl, targetMaxMgDl} = thresholds;
  const endMs = startOfLocalDay(nowMs);
  const {validSamples} = prepareTrendsSampleSet({
    period: {startMs: moveLocalDays(endMs, -PATTERN_WINDOW_DAYS), endMs},
    samples,
    expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
  });
  const first = validSamples[0];
  // Days before the first reading (a new connection) are not missing data.
  // Later gaps, including a recent one, are.
  const startMs = first ? startOfLocalDay(first.timestampMs) : endMs;
  const days: LocalDay[] = [];
  const dayIndexes = new Map<number, number>();
  for (
    let cursor = startMs;
    cursor < endMs;
    cursor = moveLocalDays(cursor, 1)
  ) {
    dayIndexes.set(cursor, days.length);
    days.push({
      weekday: new Date(cursor).getDay(),
      hours: ALL_HOURS.map(() => ({values: [], spaced: 0})),
    });
  }
  const dayIndexOf = (timestampMs: number) =>
    dayIndexes.get(startOfLocalDay(timestampMs)) ?? 0;
  let previousSpacedMs = -Infinity;
  for (const {timestampMs, valueMgDl} of validSamples) {
    const cell =
      days[dayIndexOf(timestampMs)]?.hours[new Date(timestampMs).getHours()];
    if (!cell) {
      continue;
    }
    cell.values.push(valueMgDl);
    if (timestampMs - previousSpacedMs >= 4 * MINUTE_MS) {
      cell.spaced += 1;
      previousSpacedMs = timestampMs;
    }
  }

  const whole = days.length ? covered(days, ALL_HOURS) : undefined;
  const summary = {
    windowDays: days.length,
    daysCovered: whole?.days.length ?? 0,
    coveragePercent: whole?.coveragePercent ?? 0,
    computedAt: nowMs,
  };
  if (!whole?.enough) {
    return {...summary, status: 'insufficient', patterns: []};
  }

  const patterns: PersonalPattern[] = [];
  const add = <K extends PersonalPatternKind>(
    kind: K,
    numbers: PatternNumbers<K>,
    evidence: Pick<PatternEvidence, 'n' | 'daysCovered' | 'coveragePercent'>,
    id: string = kind,
  ) => {
    patterns.push({
      ...evidence,
      id,
      kind,
      numbers,
      windowDays: days.length,
      computedAt: nowMs,
      fingerprint: fingerprintOf(kind, numbers),
    } as PersonalPattern);
  };
  const inRangePercent = (values: readonly number[]) =>
    (values.filter(value => value >= targetMinMgDl && value <= targetMaxMgDl)
      .length /
      values.length) *
    100;

  // Good news first. The person should not have to scroll past the lows.
  const parts = PATTERN_DAY_PARTS.flatMap(({startHour}) => {
    const hours = hourRange(startHour, DAY_PART_HOURS);
    const coverage = covered(days, hours);
    if (!coverage.enough) {
      return [];
    }
    // Every recorded reading counts, so a sparse day cannot hide a low.
    const values = ascending(days.flatMap(day => valuesOf(day, hours)));
    return [
      {
        startHour,
        medianMgDl: Math.round(quantile(values, 0.5)),
        spreadMgDl: Math.round(quantile(values, 0.75) - quantile(values, 0.25)),
        inRange: inRangePercent(values),
        hasLow: (values[0] ?? 0) < targetMinMgDl,
        evidence: {
          n: coverage.days.length,
          daysCovered: coverage.days.length,
          coveragePercent: coverage.coveragePercent,
        },
      },
    ];
  });
  const bright = parts
    .filter(
      part => !part.hasLow && part.inRange >= BRIGHT_SPOT_IN_RANGE_PERCENT,
    )
    .sort((a, b) => b.inRange - a.inRange || a.startHour - b.startHour)[0];
  if (bright) {
    add(
      'bright-spot',
      {
        startHour: bright.startHour,
        // Rounded down: 99.6% must not be displayed as 100%.
        inRangePercent: Math.floor(bright.inRange),
        targetMinMgDl,
        targetMaxMgDl,
      },
      bright.evidence,
    );
  }

  const low = buildHypoInvestigation({
    period: {startMs, endMs},
    samples: validSamples,
    expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
    veryLowThresholdMgDl: thresholds.veryLowMaxMgDl,
    lowThresholdMgDl: targetMinMgDl,
  });
  const merged: {startMs: number; endMs: number}[] = [];
  for (const event of [...low.events].reverse()) {
    const previous = merged[merged.length - 1];
    // Brief crossings around the threshold are one low, not several.
    if (previous && event.startMs - previous.endMs <= LOW_MERGE_GAP_MS) {
      previous.endMs = event.endMs;
    } else {
      merged.push({startMs: event.startMs, endMs: event.endMs});
    }
  }
  const lows = merged
    .filter(
      event =>
        event.endMs - event.startMs >= LOW_MINIMUM_SPAN_MINUTES * MINUTE_MS,
    )
    .map(event => ({
      day: dayIndexOf(event.startMs),
      hour: new Date(event.startMs).getHours(),
    }));
  let remaining = lows;
  for (let found = 0; found < MAX_LOW_CLUSTERS; found += 1) {
    const candidates = ALL_HOURS.map(startHour => {
      const hours = hourRange(startHour, LOW_CLUSTER_HOURS);
      return {
        startHour,
        events: remaining.filter(event => hours.includes(event.hour)),
      };
    });
    const best = candidates.reduce((a, b) =>
      b.events.length > a.events.length ? b : a,
    );
    // Name only the hours in which lows actually started.
    const active = hourRange(best.startHour, LOW_CLUSTER_HOURS).filter(hour =>
      best.events.some(event => event.hour === hour),
    );
    const startHour = active[0];
    const lastHour = active[active.length - 1];
    if (startHour === undefined || lastHour === undefined) {
      break;
    }
    const hours = hourRange(startHour, ((lastHour - startHour + 24) % 24) + 1);
    // A night that crosses midnight is one occasion.
    const occasions = new Set(
      best.events.map(({day, hour}) => (hour < startHour ? day - 1 : day)),
    ).size;
    const coverage = covered(days, hours);
    const expected = (lows.length * LOW_CLUSTER_HOURS) / 24;
    if (
      occasions < LOW_CLUSTER_MINIMUM_DAYS ||
      best.events.length < expected * LOW_CLUSTER_MINIMUM_RATIO ||
      !coverage.enough
    ) {
      break;
    }
    add(
      'low-cluster',
      {
        startHour,
        endHour: lastHour + 1,
        events: best.events.length,
        days: Math.min(occasions, coverage.days.length),
        totalEvents: lows.length,
        lowMgDl: targetMinMgDl,
      },
      {
        n: best.events.length,
        daysCovered: coverage.days.length,
        coveragePercent: coverage.coveragePercent,
      },
      'low-cluster:' + String(startHour).padStart(2, '0'),
    );
    remaining = remaining.filter(event => !best.events.includes(event));
  }

  const nights = days.filter(
    day =>
      [3, 6].every(
        hour => coverageOf(day, [hour]) >= MINIMUM_ADEQUATE_COVERAGE_PERCENT,
      ) &&
      // Recovery from a night low is not a morning rise.
      !valuesOf(day, [2, 3, 4]).some(value => value < targetMinMgDl),
  );
  if (nights.length >= PATTERN_MINIMUM_DAYS) {
    const rises = nights.map(
      day => median(valuesOf(day, [6])) - median(valuesOf(day, [3])),
    );
    const nightsRose = rises.filter(rise => rise >= RISE_MG_DL).length;
    const medianRiseMgDl = Math.round(median(rises));
    const {coveragePercent} = covered(days, [3, 6]);
    if (
      nightsRose * 2 > nights.length &&
      medianRiseMgDl >= RISE_MG_DL &&
      coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT
    ) {
      add(
        'morning-rise',
        {nightsRose, medianRiseMgDl},
        {n: nights.length, daysCovered: nights.length, coveragePercent},
      );
    }
  }

  const weekendDays = [weekendStartDay, (weekendStartDay + 1) % 7];
  const split = [false, true].map(weekend => {
    const group = whole.days.filter(
      day => weekendDays.includes(day.weekday) === weekend,
    );
    const daily = group.map(day => inRangePercent(valuesOf(day, ALL_HOURS)));
    const average = mean(daily);
    return {
      count: group.length,
      percent: Math.round(average),
      average,
      // Squared standard error of the daily average.
      error:
        daily.reduce((sum, value) => sum + (value - average) ** 2, 0) /
        Math.max(1, daily.length - 1) /
        daily.length,
    };
  });
  const [weekday, weekend] = split;
  if (
    weekday &&
    weekend &&
    weekday.count >= WEEKDAY_MINIMUM_DAYS &&
    weekend.count >= WEEKEND_MINIMUM_DAYS
  ) {
    const difference = Math.abs(weekday.average - weekend.average);
    if (
      difference >= WEEKEND_MINIMUM_POINTS &&
      // Ordinary day-to-day variation should not look like a weekend pattern.
      difference >= 2 * Math.sqrt(weekday.error + weekend.error)
    ) {
      add(
        'weekday-weekend',
        {
          weekdayInRangePercent: weekday.percent,
          weekendInRangePercent: weekend.percent,
          weekdayDays: weekday.count,
          weekendDays: weekend.count,
          weekendStartDay,
          targetMinMgDl,
          targetMaxMgDl,
        },
        {
          n: weekday.count + weekend.count,
          daysCovered: whole.days.length,
          coveragePercent: whole.coveragePercent,
        },
      );
    }
  }

  // Ranking parts of the day needs all of them, or the winner is unknown.
  if (parts.length === PATTERN_DAY_PARTS.length) {
    const [highest, second] = [...parts].sort(
      (a, b) => b.medianMgDl - a.medianMgDl,
    );
    if (
      highest &&
      second &&
      highest.medianMgDl - second.medianMgDl >= HIGHEST_MINIMUM_GAP_MG_DL
    ) {
      const {startHour, medianMgDl, evidence} = highest;
      add('highest-part', {startHour, medianMgDl}, evidence);
    }
    const [steadiest, next] = [...parts].sort(
      (a, b) => a.spreadMgDl - b.spreadMgDl,
    );
    if (
      steadiest &&
      next &&
      next.spreadMgDl > 0 &&
      steadiest.spreadMgDl <= next.spreadMgDl * STEADIEST_MAXIMUM_RATIO
    ) {
      const {startHour, medianMgDl, spreadMgDl, evidence} = steadiest;
      add('steadiest-part', {startHour, medianMgDl, spreadMgDl}, evidence);
    }
  }
  return {...summary, status: 'ready', patterns};
};

export const isPatternStale = (
  pattern: Pick<PersonalPattern, 'computedAt'>,
  nowMs: number,
): boolean => {
  const age = nowMs - pattern.computedAt;
  return !(age >= 0 && age < PATTERN_STALE_AFTER_DAYS * DAY_MS);
};

export const patternClock = (hour: number): string =>
  String(hour).padStart(2, '0') + ':00';
/** An end hour of 24 reads as midnight on the clock. */
export const patternEndClock = (hour: number): string =>
  patternClock(hour % 24);

const partText = (startHour: number) =>
  `${patternDayPart(startHour)} (${patternClock(startHour)}-${patternClock(
    startHour + DAY_PART_HOURS,
  )})`;

/** Compact factual sentence for the chat model. No cause, grade or advice. */
export const patternFactText = (pattern: PersonalPattern): string => {
  switch (pattern.kind) {
    case 'low-cluster': {
      const {numbers: x} = pattern;
      return `${x.events} of ${x.totalEvents} recorded lows below ${
        x.lowMgDl
      } mg/dL (10 minutes or longer) started between ${patternClock(
        x.startHour,
      )} and ${patternEndClock(x.endHour)}, on ${x.days} of ${
        pattern.daysCovered
      } days`;
    }
    case 'morning-rise': {
      const {numbers: x} = pattern;
      return `Median glucose at 06:00-07:00 was at least ${RISE_MG_DL} mg/dL above 03:00-04:00 on ${x.nightsRose} of ${pattern.n} nights; median difference ${x.medianRiseMgDl} mg/dL`;
    }
    case 'weekday-weekend': {
      const {numbers: x} = pattern;
      return `Time in range ${x.targetMinMgDl}-${
        x.targetMaxMgDl
      } mg/dL averaged ${x.weekdayInRangePercent}% on ${
        x.weekdayDays
      } weekdays and ${x.weekendInRangePercent}% on ${x.weekendDays} ${
        x.weekendStartDay === 5 ? 'Friday-Saturday' : 'Saturday-Sunday'
      } weekend days`;
    }
    case 'highest-part': {
      const {numbers: x} = pattern;
      return `The part of the day with the highest median glucose was ${partText(
        x.startHour,
      )}, median ${x.medianMgDl} mg/dL`;
    }
    case 'steadiest-part': {
      const {numbers: x} = pattern;
      return `The part of the day with the smallest spread was ${partText(
        x.startHour,
      )}: the middle half of readings spanned ${x.spreadMgDl} mg/dL, median ${
        x.medianMgDl
      } mg/dL`;
    }
    case 'bright-spot': {
      const {numbers: x} = pattern;
      return `No recorded readings below ${x.targetMinMgDl} mg/dL and ${
        x.inRangePercent
      }% within ${x.targetMinMgDl}-${
        x.targetMaxMgDl
      } mg/dL during the ${partText(x.startHour)}`;
    }
  }
};
