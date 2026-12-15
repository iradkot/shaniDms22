import {differenceInCalendarDays, format, parseISO} from 'date-fns';
import {finiteNumber, isRecord} from '../../modules/shared/values';
import {lowFollowUp} from './lowFollowUp';
import {selectLowWindow} from './review';

export const TIPS_INSTRUCTIONS = [
  'Personal history tips: give a concrete next step tied to the strongest measured pattern, the matched comparison where supported and what could change the interpretation. Do the available analysis yourself. No generic checklist, invitation to investigate, or instructions to open a timeline.',
  'If focus is present use its hours, count of dates (never count episodes) and example if available. For recent repeated readings below 54 recommend contacting the diabetes team today for urgent plan review. Never infer a particular setting or recommend changing it. Absence of a focus does not establish safety. Do not downplay an isolated or poorly covered very low reading.',
  'A lowReadings example is a measurement, not onset. A prior bolus start or carb entry is a same-day log within three hours, not proof of delivery, intake, active insulin or cause. Never claim no event from missing records. Specify the timing of one real example. Identify partial basal records if relevant.',
  `End with one short question about a missing personal detail that matters to this finding, unless already answered, declined or unnecessary. When focus.askAboutSymptoms is true and this is still unknown, ask "${lowFollowUp.he.question}" or "${lowFollowUp.en.question}" in the reply language. If false, omit the question. In Hebrew express ranges with the words מ־ and עד using only supplied values. The question should be answerable from experience without checking a log. Never request measurements already available.`,
].join('\n');

const row = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);
const dateLabel = (date: string, he: boolean) =>
  format(parseISO(date), he ? 'd/M' : 'MMM d');

function priorLog(day: Record<string, unknown>, hours: string, he: boolean) {
  const low = row(day.lowReadings);
  if (low.quality !== 'adequate' || typeof day.date !== 'string') {
    return;
  }
  for (const example of rows(low.examples)) {
    const {at, mgDl} = example;
    if (
      typeof at !== 'string' ||
      !at.startsWith(day.date + 'T') ||
      !Number.isFinite(+parseISO(at)) ||
      typeof mgDl !== 'number' ||
      !(mgDl > 0 && mgDl < 70) ||
      example.logs === 'unavailable'
    ) {
      continue;
    }
    const time = at.slice(11, 16);
    if (time < hours.slice(0, 5) || time >= hours.slice(-5)) {
      continue;
    }
    for (const key of ['lastBolusStart', 'lastCarbEntry']) {
      const entry = row(example[key]);
      if (
        typeof entry.at !== 'string' ||
        !entry.at.startsWith(day.date + 'T')
      ) {
        continue;
      }
      const elapsed = (+parseISO(at) - +parseISO(entry.at)) / 60000;
      if (!(elapsed >= 1 && elapsed <= 180)) {
        continue;
      }
      const minutes = Math.round(elapsed);
      const bolus = key === 'lastBolusStart';
      const date = dateLabel(day.date, he);
      return {
        time,
        minutes,
        date: day.date,
        mgDl,
        key,
        text: he
          ? `ב־${date} ב־${time} נמדדו ${mgDl} מ״ג/ד״ל, כ־${minutes} דקות אחרי ${
              bolus ? 'רישום בולוס' : 'רישום פחמימות'
            }.`
          : `On ${date} at ${time}, the sensor read ${mgDl} mg/dL about ${minutes} minutes after a ${
              bolus ? 'bolus' : 'carb'
            } entry.`,
      };
    }
  }
  return undefined;
}

interface TipsInput {
  startDate: string;
  endDate: string;
  now: Date;
  he: boolean;
  observations: readonly unknown[];
  userContext: string;
}

// Build a bounded local alternative only from the same verified, adequately
// covered Nightscout windows the writer receives. Never interpret free text
// as a measurement or infer a missing setting from the symptom question.
export function buildTipsGuidance(input: TipsInput) {
  const {he, startDate, endDate, observations, userContext, now} = input;
  const results = (kind: string) =>
    observations
      .map(row)
      .filter(
        o => row(o.read).kind === kind && row(o.result).source === 'Nightscout',
      )
      .map(o => row(o.result));
  const compare = results('compare')[0];
  if (
    !compare ||
    row(compare.current).startDate !== startDate ||
    row(compare.current).endDate !== endDate
  ) {
    return;
  }
  const selected = selectLowWindow(
    {kind: 'compare', startDate, endDate},
    compare,
  );
  const hours = selected?.window.localHours;
  if (
    !selected ||
    typeof hours !== 'string' ||
    !/^\d\d:\d\d–\d\d:\d\d$/.test(hours)
  ) {
    return;
  }
  const current = row(selected.window.current);
  const days = finiteNumber(row(current.daysWithAny).below70);
  const all = rows(compare.windows).find(w => w.localHours === '00:00–24:00');
  const below54 = finiteNumber(row(row(all?.current).daysWithAny).below54);
  const span =
    differenceInCalendarDays(parseISO(endDate), parseISO(startDate)) + 1;
  if (
    !days ||
    !Number.isInteger(days) ||
    days > span ||
    below54 === undefined ||
    !Number.isInteger(below54) ||
    below54 < 0 ||
    below54 > span
  ) {
    return;
  }

  const previous = row(selected.window.previous);
  const before =
    previous.quality === 'adequate' &&
    isRecord(selected.window.changePercentagePoints)
      ? finiteNumber(row(previous.percent).below70)
      : undefined;
  const examples = results('events')
    .flatMap(r => rows(r.days))
    .filter(
      day => typeof day.date === 'string' && selected.dates.includes(day.date),
    )
    .map(day => priorLog(day, hours, he))
    .filter((item): item is NonNullable<typeof item> => !!item);
  const [event, other] = examples;
  // Describe both selected dates together only when their actual log type
  // and measured intervals match, with no inference about other days.
  const paired =
    event &&
    other &&
    event.date !== other.date &&
    event.time === other.time &&
    event.key === other.key &&
    event.minutes === other.minutes &&
    event.mgDl === other.mgDl;
  const sequence = paired
    ? event.text.replace(
        dateLabel(event.date, he),
        dateLabel(other.date, he) +
          (he ? ' וב־' : ' and ') +
          dateLabel(event.date, he),
      )
    : event?.text;
  const partial = rows(results('summary')[0]?.days).some(
    day => row(day.insulin).quality === 'partial',
  );
  const recent = differenceInCalendarDays(now, parseISO(endDate)) === 1;
  const urgent = recent && below54 >= 2;
  const askAboutSymptoms =
    !/הרגשתי|מרגיש[ה]? (?:את ה)?(?:יריד|היפו)|תסמינ|בלי שאלות|אל תשאל|לא זוכר|לא רוצה לענות|רק חלק מהן|only some|\b(?:feel|felt|symptoms?|no questions|do not ask|don['’]t (?:ask|remember))\b/i.test(
      userContext,
    );
  const focus = {
    hours,
    daysBelow70: days,
    percentBelow70: selected.percent,
    previousPercentBelow70: before,
    wholePeriodDaysBelow54: below54,
    urgent,
    askAboutSymptoms,
    example: event,
  };
  const period = he
    ? `מ־${dateLabel(startDate, true)} עד ${dateLabel(endDate, true)}`
    : dateLabel(startDate, false) + '–' + dateLabel(endDate, false);
  const when =
    hours === '00:00–24:00'
      ? he
        ? 'לאורך היממה'
        : 'Across the full day'
      : he
      ? `בין ${hours.slice(0, 5)} ל־${hours.slice(-5)}`
      : 'At ' + hours;
  const step = urgent
    ? he
      ? 'כדאי לפנות עוד היום לצוות הסוכרת לבדיקה דחופה של תוכנית האינסולין.'
      : 'Contact your diabetes team today for an urgent review of your insulin plan.'
    : he
    ? 'כדאי לבחון עם צוות הסוכרת את תוכנית האינסולין בשעות שבהן חזרו הירידות.'
    : 'Review your insulin plan with your diabetes team, focusing on the hours with recurring lows.';
  const lowDays =
    below54 === 1
      ? he
        ? 'ביום אחד'
        : 'on one day'
      : he
      ? `ב־${below54} ימים`
      : `on ${below54} days`;
  const lows = below54
    ? he
      ? `${period} נרשמו ערכים מתחת ל־54 מ״ג/ד״ל ${lowDays}.`
      : `During ${period}, the sensor recorded values below 54 mg/dL ${lowDays}.`
    : '';
  const pct = (n: number) =>
    n > 0 && n < 0.1 ? '<0.1%' : Number(n.toFixed(1)) + '%';
  const baseline =
    before === undefined
      ? ''
      : (he ? ' לעומת ' : ' vs ') +
        pct(before) +
        (he ? ' בתקופה הקודמת' : ' in the prior period');
  const noBaseline =
    before === undefined
      ? he
        ? 'אין די נתונים להשוואה לתקופה הקודמת.'
        : 'There is too little coverage for a comparison.'
      : '';
  const finding = he
    ? `${when} הסוכר היה מתחת ל־70 מ״ג/ד״ל ב־${days} ימים (${pct(
        selected.percent,
      )} מזמן המדידה${baseline}).`
    : `${when}, glucose was below 70 mg/dL on ${days} days (${pct(
        selected.percent,
      )} of observed time${baseline}).`;
  const limit = he
    ? (partial ? 'תיעוד האינסולין חלקי. ' : '') +
      'אי אפשר לקבוע מהנתונים איזו הגדרה, אם בכלל, גרמה לירידות.'
    : (partial ? 'Insulin records are partial. ' : '') +
      'The data cannot establish which setting, if any, caused the lows.';
  const followUp = lowFollowUp[he ? 'he' : 'en'].question;
  const localAnswer = [
    ['**' + step + '**', lows].filter(Boolean).join(' '),
    [!lows && period, finding, noBaseline, sequence, limit]
      .filter(Boolean)
      .join(' '),
    askAboutSymptoms && followUp,
  ]
    .filter(Boolean)
    .join('\n\n');
  const needsRewrite = (answer: string) =>
    (hours !== '00:00–24:00' && !answer.includes(hours.slice(0, 5))) ||
    !/70|%/.test(answer) ||
    (below54 > 0 && !answer.includes('54')) ||
    (urgent &&
      (!/היום|דחו[ףפ]|today|urgent/i.test(answer) ||
        !/צוות|מרפא|רופא|team|clinician|doctor/i.test(answer))) ||
    (event &&
      ((event.key === 'lastBolusStart'
        ? !/בולוס|bolus/i.test(answer)
        : !/פחמימ|carb/i.test(answer)) ||
        (!answer.includes(event.time) &&
          !answer.includes(String(event.minutes))))) ||
    (askAboutSymptoms ? !/[?؟]\s*[*_]*$/.test(answer) : /[?؟]/.test(answer));
  return {focus, localAnswer, needsRewrite};
}
