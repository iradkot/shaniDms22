import {differenceInCalendarDays, parseISO} from 'date-fns';
import type {ChatComparison} from '../../modules/ai';
import {isRecord} from '../../modules/shared/values';
import {
  isDailyGlucoseValue,
  MINIMUM_ADEQUATE_COVERAGE_PERCENT,
} from '../../modules/trends';
import {AGP_COMPARISON_WINDOWS} from '../agpComparisonIntelligence/comparisonWindows';
import type {ChatDataRequest} from './data';
import {selectLowWindow} from './review';

const percent = (n: unknown): n is number =>
  typeof n === 'number' && n >= 0 && n <= 100;
const target = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && isDailyGlucoseValue(n);
const localDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && +parseISO(s) > 0;

function period(value: unknown): ChatComparison['current'] | undefined {
  if (!isRecord(value)) {
    return;
  }
  const {startDate, endDate, below70, below54, inTarget} = value;
  if (
    !localDate(startDate) ||
    !localDate(endDate) ||
    !percent(below70) ||
    !percent(below54) ||
    below54 > below70 ||
    !percent(inTarget)
  ) {
    return;
  }
  return {startDate, endDate, below70, below54, inTarget};
}

const start = (hours: string) => Number(hours.slice(0, 2)) * 60;
/** The app's fixed bands, in clock order. */
export const CHAT_WINDOW_HOURS = AGP_COMPARISON_WINDOWS.map(
  ({startMinute, endMinute}) =>
    [startMinute, endMinute]
      .map(m => String(m / 60).padStart(2, '0') + ':00')
      .join('–'),
);
const knownHours = (hours: unknown): hours is string =>
  typeof hours === 'string' && CHAT_WINDOW_HOURS.includes(hours);

/** Below this, a strip is mostly gaps and does not show a pattern. */
const MIN_STRIP_WINDOWS = 3;

function shares(value: unknown) {
  if (!isRecord(value) || !percent(value.below70) || !percent(value.inTarget)) {
    return;
  }
  return {below70: value.below70, inTarget: value.inTarget};
}

/** Each band carries its own hours, so dropping a bad one never shifts the
 * others. A repeated band is ambiguous and is dropped as well. */
function dayWindows(value: unknown): ChatComparison['windows'] {
  if (!Array.isArray(value)) {
    return;
  }
  const windows = value.flatMap(item => {
    if (
      !isRecord(item) ||
      !knownHours(item.hours) ||
      value.filter(w => isRecord(w) && w.hours === item.hours).length > 1
    ) {
      return [];
    }
    const previous = shares(item.previous);
    const current = shares(item.current);
    return previous && current ? [{hours: item.hours, previous, current}] : [];
  });
  return windows.length < MIN_STRIP_WINDOWS
    ? undefined
    : windows.sort((a, b) => start(a.hours) - start(b.hours));
}

function matchedHours(value: unknown): ChatComparison['window'] {
  if (!isRecord(value)) {
    return;
  }
  const {hours, current, previous} = value;
  return knownHours(hours) && percent(current) && percent(previous)
    ? {hours, current, previous}
    : undefined;
}

/** Whitelist stored chart values. Local dates survive travel and DST.
 * Corruption of an optional time band must not relabel the full day. */
export function sanitizeComparison(value: unknown): ChatComparison | undefined {
  if (!isRecord(value)) {
    return;
  }
  const {targetMin, targetMax} = value;
  const current = period(value.current);
  const previous = period(value.previous);
  if (
    !current ||
    !previous ||
    !target(targetMin) ||
    !target(targetMax) ||
    targetMin >= targetMax
  ) {
    return;
  }
  const days = (end: string, start: string) =>
    differenceInCalendarDays(parseISO(end), parseISO(start));
  const span = days(current.endDate, current.startDate) + 1;
  if (
    span < 3 ||
    span > 31 ||
    days(current.startDate, previous.endDate) !== 1 ||
    days(current.startDate, previous.startDate) !== span
  ) {
    return;
  }
  const window = matchedHours(value.window);
  const windows = dayWindows(value.windows);
  return {
    targetMin,
    targetMax,
    current,
    previous,
    ...(window && {window}),
    ...(windows && {windows}),
  };
}

const adequate = (v: unknown) =>
  isRecord(v) &&
  v.quality === 'adequate' &&
  isRecord(v.percent) &&
  (v.coveragePercent === undefined ||
    (percent(v.coveragePercent) &&
      v.coveragePercent >= MINIMUM_ADEQUATE_COVERAGE_PERCENT))
    ? v.percent
    : undefined;

function pair(value: unknown, keys: readonly string[]) {
  if (!isRecord(value) || !isRecord(value.changePercentagePoints)) {
    return;
  }
  const current = adequate(value.current);
  const previous = adequate(value.previous);
  if (!current || !previous) {
    return;
  }
  for (const key of keys) {
    const now = current[key];
    const before = previous[key];
    const delta = value.changePercentagePoints[key];
    // Endpoints and changes are independently rounded to hundredths.
    if (
      !percent(now) ||
      !percent(before) ||
      typeof delta !== 'number' ||
      !Number.isFinite(delta) ||
      Math.abs(now - before - delta) > 0.015
    ) {
      return;
    }
  }
  return {current, previous};
}

/** Only a matched local read can supply a chart. A model reply, previous
 * transcript or untrusted API response cannot populate the values. */
export function chatComparison(
  read: ChatDataRequest,
  result: unknown,
): ChatComparison | undefined {
  if (
    read.kind !== 'compare' ||
    !isRecord(result) ||
    result.source !== 'Nightscout' ||
    !isRecord(result.thresholdsMgDl) ||
    !isRecord(result.current) ||
    result.current.startDate !== read.startDate ||
    result.current.endDate !== read.endDate ||
    !isRecord(result.previous) ||
    !Array.isArray(result.windows)
  ) {
    return;
  }
  const whole = result.windows.find(
    w => isRecord(w) && w.localHours === '00:00–24:00',
  );
  const full = pair(whole, ['below70', 'below54', 'inTarget']);
  if (!full) {
    return;
  }
  const selected = selectLowWindow(read, result)?.window;
  const band = selected && selected !== whole && pair(selected, ['below70']);
  return sanitizeComparison({
    targetMin: result.thresholdsMgDl.targetMinMgDl,
    targetMax: result.thresholdsMgDl.targetMaxMgDl,
    current: {
      ...full.current,
      startDate: read.startDate,
      endDate: read.endDate,
    },
    previous: {
      ...full.previous,
      startDate: result.previous.startDate,
      endDate: result.previous.endDate,
    },
    window: band && {
      hours: selected.localHours,
      current: band.current.below70,
      previous: band.previous.below70,
    },
    windows: result.windows.flatMap(w => {
      const both = w !== whole && pair(w, ['below70', 'inTarget']);
      return both ? [{...both, hours: w.localHours}] : [];
    }),
  });
}
