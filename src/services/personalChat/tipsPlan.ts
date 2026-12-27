import {differenceInCalendarDays, formatISO, parseISO, subDays} from 'date-fns';
import type {ChatRead} from './plan';
import {requestedLowHours} from './review';
import {nightEnd} from './glucoseDays';

interface TipsPlan {
  startDate: string;
  endDate: string;
  profileDays: number;
  includeProfile: boolean;
  hours?: string;
}

// The model can plan a plain summary even for a request for personal advice.
// Require both the request and a personal data topic before widening that read.
const advice =
  /(?:^|\s)ו?(?:טיפים|טיפ|המלצות|המלצה|עצות|עצה|תמליץ|תמליצי|ממליצה|ממליץ)(?=$|[\s,.?!])|\b(?:tips?|advice|recommend(?:ations?)?|suggest(?:ions?)?)\b/i;
const changeQuestion =
  /(?:מה|איך|שווה|האם) (?:כדאי |אפשר |לי |אני צריך ){0,2}(?:לשנות|לשפר|לעשות)|\b(?:should|can|could) I (?:change|improve|adjust|do)\b/i;
const diabetes =
  /סוכר|גלוקוז|אינסולין|זמן בטווח|היפו|בזאל|בולוס|תוכ?נית ה?טיפול|(?:הגדרות (?:תוכ?נית )?|תוכ?נית )(?:של )?ה?(?:לופ|loop)|נתונים שלי|\b(?:glucose|blood sugar|insulin|basal|bolus|lows|highs|cgm|tir|time in range|loop settings|my data)\b/i;
const personal =
  /שלי|אצלי|על סמך|לפי ה?נתוני|שווה לי|\b(?:my|mine|I|based on)\b/i;
const followUp =
  /^(?:אז |ו)?(?:מה (?:כדאי |אפשר )(?:לי )?(?:לשנות|לשפר|לעשות)|(?:יש לך |תן לי )?(?:טיפים|המלצות|עצות)|מה את[ה]? ממלי[צץ]ה?|(?:so,? )?(?:any (?:tips|suggestions|advice|recommendations)|what (?:should I (?:change|do|improve)|do you recommend)))[?.! ]*$/i;

const outOfScope =
  /כללי|(?:בן|בת|ילד|ילדה|אבא|אמא) שלי|\b(?:general|generally|educational|my (?:child|son|daughter|mother|father))\b/i;
export const declined =
  /(?:^|\s)(?:בלי|ללא|אל|לא רוצה) (?!שאלות)(?:[^,.!?\s]+ ){0,3}(?:טיפים|עצות|המלצות|השוואה|[בל]?ה?נתונים|[בל]?מידע|לשלוף|למשוך)|\b(?:without|no|don['’]t|do not) (?!questions)(?:[^,.!?\s]+ ){0,3}(?:tips|advice|recommendations|comparisons?|data|records|nightscout)\b/i;
const skipProfile =
  /(?:בלי|ללא|אל|לא רוצה) (?:[^,.!?\s]+ ){0,4}[בל]?ה?(?:פרופיל|הגדרות|תוכ?נית)|\b(?:without|no|don['’]t|do not|skip|exclude) (?:[^,.!?\s]+ ){0,4}(?:profile|settings|treatment plan)\b/i;
export const immediate =
  /עכשיו|כרגע|דחוף|חירום|איבוד הכרה|איבדתי הכרה|פרכוס|היפו חמור|התעלפתי|לא מצליח(?:ה)? לבלוע|סוכר שלי (?:הוא )?\d|\b(?:now|currently|urgent|emergency|unconscious|passed out|seizure|severe (?:low|hypo)|cannot swallow|(?:glucose|sugar) (?:is )?(?:at )?\d)/i;
const otherPeriod =
  /היום(?!יים)|אתמול|מחר|שעות האחרונות|השבוע הזה|השבוע הנוכחי|חודש|שנה|הבאים|לפני |\b(?:today|yesterday|tomorrow|next|hours?|this week|so far|months?|years?|ago|since|before|after)\b/i;
const dated =
  /\d[./-]\d|ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

function recentDays(text: string, defaultDays: number) {
  const nights = text.match(
    /(?:last|past) (\d+) nights?\b|(\d+) ה?לילות (?:ה?אחרונים|ה?אחרונות)/i,
  );
  if (nights) {
    return Number(nights[1] ?? nights[2]);
  }
  const periods = text.match(
    /שבוע|יומיים|ימים|\b(?:days?|weeks?|fortnight)\b/gi,
  );
  if (!periods) {
    return defaultDays;
  }
  if (periods.length !== 1) {
    return;
  }
  if (/יומיים/.test(text)) {
    return 2;
  }
  if (/שבועיים|\b(?:two weeks|fortnight|fourteen days)\b/i.test(text)) {
    return 14;
  }
  if (
    /שבוע ה?אחרון|שבע[תה] ה?ימים|\b(?:last week|past week|seven days)\b/i.test(
      text,
    )
  ) {
    return 7;
  }
  const count = text.match(
    /(?:last|past) (\d+) (days?|weeks?)\b|(\d+) (ה?ימים|ה?שבועות) ה?אחרונ(?:ים|ות)/i,
  );
  if (!count) {
    return;
  }
  return (
    Number(count[1] ?? count[3]) * (/שבועות|weeks?/i.test(count[0]) ? 7 : 1)
  );
}

/** Only the planner resolves named calendar dates. For relative requests,
 * a summary including today may be one day ahead of the completed period. */
function requestedPeriod(
  text: string,
  reads: readonly ChatRead[],
  day: (back: number) => string,
) {
  if (dated.test(text)) {
    const read = reads.find(r => r.kind === 'summary' || r.kind === 'compare');
    if (read?.kind !== 'summary' && read?.kind !== 'compare') {
      return;
    }
    const {startDate, endDate} = read;
    const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
    if (
      dates &&
      (dates[0] !== startDate || dates[dates.length - 1] !== endDate)
    ) {
      return;
    }
    return {startDate, endDate};
  }
  const review = reads.find(r => r.kind === 'review');
  const days = recentDays(text, review?.kind === 'review' ? review.days : 7);
  if (!days || days > 30) {
    return;
  }
  return {startDate: day(days), endDate: day(1)};
}

export function planPersonalTips(
  question: string,
  reads: readonly ChatRead[],
  now: Date,
  recentUserQuestions: readonly string[],
): TipsPlan | undefined {
  const latest = question.trim().replace(/\s+/g, ' ');
  const night = requestedLowHours(latest);
  const nightLows =
    !!night &&
    /היפו|ירידות|נפילות|סוכר נמוך|\b(?:lows?|hypos?|hypoglycemia|low (?:blood )?(?:sugar|glucose))\b/i.test(latest) &&
    /לאחרונה|כל הזמן|שוב|למה|מדוע|חוזר|כל לילה|\b(?:keep|why|often|recently|lately|repeated|every)\b/i.test(latest) &&
    !/הלילה האחרון|בלילה שעבר|אמש|\blast night\b/i.test(latest);
  if (!nightLows && !advice.test(latest) && !changeQuestion.test(latest)) {
    return;
  }
  const previous = recentUserQuestions[recentUserQuestions.length - 1];
  const text = previous && followUp.test(latest) ? previous : latest;
  if (
    (!nightLows && !diabetes.test(text)) ||
    (!personal.test(text) && !(nightLows && /יש לי|אני |קורה לי/.test(text))) ||
    outOfScope.test(text) ||
    immediate.test(text) ||
    declined.test(text) ||
    otherPeriod.test(text)
  ) {
    return;
  }

  const windows = reads.filter(
    r =>
      r.kind !== 'insight' ||
      (r.name !== 'profile' &&
        !(nightLows && ['overnight', 'lows'].includes(r.name))),
  );
  if (
    (!nightLows && reads.length && !windows.length) ||
    windows.some(
      r => r.kind !== 'review' && r.kind !== 'summary' && r.kind !== 'compare',
    )
  ) {
    return;
  }
  const day = (back: number) =>
    formatISO(subDays(now, back), {representation: 'date'});
  const range = requestedPeriod(text, windows, day);
  if (!range) {
    return;
  }
  const {startDate, endDate} = range;
  const days =
    differenceInCalendarDays(parseISO(endDate), parseISO(startDate)) + 1;
  const age = differenceInCalendarDays(now, parseISO(endDate));
  if (!(days >= 1 && days <= 31 && age >= 1)) {
    return;
  }
  // Do not collapse different periods or independent analyses into one review.
  const matches = (read: ChatRead) => {
    if (read.kind === 'review') {
      return age === 1 && read.days === days;
    }
    if (read.kind === 'summary' && age === 1 && read.endDate === day(0)) {
      return read.startDate === day(days - 1);
    }
    return (
      'startDate' in read &&
      read.startDate === startDate &&
      read.endDate === endDate
    );
  };
  if (windows.length > 1 && !windows.every(matches)) {
    return;
  }
  // The date labels refer to the morning on which each night ends.
  const hours = requestedLowHours(text);
  const latestNight =
    hours && age === 1 && !dated.test(text) && +now >= nightEnd(+now);
  return {
    startDate: latestNight ? day(days - 1) : startDate,
    endDate: latestNight ? day(0) : endDate,
    ...(hours && {hours}),
    profileDays: Math.min(30, age + 2 * days),
    includeProfile: age < 30 && !skipProfile.test(text),
  };
}
