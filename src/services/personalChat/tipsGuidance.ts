import {differenceInCalendarDays, format, parseISO} from 'date-fns';
import {finiteNumber, isRecord} from '../../modules/shared/values';
import {buildChatFollowUp} from './followUp';
import {changeLine, referenceGap} from './reviewFacts';
import {lookbackMinutes} from './lowReadings';
import {selectLowWindow} from './review';
import {overnightHours} from './glucoseDays';

export const TIPS_INSTRUCTIONS = [
  'Personal history tips: give a concrete next step tied to the strongest measured pattern, the matched comparison where supported and what could change the interpretation. Do the available analysis yourself. No generic checklist, invitation to investigate, or instructions to open a timeline.',
  'Start with the main pattern or change, never a routine referral. When available, use focus hours, number of days (never count episodes) and one example. Omit unrelated carb totals and bolus counts. Never infer or prescribe a setting. Treat past CGM samples as historical. For recurrent readings below 54, briefly note the importance of prompt plan review if confirmed. No bold warning or arbitrary deadline based only on historical samples. If there is evidence of current danger or a severe event, prioritize safety. Never assume safety from missing data.',
  'A lowReadings example is a measurement, not onset. For one dated sample, use preceding logs within three hours, including the prior evening if supplied. A log cannot establish delivery, intake, active insulin or cause. Identify partial basal records if relevant.',
  'When focus is present, use ONLY the selected hours as your primary window. Include the exact start and end clock strings. Rank supported explanations by evidence and give one practical next step to distinguish them. Never assign causal probabilities. Use priorLogs.assessed as the denominator for three-hour lookbacks before the first low sample. Missing entries are unknown. The app appends profile timing and population reference gaps separately. Do not repeat those. Avoid canned referrals and preserve urgent safety guidance.',
  'When focus is supplied, finish with the next step. The app handles any follow-up questions separately. Do not include questions or offers in the answer. In Hebrew express ranges with the words מ־ and עד using only supplied values.',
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
      if (typeof entry.at !== 'string') {
        continue;
      }
      const elapsed = (+parseISO(at) - +parseISO(entry.at)) / 60000;
      if (!(elapsed >= 1 && elapsed <= lookbackMinutes)) {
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
  hours?: string | undefined;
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
    input.hours,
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
  const overnight = hours === overnightHours;
  const days = finiteNumber(row(current.daysWithAny).below70);
  const all = rows(compare.windows).find(w => w.localHours === '00:00–24:00');
  const windowBelow54 = finiteNumber(row(current.daysWithAny).below54);
  const wholePeriodDaysBelow54 = finiteNumber(
    row(row(all?.current).daysWithAny).below54,
  );
  const below54 = wholePeriodDaysBelow54 ?? windowBelow54;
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
  const partial = [...results('summary'), ...results('events')].some(result =>
    rows(result.days).some(day => row(day.insulin).quality === 'partial'),
  );
  const age = differenceInCalendarDays(now, parseISO(endDate));
  const recent = age === 1 || (overnight && age === 0);
  // Historical samples cannot tell us whether lows were confirmed or current.
  const repeatedVeryLowReadings = recent && below54 >= 2;
  const profile = selected.window.profileComparison;
  const supplement = [
    changeLine(profile, endDate, he),
    referenceGap(all?.current, span, he, userContext),
  ]
    .filter(Boolean)
    .join('\n\n');
  const priorLogs = row(selected.window.priorLogs);
  const {assessed, bolus, carbs} = priorLogs;
  const evidence =
    typeof assessed === 'number' &&
    assessed >= 2 &&
    typeof bolus === 'number' &&
    typeof carbs === 'number'
      ? he
        ? `ב־${assessed} ימים שנבדקו, בשלוש השעות לפני המדידה הנמוכה הראשונה בחלון נרשם בולוס ב־${bolus} ימים ופחמימות ב־${carbs}.`
        : `In the three hours before the first low sample in this window, ${bolus} of ${assessed} assessed days had a bolus log and ${carbs} had a carb entry.`
      : undefined;
  const followUp = buildChatFollowUp({
    startDate,
    endDate,
    hours,
    hasPriorLog:
      !!event || Number(priorLogs.bolus) > 0 || Number(priorLogs.carbs) > 0,
    profileChange: !!row(profile).change,
    userContext,
  });
  const focus = {
    hours,
    priorLogs,
    daysBelow70: days,
    percentBelow70: selected.percent,
    previousPercentBelow70: before,
    wholePeriodDaysBelow54,
    windowDaysBelow54: windowBelow54,
    repeatedVeryLowReadings,
    example: event,
  };
  const period = he
    ? recent && span === 7
      ? 'במהלך השבוע'
      : `מ־${dateLabel(startDate, true)} עד ${dateLabel(endDate, true)}`
    : recent && span === 7
    ? 'the week'
    : dateLabel(startDate, false) + '–' + dateLabel(endDate, false);
  const when =
    hours === '00:00–24:00'
      ? he
        ? 'לאורך היממה'
        : 'Across the full day'
      : he
      ? `בין ${hours.slice(0, 5)} ל־${hours.slice(-5)}`
      : 'At ' + hours;
  const pct = (n: number) =>
    n > 0 && n < 0.1 ? '<0.1%' : Number(n.toFixed(1)) + '%';
  const title = he
    ? `**הייתי מתמקד בירידות ${when}**`
    : `**Focus on lows ${when.toLowerCase()}**`;
  const baseline =
    before === undefined
      ? ''
      : (he ? ' לעומת ' : ' vs ') +
        pct(before) +
        (he ? ' בתקופה הקודמת' : ' previously');
  const observed = finiteNumber(current.daysObserved);
  const count =
    overnight && observed && observed >= days && observed <= span
      ? he
        ? `${days} מתוך ${observed} לילות עם מדידות`
        : `${days} of ${observed} observed nights`
      : he
      ? `${days} ${overnight ? 'לילות' : 'ימים'}`
      : `${days} ${overnight ? 'nights' : 'days'}`;
  const finding = he
    ? `מתחת ל־70 מ״ג/ד״ל ב־${count} (${pct(
        selected.percent,
      )} מהזמן שנמדד${baseline}).`
    : `Below 70 mg/dL on ${count} (${pct(
        selected.percent,
      )} of observed time${baseline}).`;
  const nightCount = overnight && windowBelow54 === below54;
  const lowDays = nightCount
    ? below54 === 1
      ? 'בלילה אחד'
      : `ב־${below54} לילות`
    : below54 === 1
    ? 'ביום אחד'
    : `ב־${below54} ימים`;
  const unit = nightCount ? 'night' : 'day';
  const scope = nightCount
    ? period
    : he
    ? period + ', בכל שעות היממה יחד,'
    : 'all hours of ' + period;
  const lows = !below54
    ? ''
    : he
    ? `${scope} נמדדו ערכים מתחת ל־54 ${lowDays}.`
    : `Across ${scope}, the sensor recorded values below 54 on ${below54} ${unit}${
        below54 === 1 ? '' : 's'
      }.`;
  const review = repeatedVeryLowReadings || (overnight && recent && below54 > 0)
    ? he
      ? 'אם אומתו, חשוב לבחון בהקדם את התוכנית עם מרפאת הסוכרת.'
      : 'If confirmed, review the plan promptly with your diabetes team.'
    : '';
  const limit = partial
    ? he
      ? 'תיעוד האינסולין חלקי. הסיבה לירידות לא ברורה.'
      : 'Insulin records are partial. The cause is unclear.'
    : he
    ? 'הנתונים לא מראים מה גרם לירידות.'
    : 'These records cannot show the cause.';
  const nextStep = !overnight
    ? ''
    : event?.key === 'lastBolusStart' || Number(bolus) > 0
    ? he
      ? 'כדאי לתעד אם הבולוס שלפני הירידה היה לארוחה או לתיקון.'
      : 'Note whether the preceding bolus was for a meal or a correction.'
    : event?.key === 'lastCarbEntry' || Number(carbs) > 0
    ? he
      ? 'כדאי לציין אם רישום הפחמימות היה לארוחה או לטיפול בירידה.'
      : 'Note whether the carb entry was for a meal or to treat a low.'
    : he
    ? 'כדאי לבדוק עם צוות הסוכרת את האינסולין שסופק בפועל לפני הירידות לעומת לילות דומים.'
    : 'Review actual insulin delivery before the lows with your diabetes team, comparing similar nights.';
  const localAnswer = [
    title,
    [finding, evidence, sequence, limit, nextStep]
      .filter(Boolean)
      .map(line => '• ' + line)
      .join('\n'),
    [lows, review].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join('\n\n');
  const needsRewrite = (answer: string) =>
    (input.hours === overnightHours &&
      !/כדאי|מומל[צץ]|לתעד|לבדוק|לברר|לציין|להשוות|לבחון|צוות|\b(?:note|check|record|review|compare|track|discuss|clarify)\b/i.test(
        answer,
      )) ||
    (hours !== '00:00–24:00' &&
      (!answer.includes(hours.slice(0, 5)) ||
        !answer.includes(hours.slice(-5)) ||
        rows(compare.windows).some(
          w =>
            typeof w.localHours === 'string' &&
            w.localHours !== hours &&
            w.localHours !== '00:00–24:00' &&
            answer.includes(w.localHours.slice(0, 5)) &&
            answer.includes(w.localHours.slice(-5)),
        ))) ||
    /זה נושא לצוות|רק הצוות המטפל|that.s (?:up to|for) (?:your|the) (?:team|doctor)/i.test(
      answer,
    ) ||
    !/70|%/.test(answer) ||
    (below54 > 0 && !answer.includes('54')) ||
    // Do not require a same-day deadline or give it emphasis when the
    // only evidence is a count of historical sensor readings.
    (repeatedVeryLowReadings &&
      (!/תוכ?נית|צוות|רופא|מרפא|plan|team|clinician|doctor/i.test(answer) ||
        /(?:היום|today)[^.!?\n]{0,65}(?:צוות|רופא|מרפא|doctor|clinician|team)|(?:צוות|רופא|מרפא|doctor|clinician|team)[^.!?\n]{0,65}(?:היום|today)/i.test(
          answer,
        ))) ||
    (event &&
      ((event.key === 'lastBolusStart'
        ? !/בולוס|bolus/i.test(answer)
        : !/פחמימ|carb/i.test(answer)) ||
        (!answer.includes(event.time) &&
          !answer.includes(String(event.minutes))))) ||
    /[?؟]/.test(answer);
  return {focus, followUp, localAnswer, needsRewrite, supplement, evidence};
}
