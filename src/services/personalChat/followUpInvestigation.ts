import {formatISO} from 'date-fns';
import type {AiConversationMessage} from '../../modules/ai';
import {parseFollowUpReply, sanitizeFollowUp} from './followUp';
import {declined, immediate} from './tipsPlan';
import {nightEnd, overnightHours} from './glucoseDays';

// A reply is tied to the last visible card, even after midnight. Never let
// free text, older turns or a planner expand this into a network search,
// settings access or another date range.
export function followUpInvestigation(
  previous: AiConversationMessage | undefined,
  locale: string,
  text: string,
  now: Date,
) {
  if (previous?.role !== 'assistant') {
    return;
  }
  const card = sanitizeFollowUp(previous.followUp);
  if (!card) {
    return;
  }
  const reply = parseFollowUpReply(card, locale, text);
  if (!reply) {
    return;
  }
  const {startDate, endDate, hours} = card;
  const {answers, extra} = reply;
  const today = formatISO(now, {representation: 'date'});
  const skip =
    endDate > today ||
    (endDate === today && (hours !== overnightHours || +now < nightEnd(+now))) ||
    immediate.test(extra) ||
    declined.test(extra) ||
    /אל (?:תבדוק|תחקור|תנתח)|בלי (?:בדיקה|חקירה|ניתוח)|\b(?:do not|don't|don’t|no) (?:recheck|check|investigat|analy[sz]|more reads)/i.test(
      extra,
    );
  return {
    startDate,
    endDate,
    hours,
    answers,
    extra,
    reads: skip ? [] : [{kind: 'compare' as const, startDate, endDate}],
  };
}

export function followUpInstructions(
  answers: Readonly<Record<string, string>>,
) {
  return [
    'This is the reply to the in-app questions. Address what changed in the interpretation based on the answers, or why it remains uncertain. Prioritize any current safety concern in the extra text. No new questions, parallel offers, repeated summary or settings recommendations.',
    'Use only new observations for measurements in the original period and followUp.hours. If unavailable, explicitly say what cannot be checked. Distinguish the person’s recollection from the logs. Never generalize an answer to specific dates or assume all days matched.',
    answers.profileChange &&
      'Use the reply about whether the profile was active. A sync alone cannot establish a settings change. Never attribute earlier readings to a later change.',
    answers.meal &&
      'Compare the reported eating pattern with the timing of logged carbs and bolus starts before the selected readings. A log does not verify eating time or amount.',
    answers.activity &&
      'Consider reported activity alongside the preceding hourly glucose pattern where available. Never infer activity from glucose or treat it as proof of cause.',
    answers.awareness &&
      'Symptoms describe awareness. Their absence cannot rule out a low or confirm sensor error.',
    answers.verification &&
      'Distinguish a reported fingerstick from CGM samples. Do not treat an unchecked reading as a disagreement.',
    'End with one practical observation or next step grounded in the information that was added.',
  ]
    .filter(Boolean)
    .join('\n');
}
