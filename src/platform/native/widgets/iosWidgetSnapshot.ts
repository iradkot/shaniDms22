import {
  buildDailyOverview,
  getLocalDayPeriod,
  type DailyOverviewSourceSnapshot,
} from '../../../modules/dailyOverview';
import {
  decodeForecastDeviceStatus,
  futureLoopPoints,
  type ForecastReading,
} from '../../../modules/glucoseForecast';
import type {MealSnapshot} from '../../../modules/journal';
import {isRecord} from '../../../modules/shared/values';
import {
  compactGlucoseRanges,
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  isDailyGlucoseValue,
  type TrendsGlucoseSample,
  type TrendsRangeThresholds,
} from '../../../modules/trends';
import {recordedInsulinDisplay} from '../../../product/dailyOverview/dailyOverviewPresentation';
import {glucoseDirection} from '../../../utils/glucose/direction';
import {selectLatestNightscoutSample} from '../product/latestNightscoutSample';

const HOUR = 3_600_000;
// Retain enough for a three-hour window anchored to the latest sensor time.
export const WIDGET_HISTORY_MS = 3 * HOUR + 15 * 60_000;

export interface WidgetDay {
  readonly asOfMs: number;
  readonly source: DailyOverviewSourceSnapshot;
}

const dailySummary = (
  day: WidgetDay | undefined,
  thresholds: TrendsRangeThresholds,
  now: number,
) => {
  const period = getLocalDayPeriod(now);
  if (!day || day.asOfMs <= period.startMs || day.asOfMs > now) {
    return undefined;
  }
  let overview;
  try {
    overview = buildDailyOverview({
      period,
      asOfMs: day.asOfMs,
      source: day.source,
      thresholds,
      expectedSampleIntervalMs: DEFAULT_DAILY_CGM_INTERVAL_MS,
    });
  } catch {
    // A malformed daily amount must not prevent independent sensor updates.
    return undefined;
  }
  const insulin = recordedInsulinDisplay(overview.insulinSummary);
  // A failed range read can return an older cache. Do not restamp it as today.
  const fresh = overview.glucoseFreshness.kind === 'fresh';
  const ranges =
    fresh && overview.ranges
      ? compactGlucoseRanges(overview.ranges)
      : undefined;
  return {
    startMs: period.startMs,
    asOfMs: day.asOfMs,
    lowPercent: ranges?.lowPercent,
    inRangePercent: ranges?.targetPercent,
    highPercent: ranges?.highPercent,
    coveragePercent: fresh ? overview.coveragePercent : undefined,
    bolus: insulin.bolus,
    basal: insulin.displayedBasal,
    basalEstimated: insulin.showEstimatedBasal,
    basalPartial:
      insulin.displayedBasal !== undefined &&
      !insulin.basalComplete &&
      !insulin.showEstimatedBasal,
  };
};

/** Only Loop's published pair, with the same source clocks as the Android widget. */
const publishedLoop = (
  status: unknown,
  glucose: ForecastReading,
  now: number,
) => {
  const row = decodeForecastDeviceStatus(status);
  const start = row?.loopPrediction?.startMs;
  const values = row?.loopPrediction?.values;
  if (
    !row?.loopTimestampMs ||
    !start ||
    !values ||
    values.length < 3 ||
    values.slice(0, 3).some(value => value < 10) ||
    Math.abs(start - glucose.ts) > 60_000 ||
    glucose.sgv < 39 ||
    glucose.sgv > 400
  ) {
    return undefined;
  }
  const [first, second] = futureLoopPoints(row, now);
  if (first?.ts !== start + 300_000 || second?.ts !== start + 600_000) {
    return undefined;
  }
  return {
    sourceMs: Math.min(row.ts, row.loopTimestampMs, start),
    glucoseMs: glucose.ts,
    points: [first, second],
  };
};

export const widgetHistory = (
  previous: readonly ForecastReading[],
  samples: readonly TrendsGlucoseSample[],
  now: number,
) => {
  const values = new Map<number, number>();
  const add = (ts: number, sgv: number) => {
    if (
      Number.isSafeInteger(ts) &&
      ts > 0 &&
      ts >= now - WIDGET_HISTORY_MS &&
      ts <= now &&
      isDailyGlucoseValue(sgv)
    ) {
      values.set(ts, Math.round(sgv));
    }
  };
  previous.forEach(({ts, sgv}) => add(ts, sgv));
  samples.forEach(({timestampMs, valueMgDl}) => add(timestampMs, valueMgDl));
  return Array.from(values, ([ts, sgv]) => ({ts, sgv}))
    .sort((a, b) => a.ts - b.ts)
    .slice(-240);
};

/** Allow-list the extension payload. No identifiers, free text or connection data. */
export const buildIosWidgetSnapshot = (input: {
  readonly now: number;
  readonly locale: 'he' | 'en';
  readonly thresholds: TrendsRangeThresholds;
  readonly latest: unknown;
  readonly readFailed: boolean;
  readonly history: readonly ForecastReading[];
  readonly today: WidgetDay | undefined;
  readonly meals:
    | readonly Pick<MealSnapshot, 'mealStart' | 'mealCarbohydrates'>[]
    | undefined;
}) => {
  const {now, latest, thresholds} = input;
  const sample = selectLatestNightscoutSample(latest, now);
  const history = widgetHistory(
    input.history,
    sample?.date === undefined
      ? []
      : [{timestampMs: sample.date, valueMgDl: sample.sgv}],
    now,
  );
  const last = history[history.length - 1];
  const matched =
    sample &&
    last &&
    sample.date === last.ts &&
    Math.round(sample.sgv) === last.sgv;
  const historyStale =
    input.readFailed ||
    (matched
      ? sample.staleLevel === 'very-stale'
      : input.today?.source.glucoseFreshness?.kind !== 'fresh');
  const symbol =
    matched && !historyStale
      ? glucoseDirection(sample.direction)?.symbol
      : undefined;
  return {
    version: 1,
    generatedAtMs: now,
    locale: input.locale,
    low: thresholds.targetMinMgDl,
    high: thresholds.targetMaxMgDl,
    history,
    historyStale,
    trend: symbol === '↑↑' ? '⇈' : symbol === '↓↓' ? '⇊' : symbol,
    iob:
      sample?.iobTimestampMs && sample.iob !== undefined
        ? {ts: sample.iobTimestampMs, value: sample.iob}
        : undefined,
    cob:
      sample?.cobTimestampMs && sample.cob !== undefined
        ? {ts: sample.cobTimestampMs, value: sample.cob}
        : undefined,
    loop:
      matched && !historyStale && isRecord(latest)
        ? publishedLoop(latest.deviceStatus, last, now)
        : undefined,
    dailyPending: input.today === undefined,
    daily: dailySummary(input.today, thresholds, now),
    meals: input.meals
      ?.flatMap(({mealStart, mealCarbohydrates}) => {
        const carbs = mealCarbohydrates?.grams;
        return Number.isSafeInteger(mealStart) &&
          mealStart <= now &&
          mealStart > now - 24 * HOUR &&
          carbs !== undefined &&
          Number.isFinite(carbs) &&
          carbs > 0
          ? [{ts: mealStart, carbs}]
          : [];
      })
      .slice(0, 3),
  };
};
