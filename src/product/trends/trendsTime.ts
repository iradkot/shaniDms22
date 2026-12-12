import type {TrendsPeriod} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';

const MINUTE_MS = 60 * 1000;

/** Format the reporting offset exactly once, independent of the device's time zone. */
export const formatReportDate = (
  timestampMs: number,
  locale: DestinationLocale,
  timeZoneOffsetMinutes: number,
  includeTime = false,
): string =>
  new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: includeTime ? '2-digit' : undefined,
    minute: includeTime ? '2-digit' : undefined,
    timeZone: 'UTC',
  }).format(new Date(timestampMs + timeZoneOffsetMinutes * MINUTE_MS));

export const formatReportRange = (
  period: TrendsPeriod,
  locale: DestinationLocale,
  timeZoneOffsetMinutes: number,
): string =>
  `${formatReportDate(
    period.startMs,
    locale,
    timeZoneOffsetMinutes,
  )} – ${formatReportDate(period.endMs, locale, timeZoneOffsetMinutes)}`;

export const formatOffset = (timeZoneOffsetMinutes: number): string => {
  const sign = timeZoneOffsetMinutes >= 0 ? '+' : '−';
  const absolute = Math.abs(timeZoneOffsetMinutes);
  return `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(
    absolute % 60,
  ).padStart(2, '0')}`;
};
