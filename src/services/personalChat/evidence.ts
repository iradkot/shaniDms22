import {differenceInCalendarDays, parseISO} from 'date-fns';
import {MINIMUM_ADEQUATE_COVERAGE_PERCENT} from '../../modules/trends';
import {sanitizeChatChecks} from './checks';

export interface ChatEvidence {
  readonly days: number;
  /** Absent when no sensor data could be read. */
  readonly coveragePercent?: number;
  readonly quality: 'adequate' | 'limited';
}

const compared = /^(?:השוואה לפי שעות|Matched hours)$/;
const summarised = /^(?:סיכום סוכר ואינסולין|Glucose and insulin summary)$/;
const coverage = /^(?:כיסוי חיישן|CGM coverage) (\d{1,3}(?:\.\d+)?)%$/;
const missing = /^(?:נתוני חיישן לא זמינים|CGM unavailable)$/;
const insufficient =
  /^(?:אין מספיק נתונים להשוואה מלאה|Insufficient data for a full comparison)$/;
const dates = /^(\d{4}-\d\d-\d\d)(?: – (\d{4}-\d\d-\d\d))?$/;

function read(fields: readonly string[]): ChatEvidence | undefined {
  const span = dates.exec(fields[2] ?? '');
  if (!span) {
    return;
  }
  const days =
    differenceInCalendarDays(
      parseISO(span[2] ?? span[1]!),
      parseISO(span[1]!),
    ) + 1;
  if (!(days >= 1 && days <= 31)) {
    return;
  }
  // The latest period is always listed before its baseline.
  const baseline = fields.findIndex(f => /^(?:מול |vs )/.test(f));
  const current = baseline < 0 ? fields : fields.slice(0, baseline);
  const match = current.map(f => coverage.exec(f)).find(Boolean);
  const value = match ? Number(match[1]) : undefined;
  if (value === undefined) {
    // An unread source says nothing about how good the data is.
    return fields.some(f => missing.test(f) || insufficient.test(f))
      ? {days, quality: 'limited'}
      : undefined;
  }
  if (value > 100) {
    return;
  }
  return {
    days,
    coveragePercent: value,
    quality:
      value < MINIMUM_ADEQUATE_COVERAGE_PERCENT ||
      fields.some(f => insufficient.test(f))
        ? 'limited'
        : 'adequate',
  };
}

/** Sample size behind an answer, from the app's own saved check lines. They
 * exist even when the data was too thin for a chart, and in older chats.
 * With several unrelated periods no single number would be true. */
export function chatEvidence(checks: unknown): ChatEvidence | undefined {
  const reads = sanitizeChatChecks(checks)
    .map(line => line.split(' · '))
    .filter(fields => fields[0] === 'Nightscout');
  const main = [compared, summarised]
    .map(kind => reads.filter(fields => kind.test(fields[1] ?? '')))
    .find(matches => matches.length);
  return main?.length === 1 ? read(main[0]!) : undefined;
}
