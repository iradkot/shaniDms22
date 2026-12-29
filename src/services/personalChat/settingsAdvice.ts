import {ADVISORY_RULES} from '../aiRecommendations/recommendationOrchestrator';
import {CHAT_SCOPE, REVIEW_INSTRUCTIONS} from './review';

/**
 * Personal settings suggestions are off until the person accepts the warning
 * on this device. The numbers always come from the local Autotune-style
 * calculation. A language model may discuss them, never originate them.
 */

const SETTING =
  /autotune|אוטוטיון|הגדרות|תכנית|תוכנית|פרופיל|בזאל|בסאל|באזל|רגישות|יחס(?:י)? (?:ה)?פחמימ|לופ|\b(?:loop|settings?|basal|isf|icr|carb ratios?|sensitivity|profile)\b/i;
const ASK =
  /autotune|אוטוטיון|המלצ|תמליץ|תמליצי|להמליץ|תציע|תציעי|הצע[הות]|כדאי לשנות|מה (?:כדאי )?לשנות|איך (?:אפשר |כדאי |צריך )?לשנות|צריך לשנות|לכוון|לכוונן|כיוונון|\b(?:recommend(?:ation|ations|ed)?|suggest(?:ion|ions|ed)?|should i (?:change|adjust)|what (?:should i|to) (?:change|adjust)|how (?:should|can|do|could) i (?:change|adjust|tune)|tun(?:e|ing)|tweak)\b/i;
/** A question about what was recorded is history, not a request to tune. */
const HISTORY = /נרשמו|נרשם|\brecorded\b|\bwere (?:made|logged)\b/i;

export const asksSettingsChange = (question: string) =>
  question.length <= 400 &&
  SETTING.test(question) &&
  ASK.test(question) &&
  !HISTORY.test(question);

/** Days named in the question, otherwise two weeks. */
export const settingsDays = (question: string) => {
  const weeks = question.match(/(\d{1,2})\s*(?:שבועות|weeks?)/i);
  const days = question.match(/(\d{1,2})\s*(?:ימים|יום|days?)/i);
  const value = weeks ? Number(weeks[1]) * 7 : days ? Number(days[1]) : 14;
  return Math.min(30, Math.max(3, value));
};

export const SETTINGS_OFFER = {
  he: 'אפשר לחשב הצעה מספרית לשינוי בזאל, רגישות ויחס פחמימות בסגנון Autotune. זה כבוי עד שמאשרים את האזהרה למטה.',
  en: 'I can compute a numeric Autotune-style suggestion for basal, sensitivity and carb ratio. It stays off until you accept the warning below.',
} as const;

export const settingsUnavailable = (
  reason: 'profile' | 'history' | 'recentChange',
  locale: 'en' | 'he',
) => {
  const he = locale === 'he';
  switch (reason) {
    case 'profile':
      return he
        ? '**אי אפשר לחשב כרגע.** לא נמצא ב־Nightscout פרופיל מלא עם בזאל, רגישות ויחס פחמימות.'
        : '**Cannot compute right now.** Nightscout has no complete profile with basal, sensitivity and carb ratio.';
    case 'recentChange':
      return he
        ? '**מוקדם מדי.** ההגדרות שונו לפני פחות מיומיים מלאים, ואין עדיין מספיק נתונים על ההגדרות הנוכחיות.'
        : '**Too early.** The settings changed less than two full days ago, so there is not enough data on the current ones yet.';
    default:
      return he
        ? '**אי אפשר לחשב כרגע.** חסרים נתוני סוכר או אינסולין מ־Nightscout לתקופה הזו.'
        : '**Cannot compute right now.** Glucose or insulin history from Nightscout is missing for this period.';
  }
};

const cut = (text: string, sentence: string) => {
  if (!text.includes(sentence)) {
    throw new Error('Chat rules changed. Update the personal settings rules.');
  }
  return text.replace(sentence, '').replace(/  +/g, ' ');
};

const PERSONAL_OVERRIDE = [
  'The person turned on personal settings suggestions on this device and accepted the warning. This is their own tool. Be blunt and practical. Lead with the bottom line. No disclaimers, no referrals, no hedging beyond one short clause on what data is missing.',
  'You may discuss which basal, sensitivity (ISF) or carb-ratio windows to change, in which direction and by how much. Every number for a setting must be copied from an app-computed settings suggestion in the conversation. Never invent, extrapolate or recompute a setting value. If none was computed yet, say that asking "recommend settings changes" will compute one.',
  'Never tell the person to take or skip a dose now, and never give a bolus amount. The app does not change anything in Loop or Nightscout.',
].join('\n');

/** The usual chat rules with the ban on settings direction lifted. */
export function personalSettingsRules() {
  return {
    advisory: cut(
      ADVISORY_RULES,
      'Never prescribe, calculate, or suggest an insulin dose, correction dose, basal rate, carb ratio, sensitivity, or numerical therapy-setting change. Never change treatment, Loop, or Nightscout.',
    ),
    scope: cut(
      CHAT_SCOPE,
      'Retrospective analysis and general education only. Do not advise on treatment, direction of setting changes, dosing or future glucose effects. Demo acknowledgement does not change this.',
    ),
    review: cut(
      REVIEW_INSTRUCTIONS,
      ' Never propose changing an insulin setting, even qualitatively, as a hypothetical or in a simulation.',
    ),
    override: PERSONAL_OVERRIDE,
  };
}
