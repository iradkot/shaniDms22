import {differenceInCalendarDays, formatISO} from 'date-fns';
import {
  moveLocalDay,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import {roundTo} from '../../modules/shared/roundTo';
import {
  assertTrendsRangeThresholds,
  classifyTrendsRange,
  DEFAULT_DAILY_CGM_INTERVAL_MS as cadence,
  isDailyGlucoseValue,
  measureElapsedCoverage,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
  prepareTrendsSampleSet,
  type TrendsGlucoseSample,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import {AGP_COMPARISON_WINDOWS} from '../agpComparisonIntelligence/comparisonWindows';
import {aroundChange, type ReviewPeriod} from './reviewFacts';
import {lookbackMinutes} from './lowReadings';
import type {treatmentFacts} from './dataSummary';

const metrics = [
  'belowTarget',
  'inTarget',
  'aboveTarget',
  'below70',
  'below54',
] as const;
type Metric = (typeof metrics)[number];
const values = (value: (metric: Metric) => number) =>
  Object.fromEntries(metrics.map(key => [key, value(key)])) as Record<
    Metric,
    number
  >;
const minutes = (ms: number) => roundTo(ms / 60_000);
const localDate = (ms: number) => formatISO(ms, {representation: 'date'});
const clock = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, '0') +
  ':' +
  String(minute % 60).padStart(2, '0');

const totals = () => ({
  failedDays: 0,
  possibleMs: 0,
  observedMs: 0,
  daysObserved: 0,
  daysAdequate: 0,
  durationMs: values(() => 0),
  daysWithAny: values(() => 0),
  daysWithBothBelow70AndAboveTarget: 0,
  carbEntries: 0,
  bolusStarts: 0,
});

type Totals = ReturnType<typeof totals>;
type LowDay = {startMs: number; below70: number; below54: number};

function addWindow(
  to: Totals,
  period: DailyOverviewPeriod,
  samples: readonly TrendsGlucoseSample[],
  events: ReturnType<typeof treatmentFacts> | undefined,
  thresholds: TrendsRangeThresholds,
  review?: {
    days: {at: number; observed: number; low: number}[];
    logs: {assessed: number; bolus: number; carbs: number; both: number};
    dayStart: number;
    previous: boolean;
    includesEvening: boolean;
  },
) {
  let firstLow: number | undefined;
  const durations = values(() => 0);
  const elapsed = measureElapsedCoverage(
    samples,
    period,
    cadence,
    ({valueMgDl, timestampMs}, ms) => {
      if (!ms) {
        return;
      }
      const band = classifyTrendsRange(valueMgDl, thresholds);
      if (band === 'lowPercent' || band === 'veryLowPercent') {
        durations.belowTarget += ms;
      } else if (band === 'targetPercent') {
        durations.inTarget += ms;
      } else {
        durations.aboveTarget += ms;
      }
      // The fixed nested bands are independent of the user's personal targets.
      if (valueMgDl < 70) {
        durations.below70 += ms;
        if (timestampMs >= period.startMs) {
          firstLow ??= timestampMs;
        }
      }
      if (valueMgDl < 54) {
        durations.below54 += ms;
      }
    },
  );
  if (review && elapsed.coverageQuality === 'adequate') {
    review.days.push({
      at: review.dayStart,
      observed: elapsed.observedMs,
      low: durations.below70,
    });
    const at = firstLow;
    if (
      !review.previous &&
      events &&
      at !== undefined &&
      (review.includesEvening || at - review.dayStart >= lookbackMinutes * 60000)
    ) {
      const preceding = events.filter(
        e => e.at >= at - lookbackMinutes * 60000 && e.at < at,
      );
      const bolus = preceding.some(e => !!e.bolusUnits);
      const carbs = preceding.some(e => !!e.carbsGrams);
      review.logs.assessed++;
      if (bolus) {
        review.logs.bolus++;
      }
      if (carbs) {
        review.logs.carbs++;
      }
      if (bolus && carbs) {
        review.logs.both++;
      }
    }
  }
  to.possibleMs += period.endMs - period.startMs;
  to.observedMs += elapsed.observedMs;
  if (elapsed.observedMs) {
    to.daysObserved++;
  }
  if (elapsed.coverageQuality === 'adequate') {
    to.daysAdequate++;
  }
  if (durations.below70 && durations.aboveTarget) {
    to.daysWithBothBelow70AndAboveTarget++;
  }
  for (const key of metrics) {
    to.durationMs[key] += durations[key];
    if (durations[key]) {
      to.daysWithAny[key]++;
    }
  }
  for (const event of events ?? []) {
    if (event.at >= period.startMs && event.at < period.endMs) {
      if (event.carbsGrams) {
        to.carbEntries++;
      }
      if (event.bolusUnits) {
        to.bolusStarts++;
      }
    }
  }
  return elapsed.coverageQuality === 'adequate' && durations.below70 > 0
    ? {
        startMs: period.startMs,
        below70: durations.below70,
        below54: durations.below54,
      }
    : undefined;
}

const pct = (t: Totals, key: Metric) =>
  (100 * t.durationMs[key]) / t.observedMs;

function describe(t: Totals, logsComplete: boolean) {
  const coverage = (100 * t.observedMs) / t.possibleMs;
  return {
    possibleMinutes: minutes(t.possibleMs),
    ...(t.failedDays && !t.observedMs
      ? {}
      : {
          observedMinutes: minutes(t.observedMs),
          coveragePercent: roundTo(coverage),
        }),
    ...(t.failedDays > 0 && {failedGlucoseDays: t.failedDays}),
    daysObserved: t.daysObserved,
    daysAdequate: t.daysAdequate,
    quality:
      t.failedDays && !t.observedMs
      ? 'unavailable'
      : !t.observedMs
      ? 'no-data'
      : coverage < MINIMUM_ADEQUATE_COVERAGE_PERCENT
      ? 'sparse'
      : t.daysAdequate < 3
      ? 'short'
      : 'adequate',
    ...(t.observedMs > 0 && {
      minutes: values(key => minutes(t.durationMs[key])),
      percent: values(key => roundTo(pct(t, key))),
      daysWithAny: t.daysWithAny,
      daysWithBothBelow70AndAboveTarget: t.daysWithBothBelow70AndAboveTarget,
    }),
    ...(logsComplete && {
      logged: {carbEntries: t.carbEntries, bolusStarts: t.bolusStarts},
    }),
  };
}

/** Accumulate whole local days. Relative calendar positions stay fixed across DST. */
export function createChatComparison(
  period: DailyOverviewPeriod,
  thresholds: TrendsRangeThresholds,
  reviewPeriod?: ReviewPeriod,
  overnight = false,
) {
  assertTrendsRangeThresholds(thresholds);
  const days = differenceInCalendarDays(period.endMs, period.startMs);
  const startMs = moveLocalDay(period.startMs, -days);
  const dates = (from: number, until: number) => ({
    startDate: localDate(from),
    endDate: localDate(until - 1),
    days,
    daysWithLogRead: 0,
  });
  const previous = dates(startMs, period.startMs);
  const current = dates(period.startMs, period.endMs);
  const bands = overnight
    ? AGP_COMPARISON_WINDOWS.filter(w => w.key === 'overnight')
    : [{startMinute: 0, endMinute: 1440}, ...AGP_COMPARISON_WINDOWS];
  const windows = bands.map(({startMinute, endMinute}) => ({
    startMinute,
    endMinute,
    localHours: clock(startMinute) + '–' + clock(endMinute),
    previous: totals(),
    current: totals(),
    lowDays: [] as LowDay[],
    days: [] as Parameters<typeof aroundChange>[0],
    logs: {assessed: 0, bolus: 0, carbs: 0, both: 0},
  }));
  return {
    startMs,
    addDay(
      day: DailyOverviewPeriod,
      readings: readonly TrendsGlucoseSample[] | undefined,
      events: ReturnType<typeof treatmentFacts> | undefined,
    ) {
      const isPrevious = day.startMs < period.startMs;
      const datesForDay = isPrevious ? previous : current;
      if (events) {
        datesForDay.daysWithLogRead++;
      }
      const samples = prepareTrendsSampleSet({
        period: {startMs: day.startMs - cadence, endMs: day.endMs},
        expectedSampleIntervalMs: cadence,
        samples: (readings ?? []).filter(s => isDailyGlucoseValue(s.valueMgDl)),
      }).validSamples;
      const at = (minute: number) =>
        new Date(day.startMs).setHours(0, minute, 0, 0);
      for (const w of windows) {
        const target = isPrevious ? w.previous : w.current;
        if (!readings) {
          target.failedDays++;
        }
        const lowDay = addWindow(
          target,
          {startMs: at(w.startMinute), endMs: at(w.endMinute)},
          samples,
          events,
          thresholds,
          reviewPeriod
            ? {
                days: w.days,
                logs: w.logs,
                dayStart: day.startMs,
                previous: isPrevious,
                includesEvening: overnight,
              }
            : undefined,
        );
        if (!isPrevious && lowDay) {
          w.lowDays.push(lowDay);
          w.lowDays.sort(
            (a, b) =>
              b.below70 - a.below70 ||
              b.below54 - a.below54 ||
              b.startMs - a.startMs,
          );
          if (w.lowDays.length > 2) {
            w.lowDays.pop();
          }
        }
      }
    },
    finish: () => ({
      source: 'Nightscout',
      thresholdsMgDl: thresholds,
      previous,
      current,
      ...(overnight && {localHours: windows[0]!.localHours}),
      interpretation:
        'Local calendar dates. failedGlucoseDays means retrieval failed, not absent sensor use. Percent of observed CGM time only. Below54 is included in below70. Days with any time in a band are not episodes. Log counts are entries, not meals or doses. No causal inference. Change is current minus previous, only with at least 70% coverage and 3 adequately observed days on each side.',
      windows: windows.map(w => {
        const before = describe(w.previous, previous.daysWithLogRead === days);
        const after = describe(w.current, current.daysWithLogRead === days);
        return {
          localHours: w.localHours,
          ...(reviewPeriod &&
            after.quality === 'adequate' && {
              priorLogs: w.logs,
              profileComparison: aroundChange(w.days, reviewPeriod),
            }),
          previous: before,
          current: {
            ...after,
            ...(after.quality === 'adequate' &&
              w.lowDays.length > 0 && {
                datesWithMostMinutesBelow70: w.lowDays.map(d =>
                  localDate(d.startMs),
                ),
              }),
          },
          ...(!w.previous.failedDays &&
            !w.current.failedDays &&
            before.quality === 'adequate' &&
            after.quality === 'adequate' && {
              changePercentagePoints: values(key =>
                roundTo(pct(w.current, key) - pct(w.previous, key)),
              ),
            }),
        };
      }),
    }),
  };
}
