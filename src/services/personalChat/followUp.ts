import {differenceInCalendarDays, parseISO} from 'date-fns';
import type {ChatFollowUp} from '../../modules/ai';
import {isRecord} from '../../modules/shared/values';
import {AGP_COMPARISON_WINDOWS} from '../agpComparisonIntelligence/comparisonWindows';
import {lowFollowUp} from './lowFollowUp';

type Topic = ChatFollowUp['questions'][number];
const topics: readonly Topic[] = [
  'awareness',
  'meal',
  'activity',
  'verification',
  'profileChange',
];
const validDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && +parseISO(v) > 0;

export function sanitizeFollowUp(value: unknown): ChatFollowUp | undefined {
  if (!isRecord(value)) {
    return;
  }
  const {startDate, endDate, hours, questions} = value;
  if (
    !validDate(startDate) ||
    !validDate(endDate) ||
    startDate >= endDate ||
    differenceInCalendarDays(parseISO(endDate), parseISO(startDate)) >= 31 ||
    typeof hours !== 'string' ||
    (hours !== '00:00–24:00' &&
      (!/^\d\d:00–\d\d:00$/.test(hours) ||
        !AGP_COMPARISON_WINDOWS.some(
          w =>
            w.startMinute === Number(hours.slice(0, 2)) * 60 &&
            w.endMinute === Number(hours.slice(6, 8)) * 60,
        ))) ||
    !Array.isArray(questions) ||
    !questions.length ||
    questions.length > 3 ||
    new Set(questions).size !== questions.length ||
    !Array.from(questions).every(id => topics.includes(id))
  ) {
    return;
  }
  return {startDate, endDate, hours, questions: [...questions]};
}

// Only suppress questions. A text match is never proof of a symptom, a
// confirmed sensor reading, what was eaten or what caused a low.
const declined =
  /(?:בלי|ללא) שאלות|אל תשאל|לא (?:רוצה|מעוניי?(?:ן|נת)) (?:לענות|שאלות)|לא זוכר|אין לי מה להוסיף|\b(?:no (?:more |follow[- ]?up )?questions|prefer not to answer|(?:do not|don['’]t) (?:ask|remember|want to answer))\b/i;
const answered: Record<Topic, RegExp> = {
  profileChange:
    /שיניתי|עדכנתי|רק סנכרון|שינוי בפועל|changed my settings|sync only|changed in Loop/i,
  awareness:
    /הרגשתי|מרגיש[ה]? (?:את ה)?(?:יריד|היפו)|תסמינ|רק חלק מהן|\b(?:feel|felt|symptoms?|only some)\b/i,
  meal: /אכלתי|דילגתי על (?:האוכל|ה?ארוחה)|הארוחה (?:התעכבה|איחרה)|אכלת כרגיל|אוכל(?:ת)? (?:פחות|כרגיל|מאוחר)|\b(?:ate|skipped (?:a )?(?:meal|lunch|dinner|breakfast)|did(?:n['’]t| not) eat|eat as usual|delayed (?:my |a )?meal)\b/i,
  activity:
    /פעילות (?:גופנית|מהרגיל|חריגה)|התאמנתי|הלכתי (?!לישון)|רצתי|היה (?:לי )?אימון|עשיתי (?:ספורט|אימון|הליכה|פעילות)|מתאמן|מתאמנת|\b(?:walked|went for a (?:walk|run)|worked out|exercised|more active|(?:extra|no) (?:exercise|activity)|did(?:n['’]t| not) (?:exercise|work out))\b/i,
  verification:
    /בדיקת אצבע|בדקתי (?:גם )?ב(?:אצבע|גלוקומטר)|\b(?:finger[- ]?stick|meter (?:showed|read)|checked (?:it )?with (?:a |my )?meter)\b/i,
};

/** Called only for a locally verified window of recurrent lows. A prior
 * log makes a question about food useful, but never establishes intake. */
export function buildChatFollowUp({
  startDate,
  endDate,
  hours,
  hasPriorLog,
  profileChange,
  userContext,
}: Omit<ChatFollowUp, 'questions'> & {
  hasPriorLog: boolean;
  profileChange?: boolean;
  userContext: string;
}): ChatFollowUp | undefined {
  if (declined.test(userContext)) {
    return;
  }
  const candidates: Topic[] = [
    profileChange ? 'profileChange' : 'awareness',
    hasPriorLog ? 'meal' : 'verification',
    'activity',
  ];
  if (hasPriorLog && answered.awareness.test(userContext)) {
    candidates.push('verification');
  }
  const questions = candidates
    .filter(id => !answered[id].test(userContext))
    .slice(0, 3);
  return sanitizeFollowUp({startDate, endDate, hours, questions});
}

export function followUpPrompts(value: ChatFollowUp, locale: string) {
  const he = locale === 'he';
  const awareness = lowFollowUp[he ? 'he' : 'en'];
  const overnight = value.hours === '00:00–06:00';
  const copy = {
    profileChange: {
      question: he
        ? 'השינוי האחרון בפרופיל נכנס לתוקף גם ב־Loop?'
        : 'Did the latest recorded profile change take effect in Loop?',
      choices: he
        ? ['כן, שיניתי', 'רק סנכרון', 'לא בטוח/ה']
        : ['Changed in Loop', 'Sync only', 'Not sure'],
    },
    awareness: {question: awareness.question, choices: awareness.replies},
    meal: {
      question: he
        ? 'לפני הירידות, אכלת כרגיל?'
        : 'Did you eat as usual before these lows?',
      choices: he
        ? ['כרגיל', 'אכלתי פחות', 'אכלתי מאוחר יותר', 'לא אכלתי']
        : ['As usual', 'I ate less', 'I ate later', 'I didn’t eat'],
    },
    activity: {
      question: overnight
        ? he
          ? 'הייתה יותר פעילות מהרגיל ביום שלפני הירידות בלילה?'
          : 'Were you more active than usual the day before the overnight lows?'
        : he
        ? 'הייתה יותר פעילות מהרגיל לפני הירידות?'
        : 'Were you more active than usual before these lows?',
      choices: he ? ['כן', 'לא', 'לא בטוח/ה'] : ['Yes', 'No', 'Not sure'],
    },
    verification: {
      question: he
        ? 'מה הראתה בדיקת אצבע בזמן הירידות, אם בדקת?'
        : 'If you checked with a fingerstick, what did it show?',
      choices: he
        ? ['גם שם היה נמוך', 'לא היה נמוך', 'לא בדקתי', 'לא בטוח/ה']
        : ['Also low', 'Not low', 'I didn’t check', 'Not sure'],
    },
  };
  return value.questions.map(id => ({id, ...copy[id]}));
}

export function formatFollowUpReply(
  value: ChatFollowUp,
  locale: string,
  selections: Readonly<Record<string, string>>,
  extra: string,
): string {
  const replies = followUpPrompts(value, locale).flatMap(
    ({id, question, choices}) => {
      const choice = selections[id];
      return choice && choices.includes(choice)
        ? [question + ' ' + choice]
        : [];
    },
  );
  return [replies.join('\n'), extra.trim()].filter(Boolean).join('\n\n');
}

/** Only the exact questions and choices in the preceding card can form a
 * structured reply. Free text remains separate and cannot add selections. */
export function parseFollowUpReply(
  value: ChatFollowUp | undefined,
  locale: string,
  text: string,
): {answers: Readonly<Record<string, string>>; extra: string} | undefined {
  const card = sanitizeFollowUp(value);
  if (!card || !text || text.length > 8000) {
    return;
  }
  const [first, ...rest] = text.split('\n\n');
  const lines = first?.split('\n') ?? [];
  const answers: Record<string, string> = {};
  for (const {id, question, choices} of followUpPrompts(card, locale)) {
    const choice = choices.find(label => lines[0] === question + ' ' + label);
    if (choice) {
      answers[id] = choice;
      lines.shift();
    }
  }
  if (lines.length || !Object.keys(answers).length) {
    return;
  }
  return {answers, extra: rest.join('\n\n').trim()};
}
