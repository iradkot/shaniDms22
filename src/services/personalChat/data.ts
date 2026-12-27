import {formatISO, parseISO} from 'date-fns';
import {
  buildDailyOverview,
  getLocalDayPeriod,
  moveLocalDay,
  type DailyInsulinSummary,
  type DailyInsulinSourceSummary,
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
import {
  fresh,
  nightEnd,
  overnightHours,
  readGlucoseDays,
  type ChatGlucoseRange,
} from './glucoseDays';
import {lookbackMinutes} from './lowReadings';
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
  readonly glucose: Read<ChatGlucoseRange>;
  readonly treatments: Read<RecordedTreatmentRange>;
  readonly profile: Read<EstimatedBasalProfile | undefined>;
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
    const overnight =
      request.kind !== 'summary' && options?.eventHours === overnightHours;
    const calendarEnd = moveLocalDay(lastDay, 1);
    const cutoff = overnight ? nightEnd(lastDay) : calendarEnd;
    if (
      (request.kind !== 'summary' &&
        request.kind !== 'events' &&
        request.kind !== 'compare') ||
      (request.kind === 'compare' && cutoff > asOfMs) ||
      lastDay < startMs ||
      lastDay >= asOfMs ||
      lastDay > moveLocalDay(startMs, request.kind === 'events' ? 0 : 30)
    ) {
      throw new RangeError(
        'Request 1 to 31 days of history or one day of events.',
      );
    }
    const endMs = Math.min(cutoff, asOfMs);
    const comparison =
      request.kind === 'compare'
        ? createChatComparison(
            {startMs, endMs: calendarEnd},
            ports.thresholds,
            options?.reviewPeriod,
            overnight,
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
    let cursor = firstDay;
    while (cursor < endMs) {
      assertActive();
      const nextWeek = moveLocalDay(cursor, 7);
      const until = Math.min(
        overnight ? nightEnd(moveLocalDay(cursor, 6)) : nextWeek,
        endMs,
      );
      const carry = overnight ? lookbackMinutes * 60_000 : 0;
      const [byDay, treatments] = await Promise.all([
        readGlucoseDays(
          cursor,
          until,
          overnight,
          (from, through) => ports.glucose(from, through, signal),
          assertActive,
        ),
        // For comparisons include the prior evening only for night reviews.
        ports
          .treatments(
            comparison ? cursor - carry : moveLocalDay(cursor, -8),
            until - 1,
            signal,
          )
          .then(fresh)
          .catch(() => undefined),
      ]);
      assertActive();
      hasRead ||= Boolean(byDay.size || treatments);
      const observedAtMs = Math.min(
        asOfMs,
        treatments?.freshness.fetchedAtMs ?? asOfMs,
      );
      // A profile is only relevant when the shared calculator detects unrecorded basal.
      let profile: Promise<EstimatedBasalProfile | undefined> | undefined;
      const batchStart = cursor;
      const loadProfile = async () => {
        assertActive();
        profile ??= ports
          .profile(batchStart, until - 1, signal)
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
        const window = {
          startMs: cursor,
          endMs: Math.min(overnight ? nightEnd(cursor) : period.endMs, until),
        };
        const glucose = byDay.get(cursor);
        if (comparison) {
          comparison.addDay(
            period,
            glucose,
            treatments && observedAtMs >= window.endMs
              ? treatmentFacts(
                  treatments.records,
                  {startMs: cursor - carry, endMs: window.endMs},
                  observedAtMs,
                )
              : undefined,
          );
          cursor = period.endMs;
          continue;
        }
        const glucoseSamples = glucose ?? [];
        samples.push(
          ...glucoseSamples.filter(
            row =>
              row.timestampMs >= (cursor === startMs ? cursor - cadence : cursor),
          ),
        );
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
          asOfMs: window.endMs,
          thresholds: ports.thresholds,
          expectedSampleIntervalMs: cadence,
          source: {glucoseSamples, insulinSummary},
        });
        insulin.push(daily.insulinSummary);
        const day = chatDay({
          daily,
          glucoseSamples,
          glucoseReadFailed: !glucose,
          observedAtMs,
          window,
          treatments: treatments?.records,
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
    if (!hasRead && !comparison) {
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
      ...(overnight && {localHours: overnightHours}),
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
