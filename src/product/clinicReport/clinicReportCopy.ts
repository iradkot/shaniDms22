import type {ClinicQuestion, ClinicTimeBlock} from '../../modules/clinicReport';
import type {LoopChangeKind} from '../../modules/loopChanges';

/** Keep a number run readable left-to-right inside a Hebrew sentence. */
export const ltr = (text: string): string => `\u2066${text}\u2069`;

const hour = (value: number): string =>
  `${String(value % 24).padStart(2, '0')}:00`;

export const blockLabel = (block: ClinicTimeBlock): string =>
  ltr(`${hour(block.startHour)}–${hour(block.endHour)}`);

const isNight = (block: ClinicTimeBlock): boolean => block.startHour === 0;

const EN_KINDS: Readonly<Record<LoopChangeKind, string>> = {
  carb_ratio: 'Carbohydrate ratio',
  isf: 'Insulin sensitivity',
  target: 'Glucose target',
  basal: 'Basal rate',
  dia: 'Insulin duration',
  other: 'Other setting',
};
const HE_KINDS: Readonly<Record<LoopChangeKind, string>> = {
  carb_ratio: 'יחס פחמימה',
  isf: 'רגישות לאינסולין',
  target: 'יעד סוכר',
  basal: 'קצב בזאלי',
  dia: 'משך פעילות אינסולין',
  other: 'הגדרה אחרת',
};

export const COPY = {
  en: {
    title: 'Clinic visit summary',
    subtitle: 'A short summary to go through together at the visit.',
    days: 'days',
    loading: 'Preparing the summary…',
    failed: 'The glucose data for this period could not be loaded.',
    retry: 'Try again',
    print: 'Print / save as PDF',
    noData: 'No valid readings are available for this period.',
    periodTitle: (days: number) => `Last ${days} full days`,
    coverageLine: (coverage: number, withData: number, days: number) =>
      `${coverage}% data coverage · ${withData} of ${days} days with data`,
    lowCoverage: (coverage: number) =>
      `Only ${coverage}% of the expected readings are available. Below 70%, these figures may not represent the period.`,
    headline: 'Main figures',
    tir: 'Time in range',
    tirNote: `${ltr('70–180')} mg/dL`,
    mean: 'Mean glucose',
    gmi: 'GMI',
    gmiNote: 'Estimated from mean glucose',
    gmiUnavailable: 'Shown from 70% coverage',
    cv: 'Variability (CV)',
    cvNote: 'Common reference: up to 36%',
    coverage: 'Data coverage',
    readings: (valid: string, expected: string) =>
      `${valid} of ${expected} readings`,
    daysWithData: 'Days with data',
    ofDays: (days: number) => `of ${days} days`,
    ranges: 'Time in each range',
    rangesNote: 'Share of all readings, mg/dL.',
    otherRange: (range: string) =>
      `This page uses the standard clinic ranges. The target range set in the app is ${range} mg/dL.`,
    veryLow: 'Very low',
    low: 'Low',
    target: 'In range',
    high: 'High',
    veryHigh: 'Very high',
    agp: 'Typical day (AGP)',
    patterns: 'Times of day that stand out',
    lowsTitle: 'Most time below 70',
    highsTitle: 'Most time above 180',
    ofReadings: 'of readings',
    blockDays: (block: ClinicTimeBlock) =>
      `On ${block.daysAffected} of ${block.daysWithReadings} ${
        isNight(block) ? 'nights' : 'days'
      } with readings`,
    noLows: 'No readings below 70 in any time block with enough data.',
    noHighs: 'No readings above 180 in any time block with enough data.',
    settings: 'Settings changes in this period',
    settingsNone: 'No settings changes were recorded in this period.',
    settingsUnavailable: 'Settings history is not available for this summary.',
    more: (count: number) => `And ${count} earlier changes in this period.`,
    kinds: EN_KINDS,
    questions: 'Questions to bring to the visit',
    footer: (offset: string) =>
      `Based on sensor readings. Hours use UTC${offset} throughout. This page describes recorded data for discussion with the care team and is not treatment advice.`,
  },
  he: {
    title: 'סיכום לביקור במרפאה',
    subtitle: 'סיכום קצר שאפשר לעבור עליו יחד בביקור.',
    days: 'ימים',
    loading: 'מכינים את הסיכום…',
    failed: 'לא הצלחנו לטעון את נתוני הסוכר לתקופה הזו.',
    retry: 'ניסיון נוסף',
    print: 'הדפסה / שמירה כ־PDF',
    noData: 'אין קריאות תקינות בתקופה הזו.',
    periodTitle: (days: number) => `${days} הימים המלאים האחרונים`,
    coverageLine: (coverage: number, withData: number, days: number) =>
      `כיסוי נתונים ${ltr(`${coverage}%`)} · ${withData} מתוך ${days} ימים עם נתונים`,
    lowCoverage: (coverage: number) =>
      `יש רק ${ltr(`${coverage}%`)} מהקריאות הצפויות. מתחת ל־${ltr('70%')} ייתכן שהמספרים אינם מייצגים את התקופה.`,
    headline: 'המספרים המרכזיים',
    tir: 'זמן בטווח',
    tirNote: `${ltr('70–180')} mg/dL`,
    mean: 'ממוצע סוכר',
    gmi: 'GMI',
    gmiNote: 'הערכה לפי ממוצע הסוכר',
    gmiUnavailable: `מוצג החל מכיסוי של ${ltr('70%')}`,
    cv: 'שונות (CV)',
    cvNote: `ערך ייחוס מקובל: עד ${ltr('36%')}`,
    coverage: 'כיסוי נתונים',
    readings: (valid: string, expected: string) =>
      `${valid} מתוך ${expected} קריאות`,
    daysWithData: 'ימים עם נתונים',
    ofDays: (days: number) => `מתוך ${days} ימים`,
    ranges: 'הזמן בכל טווח',
    rangesNote: 'החלק מתוך כל הקריאות, ביחידות mg/dL.',
    otherRange: (range: string) =>
      `העמוד משתמש בטווחים המקובלים במרפאות. טווח היעד שהוגדר באפליקציה הוא ${ltr(range)} mg/dL.`,
    veryLow: 'נמוך מאוד',
    low: 'נמוך',
    target: 'בטווח',
    high: 'גבוה',
    veryHigh: 'גבוה מאוד',
    agp: 'יום טיפוסי (AGP)',
    patterns: 'שעות שבולטות ביממה',
    lowsTitle: 'הכי הרבה זמן מתחת ל־70',
    highsTitle: 'הכי הרבה זמן מעל 180',
    ofReadings: 'מהקריאות',
    blockDays: (block: ClinicTimeBlock) =>
      `ב־${block.daysAffected} מתוך ${block.daysWithReadings} ${
        isNight(block) ? 'לילות' : 'ימים'
      } עם קריאות`,
    noLows: 'אין קריאות מתחת ל־70 באף חלון שעות עם מספיק נתונים.',
    noHighs: 'אין קריאות מעל 180 באף חלון שעות עם מספיק נתונים.',
    settings: 'שינויי הגדרות בתקופה',
    settingsNone: 'לא תועדו שינויי הגדרות בתקופה הזו.',
    settingsUnavailable: 'היסטוריית ההגדרות אינה זמינה לסיכום הזה.',
    more: (count: number) => `ועוד ${count} שינויים מוקדמים יותר בתקופה.`,
    kinds: HE_KINDS,
    questions: 'שאלות להביא לביקור',
    footer: (offset: string) =>
      `מבוסס על קריאות חיישן. כל השעות לפי ${ltr(`UTC${offset}`)}. העמוד מתאר נתונים שנרשמו לצורך שיחה עם הצוות המטפל, ואינו ייעוץ טיפולי.`,
  },
} as const;

/** Fixed templates only. They ask about observations and never propose action. */
export const questionText = (
  question: ClinicQuestion,
  locale: 'en' | 'he',
): string => {
  const he = locale === 'he';
  switch (question.kind) {
    case 'data-gaps':
      return he
        ? `יש נתונים רק עבור ${ltr(`${question.coveragePercent}%`)} מהתקופה. מה יכול להסביר את הפערים?`
        : `Data covers only ${question.coveragePercent}% of the period. What could explain the gaps?`;
    case 'recurring-lows':
    case 'recurring-highs': {
      const {block} = question;
      const start = hour(block.startHour);
      const end = hour(block.endHour);
      const low = question.kind === 'recurring-lows';
      return he
        ? `${low ? 'ערכים מתחת ל־70' : 'ערכים מעל 180'} חזרו בין ${start} ל־${end}, ${COPY.he.blockDays(block)}. מה יכול להסביר אותם?`
        : `${low ? 'Lows' : 'Readings above 180'} recurred between ${start} and ${end} ${COPY.en
            .blockDays(block)
            .replace(/^On/, 'on')}. What could explain them?`;
    }
    case 'settings-changes':
      if (question.count === 1) {
        return he
          ? 'תועד שינוי הגדרות אחד בתקופה. מה רואים בנתונים סביב התאריך שלו?'
          : 'One settings change was recorded in this period. What do the data show around its date?';
      }
      return he
        ? `תועדו ${question.count} שינויי הגדרות בתקופה. מה רואים בנתונים סביב התאריכים שלהם?`
        : `${question.count} settings changes were recorded in this period. What do the data show around their dates?`;
    case 'variability':
      return he
        ? `השונות (CV) הייתה ${ltr(`${question.cvPercent}%`)}, מעל ערך הייחוס המקובל של ${ltr('36%')}. במה שונים הימים היציבים מהימים היציבים פחות?`
        : `Variability (CV) was ${question.cvPercent}%, above the common 36% reference. What differs between steadier and less steady days?`;
    case 'open-focus':
      return he
        ? 'לא נמצא דפוס שחוזר לפי הכללים של העמוד הזה. במה הכי חשוב להתמקד בביקור?'
        : 'No recurring pattern met this page’s rules. What matters most to focus on at the visit?';
  }
};
