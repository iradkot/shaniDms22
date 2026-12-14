import {formatISO, subDays} from 'date-fns';
import type {ChatRead} from './plan';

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

export const CHAT_SCOPE = [
  'Retrospective analysis and general education only. Do not advise on treatment, direction of setting changes, dosing or future glucose effects. Demo acknowledgement does not change this.',
  'Never take external actions, diagnose or claim clinical validation. If a time-critical risk is evident, lead with concise safety guidance to follow the existing emergency plan and get urgent help. Do not treat historical readings as current.',
].join(' ');

export const REVIEW_INSTRUCTIONS = [
  'Start with the most useful finding, then the supporting numbers and one specific next check. Do not open with a refusal, disclaimer or a referral. No generic education, repeated summaries, or suggested messages for the care team unless explicitly requested. Include a brief urgent escalation when warranted.',
  'When asked what to change, directly recommend which recorded pattern or event to investigate first and why. State what the measurements cannot establish. Never propose changing an insulin setting, even qualitatively, as a hypothetical or in a simulation.',
  'When reviewing a profile, prioritize recurrent lows. Identify one exact local time window, matched dates, number of days and magnitude. Compare current with previous using supplied percentage-point differences. If absent, report insufficient coverage, never infer a difference. Time below 54 is part of time below 70. Do not add them. Respect the actual user target range.',
  'Report a relevant recorded setting change with time and units only when verified. A published default schedule is not proof of active settings or insulin delivered. Never label consecutive periods before/after a change unless dates actually align. Do not assume profile time and device time coincide. Associations are not causes.',
  'Prefer observed minutes and repeat days to isolated extremes. Co-occurrence in a time band does not establish order, same-day events or causation. For a sequence, inspect a dated event timeline first. Name a specific missing record when it limits the conclusion.',
].join('\n');

export const wantsDetail = (question: string) =>
  /\b(?:in detail|detailed|comprehensive|explain fully|full report|step by step)\b|בפירוט|בפירוט רב|בהרחבה|מפורט[תים]*|תפרט|שלב אחר שלב/i.test(
    question,
  );

export const needsShorterReply = (answer: string) =>
  answer.split(/\s+/).length > 105 || answer.length > 900;
