import {formatISO, parseISO} from 'date-fns';
import {isPublicSourceLabel} from '../../../functions/src/shared/chatPublicJson';
import {finiteNumber, isRecord} from '../../modules/shared/values';
import type {ChatRead} from './plan';
import {overnightHours} from './glucoseDays';

export const MAX_CHAT_CHECKS = 8;
export const MAX_CHAT_CHECK_LENGTH = 560;

// Persist the public-facing checks only. Each line is generated below from
// selected fields, never from model commentary, preference text or raw JSON.
const unsafeLine =
  // eslint-disable-next-line no-control-regex -- reject control characters and directional overrides in persisted lines.
  /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069@]|:\/\/|\bwww\.|\b(?:api[ _-]?key|bearer|authorization|password|secret|token|credential)\b|\b(?:sk|ghp)[_-]/i;

export const sanitizeChatChecks = (value: unknown): readonly string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .slice(0, MAX_CHAT_CHECKS)
    .flatMap(line =>
      typeof line === 'string' &&
      line.length <= MAX_CHAT_CHECK_LENGTH &&
      line.trim() &&
      !unsafeLine.test(line)
        ? [line.trim()]
        : [],
    );
};

const insightNames: Record<string, [string, string]> = {
  patterns: ['דפוסי סוכר לפי שעות', 'Hourly glucose patterns'],
  overnight: ['סוכר בלילה', 'Overnight glucose'],
  lows: ['אירועי סוכר נמוך', 'Low glucose episodes'],
  highs: ['אירועי סוכר גבוה', 'High glucose episodes'],
  meals: ['סוכר אחרי ארוחות', 'Post-meal glucose'],
  settings: ['שינויים בהגדרות', 'Settings changes'],
  profile: ['פרופיל ברירת המחדל שתועד', 'Recorded default profile'],
  compare: ['השוואת מדדי סוכר', 'Glucose comparison'],
  agp: ['השוואת AGP, ארוחות ו־Loop', 'AGP, meal and Loop comparison'],
};

type Read = Exclude<ChatRead, {kind: 'review'}>;
const join = (...parts: (string | undefined | false)[]) =>
  parts.filter(Boolean).join(' · ');
const span = (from: string, to: string) =>
  from === to ? from : from + ' – ' + to;
const row = (value: unknown): Record<string, unknown> =>
  isRecord(value) ? value : {};
const first = (value: unknown) => row(Array.isArray(value) ? value[0] : null);
const metric = (name: string, value: unknown, unit = '') =>
  finiteNumber(value) === undefined ? '' : name + ' ' + value + unit;

function localTime(value: unknown) {
  if (typeof value !== 'string' || value.length > 35) {
    return '';
  }
  const date = parseISO(value);
  return Number.isFinite(+date)
    ? formatISO(date).slice(0, 16).replace('T', ' ')
    : '';
}

/** The model can request reads, but cannot supply export headings or URLs. */
export function checkLabel(read: Read, he: boolean, apiName?: string) {
  if (read.kind === 'api') {
    return apiName && isPublicSourceLabel(apiName) && !/\.\w/.test(apiName)
      ? join('API', apiName)
      : 'API';
  }
  if (read.kind === 'insight') {
    const names = insightNames[read.name];
    const label = Array.isArray(names)
      ? names[he ? 0 : 1]
      : he
      ? 'ניתוח עבר'
      : 'Historical analysis';
    return join('Nightscout', label, read.days + (he ? ' ימים' : ' days'));
  }
  const kind =
    read.kind === 'compare'
      ? he
        ? 'השוואה לפי שעות'
        : 'Matched hours'
      : read.kind === 'events'
      ? he
        ? 'סוכר לפי שעה, פחמימות ובולוסים'
        : 'Hourly glucose, carbs and boluses'
      : he
      ? 'סיכום סוכר ואינסולין'
      : 'Glucose and insulin summary';
  return join('Nightscout', kind, span(read.startDate, read.endDate));
}

const coverage = (value: unknown, he: boolean) =>
  metric(he ? 'כיסוי חיישן' : 'CGM coverage', value, '%');

function summaryFacts(result: Record<string, unknown>, he: boolean) {
  const days = Array.isArray(result.days) ? result.days : [];
  const facts = row(result.period ?? days[0]);
  const glucose = row(facts.glucoseMgDl);
  const insulin = row(facts.insulin);
  const samples = row(facts.lowReadings).examples;
  const partial = days.some(d => row(d).partialDay === true);
  const through = partial && localTime(result.untilLocalExclusive);
  const total =
    metric(
      he ? 'אינסולין מתועד' : 'Recorded insulin',
      insulin.totalUnits,
      ' U',
    ) ||
    metric(
      he ? 'אומדן אינסולין' : 'Estimated insulin',
      insulin.estimatedTotalUnits,
      ' U',
    );
  return join(
    partial && (he ? 'כולל יום חלקי' : 'Includes a partial day'),
    through && (he ? 'עד ' : 'Until ') + through,
    metric(
      he ? 'ימים עם כשל בקריאת החיישן' : 'Failed CGM days',
      glucose.failedGlucoseDays,
    ),
    glucose.quality === 'unavailable'
      ? he
        ? 'נתוני חיישן לא זמינים'
        : 'CGM unavailable'
      : coverage(glucose.coveragePercent, he),
    metric(
      he ? 'זמן בטווח' : 'Time in range',
      row(glucose.ranges).targetPercent,
      '%',
    ),
    metric(he ? 'ממוצע' : 'Mean', glucose.mean, ' mg/dL'),
    metric(he ? 'מינימום' : 'Minimum', glucose.min, ' mg/dL'),
    total ||
      (facts.insulin !== undefined &&
        (he ? 'סך האינסולין לא זמין' : 'Insulin total unavailable')),
    metric(
      he ? 'בזאל מתועד' : 'Recorded basal',
      insulin.recordedBasalUnits,
      ' U',
    ),
    metric(
      he ? 'בולוסים מתועדים' : 'Recorded boluses',
      insulin.bolusUnits,
      ' U',
    ),
    insulin.quality === 'partial' && (he ? 'תיעוד חלקי' : 'Partial records'),
    metric(
      he ? 'כיסוי בזאל' : 'Basal coverage',
      insulin.basalCoveragePercent,
      '%',
    ),
    metric(
      he ? 'פחמימות מתועדות' : 'Logged carbs',
      facts.loggedCarbsGrams,
      ' g',
    ),
    metric(he ? 'מספר רשומות' : 'Logged events', facts.loggedEventsCount),
    Array.isArray(samples) &&
      samples.length > 0 &&
      metric(
        he ? 'מדידות לדוגמה מתחת ל־70' : 'Selected readings below 70',
        samples.length,
      ),
    facts.eventsTruncated === true && (he ? 'הוצג מדגם' : 'Examples truncated'),
  );
}

function comparisonFacts(result: Record<string, unknown>, he: boolean) {
  const previous = row(result.previous);
  const baseline = [previous.startDate, previous.endDate].filter(
    (s): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s),
  );
  const days = first(result.windows);
  const period = (item: unknown) => {
    const stats = row(item);
    const percent = row(stats.percent);
    return join(
      stats.quality === 'unavailable'
        ? he
          ? 'משיכת מדידות החיישן נכשלה'
          : 'CGM retrieval failed'
        : stats.quality === 'no-data'
        ? he
          ? 'לא חזרו מדידות חיישן תקינות'
          : 'No usable CGM readings returned'
        : coverage(stats.coveragePercent, he),
      metric(
        he ? 'ימים עם כשל בקריאה' : 'Failed CGM days',
        stats.failedGlucoseDays,
      ),
      result.localHours === overnightHours &&
        stats.quality !== 'unavailable' &&
        metric(he ? 'לילות עם מדידות' : 'Observed nights', stats.daysObserved),
      metric(he ? 'מתחת ל־70' : 'Below 70', percent.below70, '%'),
      metric(he ? 'מתחת ל־54' : 'Below 54', percent.below54, '%'),
      metric(he ? 'זמן בטווח' : 'In range', percent.inTarget, '%'),
    );
  };
  return join(
    period(days.current),
    baseline.length === 2 &&
      (he ? 'מול ' : 'vs ') + span(baseline[0]!, baseline[1]!),
    period(days.previous),
    days.current !== undefined &&
      !days.changePercentagePoints &&
      (he
        ? 'אין מספיק נתונים להשוואה מלאה'
        : 'Insufficient data for a full comparison'),
  );
}

function insightFacts(result: Record<string, unknown>, he: boolean) {
  const range = row(result.range);
  const periods = row(result.periods);
  const from = localTime(range.start ?? periods.period2Start);
  const until = localTime(range.end ?? range.through ?? periods.period2End);
  const before = localTime(periods.period1Start);
  const through = localTime(periods.period1End);
  const latest = localTime(row(result.latest).effectiveFrom);
  const quality = row(result.quality);
  return join(
    from && until && span(from, until),
    coverage(quality.currentCoveragePct, he),
    metric(he ? 'מדידות' : 'Readings', row(result.recent).count),
    before && through && (he ? 'מול ' : 'vs ') + span(before, through),
    coverage(quality.previousCoveragePct, he),
    metric(he ? 'מדידות' : 'Readings', row(result.previous).count),
    latest && (he ? 'פרופיל מתאריך ' : 'Profile effective ') + latest,
    result.latestOnly === true &&
      (he ? 'הפרופיל האחרון בלבד' : 'Latest profile only'),
    result.comparisonIncomplete === true &&
      (he ? 'היסטוריה חלקית' : 'Incomplete history'),
    Array.isArray(result.events) &&
      metric(
        he
          ? 'שינויים שתועדו (ייתכן תיעוד חלקי)'
          : 'Observed changes (history may be partial)',
        result.events.length,
      ),
    (result.changesTruncated === true || result.examplesTruncated === true) &&
      (he ? 'הוצג מדגם' : 'Examples truncated'),
    metric(he ? 'מדידות' : 'Readings', result.sampleCount),
    metric(he ? 'הסף שנבדק' : 'Threshold', result.thresholdMgdl, ' mg/dL'),
    metric(he ? 'אירועים שזוהו' : 'Detected episodes', result.detectedCount),
    result.detectedCount !== undefined &&
      (he ? 'כיסוי החיישן לא ידוע' : 'CGM coverage unknown'),
    metric(
      he ? 'רשומות פחמימה שהותאמו' : 'Matched carb entries',
      result.matchedCarbEntries,
    ),
  );
}

/** Never copy free text or settings values from a tool into the transcript. */
export function checkFacts(read: Read, value: unknown, he: boolean) {
  const result = row(value);
  if (read.kind === 'api') {
    return result.partial === true
      ? he
        ? 'מידע חלקי'
        : 'Partial data'
      : he
      ? 'המקור נקרא'
      : 'Source read';
  }
  if (read.kind === 'insight') {
    return insightFacts(result, he);
  }
  const thresholds = row(result.thresholdsMgDl);
  const min = finiteNumber(thresholds.targetMinMgDl);
  const max = finiteNumber(thresholds.targetMaxMgDl);
  return join(
    result.localHours === overnightHours && overnightHours,
    min !== undefined &&
      max !== undefined &&
      (he ? 'טווח ' : 'Target ') + min + '–' + max + ' mg/dL',
    read.kind === 'compare'
      ? comparisonFacts(result, he)
      : summaryFacts(result, he),
  );
}
