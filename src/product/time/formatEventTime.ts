import type {DestinationLocale} from '../destinations';

const clockOptions = {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
} as const;

const dateLocale = (locale: DestinationLocale) =>
  locale === 'he' ? 'he-IL' : 'en-GB';

/** Local event times follow the device zone. Report periods use a fixed offset. */
export const formatTime = (
  timestampMs: number,
  locale: DestinationLocale,
): string =>
  new Intl.DateTimeFormat(dateLocale(locale), clockOptions).format(
    new Date(timestampMs),
  );

export const formatDateTime = (
  timestampMs: number,
  locale: DestinationLocale,
): string =>
  new Intl.DateTimeFormat(dateLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...clockOptions,
  }).format(new Date(timestampMs));
