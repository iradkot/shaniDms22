import {formatISO, parseISO, subDays} from 'date-fns';
import {finiteNumber, isRecord} from '../../modules/shared/values';
import type {ChatDataRequest} from './data';
import type {ChatRead} from './plan';
import {overnightHours} from './glucoseDays';

// Keep the requested time band even when another band has more low readings.
// Match whole words so a reference to Nightscout alone cannot select it.
export function requestedLowHours(question: string) {
  if (
    /(?:לא|בלי|מלבד|למעט) (?:ב?לילה|ב?לילות)|\b(?:not|except|excluding|without) (?:at )?(?:night|overnight)\b/i.test(
      question,
    )
  ) {
    return;
  }
  const overnight =
    /(?:^|[^א-ת])ו?[בהל]?(?:לילה|לילות|לילי(?:ים|ת|ות)?)(?![א-ת])|\b(?:overnight|nocturnal|night(?:time|s|ly)?)\b/i;
  return overnight.test(question) ? overnightHours : undefined;
}

/** Use local calendar days. Neither a partial day nor a rolling 24h window
 * is directly comparable with the same hours on a complete day. */
export function expandReview(reads: readonly ChatRead[], now: Date) {
  const day = (back: number) =>
    formatISO(subDays(now, back), {representation: 'date'});
  return reads.flatMap((read): Exclude<ChatRead, {kind: 'review'}>[] =>
    read.kind === 'review'
      ? [
          // Include the baseline and the latest published profile, up to the
          // provider's history limit. The comparison is descriptive only.
          {
            kind: 'insight',
            name: 'profile',
            days: Math.min(30, 2 * read.days + 1),
          },
          {kind: 'compare', startDate: day(read.days), endDate: day(1)},
        ]
      : [read],
  );
}

/**
 * During a review, inspect the app's own ranked examples rather than asking
 * the user to open the timeline. The examples are for context, not a sample
 * from which to extrapolate a cause or estimate the frequency of a pattern.
 */
export function selectLowWindow(
  read: ChatDataRequest,
  result: unknown,
  hours?: string,
) {
  if (
    read.kind !== 'compare' ||
    !isRecord(result) ||
    result.source !== 'Nightscout' ||
    !Array.isArray(result.windows)
  ) {
    return;
  }
  let selected:
    | {dates: string[]; window: Record<string, unknown>; percent: number}
    | undefined;
  for (const window of result.windows) {
    if (
      !isRecord(window) ||
      !isRecord(window.current) ||
      (hours && window.localHours !== hours)
    ) {
      continue;
    }
    const {quality, percent, daysWithAny, datesWithMostMinutesBelow70} =
      window.current;
    const low = isRecord(percent) ? finiteNumber(percent.below70) : undefined;
    if (
      quality !== 'adequate' ||
      !low ||
      low <= (selected?.percent ?? 0) ||
      low > 100 ||
      !isRecord(daysWithAny) ||
      (finiteNumber(daysWithAny.below70) ?? 0) < 2 ||
      !Array.isArray(datesWithMostMinutesBelow70)
    ) {
      continue;
    }
    const examples = datesWithMostMinutesBelow70.filter(
      (date): date is string =>
        typeof date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        date >= read.startDate &&
        date <= read.endDate &&
        Number.isFinite(+parseISO(date)),
    );
    if (examples.length) {
      selected = {
        percent: low,
        window,
        dates: [...new Set(examples)].slice(0, 2),
      };
    }
  }
  return selected;
}

export function reviewExamples(
  read: ChatDataRequest,
  result: unknown,
  hours?: string,
): ChatDataRequest[] {
  const dates = selectLowWindow(read, result, hours)?.dates ?? [];
  return dates.map(date => ({kind: 'events', startDate: date, endDate: date}));
}

export const CHAT_SCOPE = [
  'Retrospective analysis and general education only. Do not advise on treatment, direction of setting changes, dosing or future glucose effects. Demo acknowledgement does not change this.',
  'Never take external actions, diagnose or claim clinical validation. If a time-critical risk is evident, lead with concise safety guidance to follow the existing emergency plan and get urgent help. Do not treat historical readings as current.',
].join(' ');

export const DIALOGUE_INSTRUCTIONS = [
  'Keep one thread. Respond naturally to the latest message, including short answers to your last question. If the person also asks for an investigation, use their answer to interpret that investigation now. If they ask only for a report, give that report without steering elsewhere.',
  'Answer a simple question directly and stop. For an analysis, lead with one useful finding in plain language and briefly explain what supports it. Use a short bold finding, then at most two brief lines of evidence, one thought per line. Use bullet points for separate observations. Skip unrelated totals and callback scripts. No routine greetings, scripted empathy or end-of-turn menu.',
  'If a missing personal detail would materially change the interpretation, end with ONE easy question about that detail. First check available records and prior answers. Do not re-ask a known fact, pile multiple questions into one sentence, offer parallel work or promise background tasks. If they decline or do not remember, move on.',
  'Use patientContext sparingly. Saved notes are dated user statements, not measurements, diagnoses, permission, or proof of cause. Current corrections override older notes. Only mention a note relevant to this turn, naturally, and never quote internal metadata. If needsConfirmation is true, do not assume it still applies. Confirm it only if it matters. Never claim to remember an unsupplied fact or to have saved anything.',
  'Use local dates and clock times the reader can scan, round percentages to one decimal when appropriate and express long durations as approximate hours and whole minutes. Keep units, clinically material precision, and uncertainty. Do not round partial coverage to complete.',
].join('\n');

export const REVIEW_INSTRUCTIONS = [
  'For personal reviews, focus on one supported pattern. Do not open with a refusal, disclaimer or a referral. No generic education, repeated summaries, or suggested messages for the care team unless explicitly requested. Escalate when warranted by current risk.',
  'When asked what to change, directly recommend which recorded pattern or event to investigate first and why. State what the measurements cannot establish. Never propose changing an insulin setting, even qualitatively, as a hypothetical or in a simulation.',
  'When reviewing a profile, prioritize recurrent lows. Identify one local time window, number of days and magnitude. Compare like hours using only supplied measures. Let the app show dates and paired values when a chart is attached. Compare periods only if changePercentagePoints is present, including for overnight-only results without a chart. Time below 54 is part of time below 70. Do not add them. Respect the actual user target range.',
  'Report a relevant recorded setting change with time and units only when verified. A published default schedule is not proof of active settings or insulin delivered. Never label consecutive periods before/after a change unless dates actually align. Do not assume profile time and device time coincide. Associations are not causes.',
  'Prefer observed minutes and repeat days to isolated extremes. Co-occurrence in a time band does not establish order, same-day events or causation. For a sequence use a dated event timeline. Use available event reads now instead of telling the user to inspect them. Dates selected by time below 70 are examples only. A logged carb entry is not proof of a meal, and an hourly minimum is not the start of an episode. Name a specific missing record when it limits the conclusion.',
  'Answer for the requested hours first. For overnight lows use the local 00:00–06:00 window, including only dates actually covered. Never substitute a stronger daytime pattern or assign full-day counts to the night. Label a whole-day safety finding separately. Do not dismiss reported lows because the available sensor sample is sparse or empty.',
  'Keep data sources independent. A missing or declined profile limits settings analysis only. A failed CGM read means the app could not retrieve readings, not that the sensor stopped or no lows occurred. If the read succeeded but had gaps, specify the hours covered and what remains unknown. Do not infer a connection or permission problem without evidence. If no usable readings came through, suggest one specific check, such as whether Nightscout shows glucose on a named night, and prompt care-team review for reported recurrent lows.',
  'For recurring overnight lows give one practical next step based on the preceding evening. If a bolus precedes a sample, distinguish a meal bolus from a correction only with evidence, otherwise suggest noting its purpose. If food timing is unclear, suggest recording when dinner actually started. For a recurring pattern without clear log context, recommend reviewing actual delivery and Loop activity before those readings with the diabetes team. Do not assume basal excess, suggest bedtime food or change treatment.',
].join('\n');

export const wantsDetail = (question: string) =>
  /\b(?:in detail|detailed|comprehensive|explain fully|full report|step by step)\b|בפירוט|בפירוט רב|בהרחבה|מפורט[תים]*|תפרט|שלב אחר שלב/i.test(
    question,
  );

export const needsShorterReply = (answer: string) =>
  answer.split(/\s+/).length > 68 ||
  answer.length > 480 ||
  answer.split('\n').some(line => line.trim().split(/\s+/).length > 26);

// A second writing pass is the limit. Keep every qualifier when a long
// paragraph remains, including decimals, dates, citations and units.
export const separateLongParagraphs = (answer: string) =>
  answer
    .split('\n')
    .map(line => {
      if (line.trim().split(/\s+/).length <= 26 || /[*`]|https?:/.test(line)) {
        return line;
      }
      return line.replace(/([.!?]) +(?=[א-תA-Z])/g, '$1\n');
    })
    .join('\n');

/** A bounded second writing pass can correct a split conversation. Never
 * strip sentences from the reply as they might include a safety qualifier. */
export const needsSingleThread = (answer: string, question: string) =>
  !/(?:\b(?:questions|quiz|interview)\b|שאלות|שאלון|ראיון)/i.test(question) &&
  ((answer.match(/[?؟]+/g)?.length ?? 0) > 1 ||
    /(?:בינתיים|במקביל)[, ]+(?:אני )?(?:אוכל|יכול|אבדוק|אפשר)|\b(?:meanwhile|in the meantime),? I (?:can|will)\b/i.test(
      answer,
    ));

export const requestsInvestigation = (question: string) =>
  /\b(?:research|investigate|analyse|analyze|compare|dig deeper|look into|deep dive)\b|(?:^|[\s,])ו?(?:[תל]?(?:חקור|בדוק|נתח)|תשווה|השוואה|ניתוח|להעמיק|לעומק|להשוות)(?=[\s,.!?]|$)/i.test(
    question,
  );

/** The writer cannot persist a note. Detect explicit promises without
 * treating a reference to something already in memory as a new save. */
export const claimsSavedMemory = (text: string) =>
  /(?:^|[\s,.!])(?:שמרתי|אשמור|אזכור|אֶזְכּוֹר|רשמתי (?:לי |אותו |אותה )?בזיכרון|נשמר בזיכרון)(?:[\s,.!]|$)|\b(?:I(?:['’]ve| have)? saved|I(?:['’]ll| will) (?:save|remember)|saved (?:this |that )?(?:to|in) (?:my )?memory)\b/i.test(
    text.replace(/\*\*/g, ''),
  );
