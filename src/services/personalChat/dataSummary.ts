import {formatISO} from 'date-fns';
import {
  finiteSum,
  explicitEstimatedTotal,
  type DailyOverview,
  type DailyOverviewPeriod,
  type DailyInsulinSummary,
} from '../../modules/dailyOverview';
import {roundTo} from '../../modules/shared/roundTo';
import {
  buildElapsedGlucoseSummary,
  buildTrendsDescriptiveSummary,
  DEFAULT_DAILY_CGM_INTERVAL_MS as cadence,
  isDailyGlucoseValue,
  type TrendsGlucoseSample,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import {
  deduplicateInsulinRecords,
  getFinalizedRecordedBolus,
  getInsulinStartMs,
  parseInsulinNumber,
} from '../insulin/recordedInsulin';
import {describeLowReadings, lookbackMinutes} from './lowReadings';
import {overnightHours} from './glucoseDays';

const rounded = (amount: number | undefined) =>
  amount === undefined ? undefined : roundTo(amount, 3);

function insulinFacts(summary: DailyInsulinSummary) {
  if (summary.quality === 'unavailable') {
    return {quality: summary.quality};
  }
  return {
    quality: summary.quality,
    recordedBasalUnits: rounded(summary.basalUnits),
    bolusUnits: rounded(summary.bolusUnits),
    // Never round incomplete coverage up to 100%.
    basalCoveragePercent:
      Math.floor((summary.basalCoveragePercent ?? 100) * 100) / 100,
    totalUnits:
      summary.quality === 'available' ? summary.totalUnits : undefined,
    estimatedBasalUnits: rounded(summary.estimatedBasalUnits),
    estimatedTotalUnits: rounded(summary.estimatedTotalUnits),
  };
}

export function treatmentFacts(
  treatments: readonly Record<string, unknown>[],
  window: DailyOverviewPeriod,
  observedAtMs: number,
) {
  return deduplicateInsulinRecords(treatments)
    .flatMap(row => {
      const at = getInsulinStartMs(row);
      if (
        row.deleted === true ||
        row.isValid === false ||
        row.mutable === true ||
        row.isMutable === true ||
        !Number.isFinite(at) ||
        at < window.startMs ||
        at >= window.endMs ||
        at > observedAtMs
      ) {
        return [];
      }
      const carbs = parseInsulinNumber(row.carbs);
      const bolus = getFinalizedRecordedBolus(row, observedAtMs);
      if (!carbs && !bolus) {
        return [];
      }
      return [
        {
          at,
          carbsGrams: carbs,
          bolusUnits: rounded(bolus?.units),
          ...(bolus && bolus.endMs > at
            ? {bolusEnds: formatISO(bolus.endMs)}
            : {}),
        },
      ];
    })
    .sort((a, b) => a.at - b.at);
}

interface ChatDayInput {
  readonly daily: DailyOverview;
  readonly window: DailyOverviewPeriod;
  readonly glucoseSamples: readonly TrendsGlucoseSample[];
  readonly glucoseReadFailed: boolean;
  readonly treatments: readonly Record<string, unknown>[] | undefined;
  readonly observedAtMs: number;
  readonly includeEvents: boolean;
  readonly eventHours?: string;
}

function eventGlucose(
  input: ChatDayInput,
  events: ReturnType<typeof treatmentFacts> | undefined,
) {
  const {window, daily, glucoseSamples, glucoseReadFailed, observedAtMs} =
    input;
  const hours = [];
  const readings: TrendsGlucoseSample[] = [];
  const hour = 3_600_000;
  const accepted = glucoseSamples.filter(row =>
    isDailyGlucoseValue(row.valueMgDl),
  );
  // Include the UTC offset so both occurrences of a repeated local hour remain distinct.
  for (let startMs = window.startMs; startMs < window.endMs; startMs += hour) {
    const summary = buildTrendsDescriptiveSummary({
      samples: accepted,
      thresholds: daily.thresholds,
      expectedSampleIntervalMs: cadence,
      period: {startMs, endMs: Math.min(startMs + hour, window.endMs)},
    });
    if (summary.sampleSet.validSampleCount > 0) {
      // Use the same deduplicated in-hour samples as the summary. Timestamps
      // are observations, not the beginning or end of an episode.
      readings.push(...summary.sampleSet.validSamples);
      const firstAt = (value: number | undefined) => {
        const match = summary.sampleSet.validSamples.find(
          s => s.valueMgDl === value,
        );
        return match && formatISO(match.timestampMs);
      };
      hours.push({
        from: formatISO(startMs),
        count: summary.sampleSet.validSampleCount,
        mean: summary.meanGlucoseMgDl,
        min: summary.minimumGlucoseMgDl,
        max: summary.maximumGlucoseMgDl,
        firstMinAt: firstAt(summary.minimumGlucoseMgDl),
        firstMaxAt: firstAt(summary.maximumGlucoseMgDl),
      });
    }
  }
  return {
    hourlyGlucoseMgDl: hours,
    lowReadings: describeLowReadings({
      readings,
      daily,
      events,
      ...(input.eventHours === overnightHours && {
        overnightRecords: input.treatments,
      }),
      glucoseReadFailed,
      observedAtMs,
    }),
  };
}

export function chatDay(input: ChatDayInput) {
  const {daily, window, treatments, observedAtMs} = input;
  const events = treatments && treatmentFacts(treatments, window, observedAtMs);
  const loggedCarbs = events?.filter(event => event.carbsGrams !== undefined);
  // Filter before the event cap so high-volume days don't lose the evening
  // timeline. Hour labels are local, including both hours on a DST rollback.
  const focus = input.eventHours;
  const fromHour = focus ? Math.max(0, Number(focus.slice(0, 2)) - 3) : 0;
  const untilHour = focus ? Number(focus.slice(-5, -3)) : 24;
  const inWindow = (hour: number) => hour >= fromHour && hour < untilHour;
  const timeline = focus
    ? events?.filter(row => inWindow(new Date(row.at).getHours()))
    : events;
  const prior =
    focus === overnightHours && treatments
      ? treatmentFacts(
          treatments,
          {
            startMs: window.startMs - lookbackMinutes * 60000,
            endMs: window.endMs,
          },
          observedAtMs,
        )
      : events;
  const detail = input.includeEvents ? eventGlucose(input, prior) : undefined;
  if (focus && detail) {
    detail.hourlyGlucoseMgDl = detail.hourlyGlucoseMgDl.filter(row =>
      inWindow(Number(row.from.slice(11, 13))),
    );
    detail.lowReadings.examples = detail.lowReadings.examples.filter(
      row =>
        row.at.slice(11, 16) >= focus.slice(0, 5) &&
        row.at.slice(11, 16) < focus.slice(-5),
    );
  }
  return {
    date: formatISO(window.startMs, {representation: 'date'}),
    ...(daily.isPartialDay && {partialDay: true}),
    glucoseMgDl: {
      ...(!input.glucoseReadFailed && {
        samples: daily.validSampleCount,
        coveragePercent: daily.coveragePercent,
      }),
      quality: input.glucoseReadFailed ? 'unavailable' : daily.coverageQuality,
      ranges: daily.ranges,
      mean: daily.meanGlucoseMgDl,
      min: daily.minimumGlucoseMgDl,
      max: daily.maximumGlucoseMgDl,
      cvPercent: daily.coefficientOfVariationPercent,
    },
    insulin: insulinFacts(daily.insulinSummary),
    loggedCarbsGrams: loggedCarbs?.length
      ? rounded(loggedCarbs.reduce((sum, row) => sum + row.carbsGrams!, 0))
      : undefined,
    ...(detail
      ? {
          ...detail,
          ...(focus && {
            timeline: {
              focus,
              fromLocalHour: fromHour,
              untilLocalHourExclusive: untilHour,
            },
          }),
          loggedEventsCount: events?.length,
          loggedEvents: timeline
            ?.slice(0, 80)
            .map(row => ({...row, at: formatISO(row.at)})),
          ...(timeline && timeline.length > 80 ? {eventsTruncated: true} : {}),
        }
      : {}),
  };
}

/** Weight ranges by observed time. Only report totals covering every requested day. */
export function chatPeriod(
  days: readonly ReturnType<typeof chatDay>[],
  insulin: readonly DailyInsulinSummary[],
  samples: readonly TrendsGlucoseSample[],
  period: DailyOverviewPeriod,
  thresholds: TrendsRangeThresholds,
) {
  const input = {
    samples: samples.filter(sample => isDailyGlucoseValue(sample.valueMgDl)),
    period,
    thresholds,
    expectedSampleIntervalMs: cadence,
  };
  const elapsed = buildElapsedGlucoseSummary(input);
  const glucose = buildTrendsDescriptiveSummary(input);
  const sum = (values: readonly (number | undefined)[]) =>
    values.every((value): value is number => value !== undefined)
      ? rounded(values.reduce((total, value) => total + value, 0))
      : undefined;
  // Sum the unrounded amounts. Rounding each day's total first accumulates
  // error, especially for deliveries spanning two days.
  const total = (day: DailyInsulinSummary) =>
    day.quality === 'available'
      ? finiteSum(day.basalUnits, day.bolusUnits)
      : undefined;
  const totalUnits = sum(insulin.map(total));
  const failedGlucoseDays = days.filter(
    day => day.glucoseMgDl.quality === 'unavailable',
  ).length;
  const unavailable = failedGlucoseDays && !elapsed.observedMs;
  return {
    glucoseMgDl: {
      mean: glucose.meanGlucoseMgDl,
      ranges: elapsed.ranges,
      ...(failedGlucoseDays > 0 && {failedGlucoseDays}),
      ...(!unavailable && {coveragePercent: elapsed.coveragePercent}),
      quality: unavailable ? 'unavailable' : elapsed.coverageQuality,
    },
    insulin: {
      totalUnits,
      estimatedTotalUnits:
        totalUnits === undefined
          ? sum(insulin.map(day => total(day) ?? explicitEstimatedTotal(day)))
          : undefined,
      bolusUnits: sum(
        insulin.map(day =>
          day.quality === 'unavailable' ? undefined : day.bolusUnits,
        ),
      ),
    },
    loggedCarbsGrams: sum(days.map(day => day.loggedCarbsGrams)),
  };
}
