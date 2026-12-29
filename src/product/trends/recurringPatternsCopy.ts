import type {DestinationLocale} from '../destinations';

type EpisodeKind = 'low' | 'high';

const clock = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;
const signedValue = (value: number): string =>
  `${Math.round(value) > 0 ? '+' : ''}${Math.round(value)} mg/dL`;

/** Observations only: counts, days and coverage, never causes or advice. */
const EN = {
  title: 'Recurring patterns',
  intro: 'What happened at similar times on several days in this period.',
  gridTitle: 'Week by hour',
  gridNote:
    'Each square is one hour. Top half: share of readings above 180. Bottom half: share below 70 mg/dL.',
  weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  weekdayNames: [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ],
  highLegend: 'Above 180',
  lowLegend: 'Below 70',
  none: 'None',
  noData: 'No data',
  tapHint: 'Tap a square to see its numbers.',
  previousHour: 'Previous hour',
  nextHour: 'Next hour',
  cellTime: (day: string, hour: number) =>
    `${day}, ${clock(hour)}–${clock(hour + 1)}`,
  cellValues: (high: number, low: number) =>
    `${high}% above 180 · ${low}% below 70`,
  cellBasis: (readings: number, days: number) =>
    `${readings} readings from ${days} ${days === 1 ? 'date' : 'dates'}`,
  cellNoData: 'Not enough readings in this hour (at least 6 are needed).',
  blockFinding: (
    kind: EpisodeKind,
    start: number,
    end: number,
    n: number,
    of: number,
  ) =>
    `${kind === 'low' ? 'Lows' : 'Highs'} began between ${clock(
      start,
    )} and ${clock(end)} on ${n} of ${of} days.`,
  blockBasis: (kind: EpisodeKind) =>
    `${
      kind === 'low' ? 'Below 70' : 'Above 180'
    } mg/dL for 15 minutes or more. Counts days with at least 70% coverage of these hours.`,
  noRecurring:
    'No 4-hour window had lows or highs that met the recurring rule.',
  noRecurringBasis: (ready: number) =>
    `Checked ${ready} of 6 windows with enough data. The rule is at least 3 days and 30% of covered days.`,
  someBlocksShort: (count: number) =>
    `${count} of 6 time windows had fewer than 7 covered days and were not checked.`,
  blocksShort: (days: number) =>
    `Not enough data to look for recurring hours yet: ${days} of 7 covered days.`,
  highAfterLow: (n: number, of: number) =>
    `Within 3 hours after a low, glucose went above 180 for at least 15 minutes in ${n} of ${of} low episodes.`,
  highAfterLowPeak: (peak: number) => `Median peak ${Math.round(peak)} mg/dL.`,
  highAfterLowBasis:
    'Counts lows followed by at least 70% data coverage, up to the next low.',
  highAfterLowShort: (n: number) =>
    `Not enough data on what followed lows: ${n} of the 3 low episodes needed had enough readings afterwards.`,
  overnight: (n: number, of: number) =>
    `Glucose was at least 20 mg/dL higher at 06:00–07:00 than at 03:00–04:00 on ${n} of ${of} nights.`,
  overnightDelta: (delta: number) =>
    `Median change ${signedValue(delta)} across all these nights.`,
  overnightBasis:
    'Counts nights with at least 70% coverage and no gap over 30 minutes.',
  overnightShort: (n: number) =>
    `Not enough data to compare early mornings: ${n} of 5 complete nights.`,
  boundary:
    'These are observations in the recorded readings. They do not show why something happened.',
  tightRange: 'Tight range (70–140)',
  tightRangeNote: (readings: number, coverage: number) =>
    `Share of ${readings} readings, ${coverage}% coverage`,
  lowsPerWeek: 'Low episodes per week',
  lowsPerWeekNote: (count: number) =>
    `${count} in this period, each below 70 for 15 minutes or more`,
  lowsPerWeekShort: 'Not enough data: needs 7 days with 70% coverage',
};

type RecurringPatternsCopy = typeof EN;

const HE: RecurringPatternsCopy = {
  title: 'דפוסים חוזרים',
  intro: 'מה קרה בשעות דומות בכמה ימים בתקופה הזו.',
  gridTitle: 'השבוע לפי שעות',
  gridNote:
    'כל משבצת היא שעה אחת. החצי העליון: שיעור הקריאות מעל 180. החצי התחתון: שיעור הקריאות מתחת ל־70 mg/dL.',
  weekdays: ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'],
  weekdayNames: [
    'יום ראשון',
    'יום שני',
    'יום שלישי',
    'יום רביעי',
    'יום חמישי',
    'יום שישי',
    'שבת',
  ],
  highLegend: 'מעל 180',
  lowLegend: 'מתחת ל־70',
  none: 'אין',
  noData: 'אין נתונים',
  tapHint: 'לחיצה על משבצת תציג את המספרים שלה.',
  previousHour: 'השעה הקודמת',
  nextHour: 'השעה הבאה',
  cellTime: (day, hour) => `${day}, משעה ${clock(hour)} עד ${clock(hour + 1)}`,
  cellValues: (high, low) => `${high}% מעל 180 · ${low}% מתחת ל־70`,
  cellBasis: (readings, days) =>
    days === 1
      ? `${readings} קריאות מתאריך אחד`
      : `${readings} קריאות מ־${days} תאריכים`,
  cellNoData: 'אין מספיק קריאות בשעה הזו (נדרשות לפחות 6).',
  blockFinding: (kind, start, end, n, of) =>
    `${
      kind === 'low' ? 'אירועי סוכר נמוך' : 'אירועי סוכר גבוה'
    } התחילו בין ${clock(start)} ל־${clock(end)} ב־${n} מתוך ${of} ימים.`,
  blockBasis: kind =>
    `${
      kind === 'low' ? 'מתחת ל־70' : 'מעל 180'
    } mg/dL במשך 15 דקות או יותר. נספרו ימים עם כיסוי של 70% לפחות בשעות האלה.`,
  noRecurring:
    'לא נמצא חלון של 4 שעות שבו אירועי סוכר נמוך או גבוה עמדו בכלל לדפוס חוזר.',
  noRecurringBasis: ready =>
    `נבדקו ${ready} מתוך 6 חלונות עם מספיק נתונים. הכלל: לפחות 3 ימים ו־30% מהימים המכוסים.`,
  someBlocksShort: count =>
    `${count} מתוך 6 חלונות הזמן לא נבדקו, כי היו בהם פחות מ־7 ימים מכוסים.`,
  blocksShort: days =>
    `עדיין אין מספיק נתונים לחיפוש שעות חוזרות: ${days} מתוך 7 ימים מכוסים.`,
  highAfterLow: (n, of) =>
    `תוך 3 שעות אחרי סוכר נמוך, הסוכר היה מעל 180 במשך 15 דקות לפחות ב־${n} מתוך ${of} אירועי סוכר נמוך.`,
  highAfterLowPeak: peak => `חציון השיא: ${Math.round(peak)} mg/dL.`,
  highAfterLowBasis:
    'נספרו אירועים שאחריהם היה כיסוי נתונים של 70% לפחות, עד לאירוע הנמוך הבא.',
  highAfterLowShort: n =>
    `אין מספיק נתונים על מה שקרה אחרי סוכר נמוך. אירועים עם מספיק קריאות אחריהם: ${n}, נדרשים 3.`,
  overnight: (n, of) =>
    `הסוכר בין 06:00 ל־07:00 היה גבוה בלפחות 20 mg/dL מהסוכר בין 03:00 ל־04:00 ב־${n} מתוך ${of} לילות.`,
  overnightDelta: delta =>
    `חציון השינוי בכל הלילות האלה: \u2066${signedValue(delta)}\u2069.`,
  overnightBasis:
    'נספרו לילות עם כיסוי של 70% לפחות וללא פער של יותר מ־30 דקות.',
  overnightShort: n =>
    `אין מספיק נתונים להשוואת שעות הבוקר המוקדמות: ${n} מתוך 5 לילות מלאים.`,
  boundary: 'אלה תצפיות מתוך הקריאות שנרשמו. הן אינן מראות מדוע משהו קרה.',
  tightRange: 'טווח צר (\u206670–140\u2069)',
  tightRangeNote: (readings, coverage) =>
    `שיעור מתוך ${readings} קריאות, כיסוי ${coverage}%`,
  lowsPerWeek: 'אירועי סוכר נמוך בשבוע',
  lowsPerWeekNote: count =>
    `${count} בתקופה הזו, כל אחד מתחת ל־70 במשך 15 דקות או יותר`,
  lowsPerWeekShort: 'אין מספיק נתונים: נדרשים 7 ימים עם כיסוי של 70%',
};

export const RECURRING_PATTERNS_COPY: Record<
  DestinationLocale,
  RecurringPatternsCopy
> = {en: EN, he: HE};
