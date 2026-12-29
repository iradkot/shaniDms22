import {formatISO, parseISO} from 'date-fns';
import {
  buildDailyOverview,
  getLocalDayPeriod,
  moveLocalDay,
  type DailyInsulinSummary,
  type DailyInsulinSourceSummary,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS as cadence,
  type TrendsGlucoseSample,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import type {RecordedTreatmentRange} from '../insulin/createRecordedInsulinDataSource';
import type {EstimatedBasalProfile} from '../insulin/estimatedBasal';
import {
  assertDailyReadActive,
  yieldForNavigation,
} from '../insulin/loadDailyInsulinComparison';
import {summarizeInsulinWindow} from '../insulin/summarizeInsulinWindow';
import type {ReviewPeriod} from './reviewFacts';
import {createChatComparison} from './dataComparison';
import {chatDay, chatPeriod, treatmentFacts} from './dataSummary';

export interface ChatDataRequest {
  readonly kind: 'summary' | 'events' | 'compare';
  /** Both dates are inclusive, in the local calendar used by Daily Overview. */
  readonly startDate: string;
  readonly endDate: string;
}

export type ChatData = (
  request: ChatDataRequest,
  signal: AbortSignal,
  options?: {
    allowProfileEstimates: boolean;
    focusLowReadings: boolean;
    eventHours?: string;
    reviewPeriod?: ReviewPeriod;
  },
) => Promise<unknown>;

type Read<T> = (
  startMs: number,
  endInclusiveMs: number,
  signal: AbortSignal,
) => Promise<T>;

interface ChatDataPorts {
  readonly assertCurrentSource: () => void;
  readonly thresholds: TrendsRangeThresholds;
  readonly now?: () => number;
  readonly glucose: Read<
    Omit<RecordedTreatmentRange, 'records'> & {
      readonly records: readonly {
        readonly date: number;
        readonly sgv: number;
      }[];
    }
  >;
  readonly treatments: Read<RecordedTreatmentRange>;
  readonly profile: Read<EstimatedBasalProfile | undefined>;
}

/** Keep a long history read from flooding Nightscout with requests. */
const maxConcurrentBatches = 3;

/** Run at most `limit` tasks at a time and keep results in input order. */
async function mapInOrder<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, worker));
  return results;
}

/**
 * Give each local day its own samples in one pass. A day also gets the cadence
 * before midnight, because a carry-in reading can cover its first minutes.
 * Source order is kept: deduplication uses the first of equal timestamps.
 */
function samplesByDay(
  samples: readonly TrendsGlucoseSample[],
  startMs: number,
  endMs: number,
) {
  const days: {
    startMs: number;
    endMs: number;
    samples: TrendsGlucoseSample[];
  }[] = [];
  for (let day = startMs; day < endMs; ) {
    const period = getLocalDayPeriod(day);
    days.push({...period, samples: []});
    day = period.endMs;
  }
  for (const sample of samples) {
    const at = sample.timestampMs;
    for (const day of days) {
      if (at >= day.startMs - cadence && at < day.endMs) {
        day.samples.push(sample);
      }
    }
  }
  return new Map(days.map(day => [day.startMs, day.samples]));
}

const localChatDate = (ms: number) => formatISO(ms, {representation: 'date'});

function parseDay(date: string) {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const ms = parseISO(date).getTime();
    if (ms > 0 && localChatDate(ms) === date) {
      return ms;
    }
  }
  throw new RangeError('Use a valid local date (YYYY-MM-DD).');
}

const fresh = <T extends Omit<RecordedTreatmentRange, 'records'>>(
  range: T | undefined,
) =>
  range?.freshness.kind === 'fresh' &&
  Number.isFinite(range.freshness.fetchedAtMs) &&
  range.complete !== false
    ? range
    : undefined;

/**
 * Request only historical measurements, with a single cutoff across the turn.
 * Read one week at a time to fit both Nightscout transports, then reuse the
 * daily calculations. No URLs, IDs, profiles, free text or raw records leave
 * the data adapter.
 */
export const createChatData =
  (ports: ChatDataPorts): ChatData =>
  async (request, signal, options) => {
    const asOfMs = (ports.now ?? Date.now)();
    const startMs = parseDay(request.startDate);
    const lastDay = parseDay(request.endDate);
    if (
      (request.kind !== 'summary' &&
        request.kind !== 'events' &&
        request.kind !== 'compare') ||
      (request.kind === 'compare' && moveLocalDay(lastDay, 1) > asOfMs) ||
      lastDay < startMs ||
      lastDay >= asOfMs ||
      lastDay > moveLocalDay(startMs, request.kind === 'events' ? 0 : 30)
    ) {
      throw new RangeError(
        'Request 1 to 31 days of history or one day of events.',
      );
    }
    const endMs = Math.min(moveLocalDay(lastDay, 1), asOfMs);
    const comparison =
      request.kind === 'compare'
        ? createChatComparison(
            {startMs, endMs},
            ports.thresholds,
            options?.reviewPeriod,
          )
        : undefined;
    const assertActive = () => {
      assertDailyReadActive(signal);
      ports.assertCurrentSource();
    };
    const days: ReturnType<typeof chatDay>[] = [];
    const samples: TrendsGlucoseSample[] = [];
    const insulin: DailyInsulinSummary[] = [];
    let hasRead = false;
    const firstDay = comparison?.startMs ?? startMs;
    const bounds: {from: number; until: number}[] = [];
    for (let from = firstDay; from < endMs; ) {
      const until = Math.min(moveLocalDay(from, 7), endMs);
      bounds.push({from, until});
      from = until;
    }
    const batches = await mapInOrder(
      bounds,
      maxConcurrentBatches,
      async ({from, until}) => {
        assertActive();
        const [glucose, treatments] = await Promise.all([
          ports
            .glucose(from - cadence, until - 1, signal)
            .then(fresh)
            .catch(() => undefined),
          // Carry-in matches the daily display, including basal spans crossing midnight.
          ports
            .treatments(
              comparison ? from : moveLocalDay(from, -8),
              until - 1,
              signal,
            )
            .then(fresh)
            .catch(() => undefined),
        ]);
        assertActive();
        return {from, until, glucose, treatments};
      },
    );
    for (const {from, until, glucose, treatments} of batches) {
      let cursor = from;
      assertActive();
      hasRead ||= Boolean(glucose || treatments);
      const glucoseSamples = (glucose?.records ?? []).map(row => ({
        timestampMs: row.date,
        valueMgDl: row.sgv,
      }));
      if (!comparison) {
        const since = from === startMs ? from - cadence : from;
        for (const row of glucoseSamples) {
          if (row.timestampMs >= since && row.timestampMs < until) {
            samples.push(row);
          }
        }
      }
      const glucoseByDay = samplesByDay(glucoseSamples, from, until);
      const observedAtMs = Math.min(
        asOfMs,
        treatments?.freshness.fetchedAtMs ?? asOfMs,
      );
      // Deduplicate and parse the logs once. Each day then selects its own.
      const batchEvents =
        treatments &&
        treatmentFacts(
          treatments.records,
          {startMs: from, endMs: until},
          observedAtMs,
        );
      const eventsIn = ({startMs: since, endMs: before}: DailyOverviewPeriod) =>
        batchEvents?.filter(event => event.at >= since && event.at < before);
      // A profile is only relevant when the shared calculator detects unrecorded basal.
      let profile: Promise<EstimatedBasalProfile | undefined> | undefined;
      const loadProfile = async () => {
        assertActive();
        profile ??= ports
          .profile(from, until - 1, signal)
          .catch(() => undefined);
        const result = await profile;
        assertActive();
        return result;
      };
      while (cursor < until) {
        if (cursor > firstDay) {
          await yieldForNavigation(signal);
          assertActive();
        }
        const period = getLocalDayPeriod(cursor);
        const window = {startMs: cursor, endMs: Math.min(period.endMs, until)};
        const daySamples = glucoseByDay.get(period.startMs) ?? [];
        if (comparison) {
          comparison.addDay(
            period,
            glucose && glucose.freshness.fetchedAtMs >= period.endMs
              ? daySamples
              : [],
            observedAtMs >= period.endMs ? eventsIn(period) : undefined,
          );
          cursor = period.endMs;
          continue;
        }
        const insulinSummary: DailyInsulinSourceSummary = treatments
          ? await summarizeInsulinWindow(
              treatments.records,
              window,
              observedAtMs,
              options?.allowProfileEstimates === false
                ? undefined
                : loadProfile,
            )
          : {quality: 'unavailable'};
        assertActive();
        const daily = buildDailyOverview({
          period,
          asOfMs,
          thresholds: ports.thresholds,
          expectedSampleIntervalMs: cadence,
          source: {glucoseSamples: daySamples, insulinSummary},
        });
        insulin.push(daily.insulinSummary);
        const day = chatDay({
          daily,
          glucoseSamples: daySamples,
          glucoseReadFailed: !glucose,
          observedAtMs,
          window,
          events: eventsIn(window),
          includeEvents: request.kind === 'events',
          ...(options?.eventHours && {eventHours: options.eventHours}),
        });
        // For targeted follow-ups send the selected samples with their prior
        // logs, not two days of redundant hourly tables and raw event lists.
        if (options?.focusLowReadings && request.kind === 'events') {
          delete day.hourlyGlucoseMgDl;
          delete day.loggedEvents;
          delete day.eventsTruncated;
        }
        days.push(day);
        cursor = window.endMs;
      }
    }
    assertActive();
    if (!hasRead) {
      throw new Error('Nightscout history unavailable.');
    }
    if (comparison) {
      return comparison.finish();
    }
    return {
      source: 'Nightscout',
      fromLocal: formatISO(startMs),
      untilLocalExclusive: formatISO(endMs),
      thresholdsMgDl: ports.thresholds,
      interpretation:
        'Past records only. Missing values are unknown. Partial basal is a recorded subtotal. Estimates use profile history and do not establish delivery. Carbs are logged entries only.',
      ...(days.length > 1
        ? {
            period: chatPeriod(
              days,
              insulin,
              samples,
              {startMs, endMs},
              ports.thresholds,
            ),
          }
        : {}),
      days,
    };
  };
