import type {
  ActivityPhaseKey,
  ActivityRepeatedObservation,
} from '../../modules/eventOutcomes';
import type {ActivitiesLocale} from './selectors';

export const PHASE_KEYS: readonly ActivityPhaseKey[] = [
  'during',
  'after',
  'late',
];

export const PHASE_LABELS: Readonly<
  Record<ActivitiesLocale, Readonly<Record<ActivityPhaseKey, string>>>
> = {
  en: {
    during: 'During',
    after: '2 h after',
    late: '6–12 h after',
  },
  he: {
    during: 'בזמן הפעילות',
    after: 'שעתיים אחרי',
    late: '6–12 שעות אחרי',
  },
};

/** Left-to-right isolation keeps the sign beside its number in Hebrew text. */
export const signed = (value: number): string => {
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `\u2066${sign}${Math.abs(rounded)}\u2069`;
};

export const formatClock = (timestampMs: number, locale: ActivitiesLocale) =>
  new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));

export const formatDay = (timestampMs: number, locale: ActivitiesLocale) =>
  new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-US', {
    day: 'numeric',
    month: 'short',
  }).format(new Date(timestampMs));

const LOW_COPY = {
  en: {
    during: (low: number, total: number) =>
      `Below 70 during ${low} of ${total} sessions`,
    after: (low: number, total: number) =>
      `Below 70 in the 2 hours after ${low} of ${total} sessions`,
    late: (low: number, total: number) =>
      `Below 70 in the 6–12 hours after ${low} of ${total} sessions`,
    notEnough: (label: string, count: number, minimum: number) =>
      `${label}: not enough yet (${count} of ${minimum} sessions with enough data)`,
  },
  he: {
    during: (low: number, total: number) =>
      `מתחת ל־70 בזמן הפעילות: ב־${low} מתוך ${total} פעילויות`,
    after: (low: number, total: number) =>
      `מתחת ל־70 בשעתיים שאחרי: ב־${low} מתוך ${total} פעילויות`,
    late: (low: number, total: number) =>
      `מתחת ל־70 ב־6–12 השעות שאחרי: ב־${low} מתוך ${total} פעילויות`,
    notEnough: (label: string, count: number, minimum: number) =>
      `${label}: עדיין אין מספיק נתונים (${count} מתוך ${minimum} פעילויות נדרשות)`,
  },
} as const;

export const lowCountLine = (
  observation: ActivityRepeatedObservation,
  key: ActivityPhaseKey,
  locale: ActivitiesLocale,
): {readonly text: string; readonly tone: 'low' | 'clear' | 'unknown'} => {
  const count = observation.lows[key];
  const copy = LOW_COPY[locale];
  return count.status === 'available'
    ? {
        text: copy[key](count.sessionsBelow70, count.sampleSize),
        tone: count.sessionsBelow70 > 0 ? 'low' : 'clear',
      }
    : {
        text: copy.notEnough(
          PHASE_LABELS[locale][key],
          count.sampleSize,
          observation.minimumSampleSize,
        ),
        tone: 'unknown',
      };
};
