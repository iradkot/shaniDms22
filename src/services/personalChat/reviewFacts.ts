import {formatISO, parseISO} from 'date-fns';
import {isRecord, finiteNumber} from '../../modules/shared/values';
import {moveLocalDay} from '../../modules/dailyOverview';

export type ReviewPeriod = {change?: string; earlier?: string};
export function profilePeriod(result: unknown): ReviewPeriod {
  if (
    !isRecord(result) ||
    result.source !== 'Nightscout default profile records' ||
    !Array.isArray(result.changes)
  ) {
    return {};
  }
  const dates = [
    ...new Set(
      result.changes.flatMap(item => {
        if (
          !isRecord(item) ||
          typeof item.effectiveFrom !== 'string' ||
          !Number.isFinite(+parseISO(item.effectiveFrom))
        ) {
          return [];
        }
        return [
          formatISO(parseISO(item.effectiveFrom), {representation: 'date'}),
        ];
      }),
    ),
  ]
    .sort()
    .reverse();
  return {
    ...(dates[0] && {change: dates[0]}),
    ...(dates[1] && {earlier: dates[1]}),
  };
}

type Day = {at: number; observed: number; low: number};
const date = (at: number) => formatISO(at, {representation: 'date'});

// Compare equal numbers of complete local days, excluding the change date.
// Never treat a recorded default as proof of delivery or causality.
export function aroundChange(rows: Day[], period: ReviewPeriod) {
  const {change, earlier} = period;
  if (!change) {
    return;
  }
  const at = +parseISO(change);
  const days = new Map(rows.map(d => [d.at, d]));
  const before = {observed: 0, low: 0},
    after = {observed: 0, low: 0};
  let pairs = 0;
  for (let i = 1; i <= rows.length; i++) {
    const a = days.get(moveLocalDay(at, -i)),
      b = days.get(moveLocalDay(at, i));
    if (!a || !b || (earlier && date(a.at) <= earlier)) {
      break;
    }
    before.observed += a.observed;
    before.low += a.low;
    after.observed += b.observed;
    after.low += b.low;
    pairs++;
  }
  return {
    change,
    pairs,
    ...(pairs >= 3 && {
      beforeBelow70: +((100 * before.low) / before.observed).toFixed(2),
      afterBelow70: +((100 * after.low) / after.observed).toFixed(2),
    }),
  };
}

// ADA Standards of Care 2026, 6.3c. These are population references for
// measured full-day CGM time, never a target for an individual clock window.
export function referenceGap(
  current: unknown,
  span: number,
  he: boolean,
  context: string,
) {
  if (
    !isRecord(current) ||
    current.quality !== 'adequate' ||
    !isRecord(current.minutes) ||
    span < 3 ||
    /הריון|היריון|בהריון|ילד|נער|קשיש|מבוגר מאוד|pregnan|pediatric|older adult|child|high.risk/i.test(
      context,
    )
  ) {
    return;
  }
  const observed = finiteNumber(current.observedMinutes);
  if (!observed || observed <= 0) {
    return;
  }
  const parts: string[] = [];
  for (const [threshold, pct] of [
    [70, 4],
    [54, 1],
  ] as const) {
    const minutes = finiteNumber(current.minutes['below' + threshold]);
    if (minutes === undefined || minutes < 0 || minutes > observed) {
      return;
    }
    const gap = Math.round((minutes - (observed * pct) / 100) / span);
    if (gap > 0) {
      parts.push(
        he
          ? `מתחת ל־${threshold} (פחות מ־${pct}%) · כ־${gap} דקות ביום מעל הסף`
          : `Below ${threshold} (under ${pct}%) · ~${gap} min/day above the limit`,
      );
    }
  }
  if (!parts.length) {
    return;
  }
  return [
    he
      ? '**ממוצע יומי מול יעדי ADA 2026 לרוב המבוגרים מחוץ להיריון**'
      : '**Daily averages vs ADA 2026 goals for most nonpregnant adults**',
    ...parts.map(p => '• ' + p),
    ...(parts.length > 1
      ? [
          he
            ? 'הזמן מתחת ל־54 כלול בזמן מתחת ל־70.'
            : 'Time below 54 is included in time below 70.',
        ]
      : []),
  ].join('\n');
}

export function changeLine(value: unknown, endDate: string, he: boolean) {
  if (!isRecord(value) || typeof value.change !== 'string') {
    return;
  }
  const {change, pairs, beforeBelow70: a, afterBelow70: b} = value;
  const label = he
    ? `שינוי פרופיל מתועד ב־${change}`
    : `Recorded profile change on ${change}`;
  if (change > endDate) {
    return (
      label +
      (he ? ' חל אחרי תקופת ההשוואה.' : ' came after the comparison period.')
    );
  }
  if (typeof a !== 'number' || typeof b !== 'number') {
    return (
      label +
      (he
        ? ' — אין מספיק ימים להשוואה משני צדיו.'
        : ' — insufficient matched days.')
    );
  }
  return (
    label +
    (he
      ? ` · זמן מתחת ל־70 באותן שעות היה ${a}% לפני ו־${b}% אחרי (${pairs} ימים בכל צד). אין הוכחה לסיבתיות.`
      : ` · time below 70 at these hours was ${a}% before and ${b}% after (${pairs} days each). This cannot establish cause.`)
  );
}
