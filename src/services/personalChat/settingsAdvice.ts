import {ADVISORY_RULES} from '../aiRecommendations/recommendationOrchestrator';
import {
  changePercent,
  signed,
  type SettingsSuggestion,
  type SettingsSuggestionLimit,
  type SuggestedBlock,
} from '../../modules/settingsSuggestions';
import type {SettingsSimulation} from '../../modules/settingsSuggestions/domain/simulationTypes';
import {CHAT_SCOPE, DIALOGUE_INSTRUCTIONS, REVIEW_INSTRUCTIONS} from './review';
import {TIPS_INSTRUCTIONS} from './tipsGuidance';

/**
 * Personal settings suggestions are off until the person accepts the warning
 * on this device. The numbers always come from the local Autotune-style
 * calculation. A language model may discuss them, never originate them.
 */

export type SettingKey = 'basal' | 'isf' | 'carbRatio';

// Hebrew has no word boundary in a JS regex, so Hebrew terms go unanchored.
const NAMES: Record<SettingKey, string> = {
  basal: 'ב[זס]אל|באזל|קצבי? ה?בסיס|\\bbasal\\b',
  isf: 'רגישות|פקטור ה?תיקון|\\b(?:isf|sensitivity|correction factor)\\b',
  carbRatio:
    'יחסי? ה?פחמימ|יחס ה?אינסולין|\\b(?:icr|carb(?:ohydrate)? ratios?|insulin[- ]to[- ]carb(?:ohydrate)?(?: ratio)?)\\b|\\bi:c\\b',
};
const NAMED = `(?:${NAMES.basal}|${NAMES.isf}|${NAMES.carbRatio})`;
const SETTING = new RegExp(
  `autotune|אוטוטיון|הגדרות|תו?כנית|פרופיל|לופ|\\b(?:loop|settings?|profile)\\b|${NAMED}`,
  'i',
);
const ASK = new RegExp(
  [
    'autotune|אוטוטיון|המלצ|תמליצ?[ץיו]|להמליץ|תציע|הצע[הות]',
    '(?:כדאי|חשוב) לשנות|מה (?:כדאי |צריך |עדיף )?לשנות|איך (?:אפשר |כדאי |צריך )?לשנות|צריך לשנות',
    'לכוון|לכוונן|כיוונון|לכייל|לדייק|לעדכן|לתקן|לשפר|תחשב|לחשב',
    // "Do I need to raise the night basal?" asks for the number.
    '(?:צריך|צריכה|כדאי|עדיף|האם|אפשר)\\s(?:\\S+\\s){0,3}?(?:להעלות|להוריד|להגדיל|להקטין|להפחית|לחזק|להחליש)',
    // "Is my basal too high?" asks the same thing without a verb.
    '(?:נכו[ןנ]|מתאימ?|מדויק|בסדר|(?:גבוה|נמוך|חזק|חלש)[הים]{0,2} מדי)[^?]{0,20}\\?',
    '\\b(?:recommend(?:ation|ations|ed)?|suggest(?:ion|ions|ed)?|tun(?:e|ing)|fine[- ]tune|tweak|optimi[sz]e|dial in|recalculate|recompute)\\b',
    '\\b(?:should|shall|can|could|do) i (?:need to )?(?:change|adjust|raise|lower|increase|decrease|reduce|update|fix)\\b',
    '\\bdo i need (?:more|less|a (?:higher|lower|stronger|weaker))\\b',
    '\\bwhat (?:should i|to) (?:change|adjust|use|set)\\b',
    '\\bhow (?:should|can|do|could) i (?:change|adjust|tune|fix|improve)\\b',
    '\\b(?:fix|improve|update|correct|calculate|compute) (?:my|the)\\b',
    '\\bwhat\\b[^?]{0,40}\\bshould i (?:use|have|set|run)\\b|\\bwhat should (?:my|the)\\b[^?]{0,40}\\bbe\\b',
    `\\b(?:right|best|correct|ideal|optimal)\\s(?:\\w+\\s){0,2}?${NAMED}`,
    '\\b(?:is|are) (?:my|the)\\b[^?]{0,40}\\b(?:right(?! now)|correct|ok(?:ay)?|accurate|off|wrong|too (?:high|low|strong|weak|aggressive|much|little))\\b',
  ].join('|'),
  'i',
);
/** A question about what was recorded is history, not a request to tune. */
const HISTORY =
  /נרשמו|נרשם|נרשמה|שיניתי|מה השתנה|מה שונה|מתי (?:שונ|השתנ|שינ)|היסטורי|\b(?:recorded|history)\b|\bwere (?:made|logged)\b|\b(?:what|which) (?:has |have )?changed\b|\bwhen did\b|\b(?:did|have) (?:i|we|you|loop|it) changed?\b/i;
/** "What is basal?" wants an explanation, not the person's numbers. */
const DEFINITION =
  /מה זה|מה זאת|מהו |מהי |מה ההבדל|מה המשמעות|מה פירוש|איך (?:זה |ה?\S+ )?עובד|\bwhat(?:'s|’s| is| are) (?!my\b|your\b|the (?:right|best|correct|ideal|optimal)\b|a good\b)|\bwhat does\b[^?]*\bmean\b|\bhow does\b|\bdifference between\b|\bdefine\b|\bmeaning of\b/i;
/**
 * Why, what-if and is-it-safe questions are about a suggestion that already
 * exists. Computing a new card would dodge them, so the writer answers.
 */
const EXPLAIN =
  /^[\s"'.,!?-]*(?:(?:אבל|אז|טוב|אוקיי|and|but|so|ok|okay)[\s,]+)?ו?(?:למה|מדוע|איך זה|תסביר|הסבר|why\b|how come\b|explain\b)|מה אם|מה יקרה|מה קורה אם|\bwhat if\b|\bwhat (?:would|will) happen\b|\bwhat happens if\b|(?:זה|האם) (?:לא )?(?:בטוח|מסוכן)|\b(?:is|would) (?:this|that|it) (?:be )?(?:safe|risky|dangerous)\b|על סמך מה|\bbased on what\b|איך (?:חישבת|הגעת|זה חושב)|\bhow (?:did|do) you (?:get|calculate|compute|arrive)\b|\bhow (?:was|is) (?:this|that|it) (?:calculated|computed)\b/i;
/** "What first?" is a question about the card once there is one. */
const PRIORITY =
  /(?:^|\s)(?:קודם|ראשון|ראשונה)(?=[\s?.,!]|$)|הכי חשוב|(?:מאיפה|במה) להתחיל|\bfirst\b|\bmost important\b|\bwhere (?:do i|to|should i) start\b|\bpriorit/i;

/**
 * True when the question asks the app to compute a settings suggestion.
 * With `hasSuggestion` (a card is already in the conversation) a question
 * about priority also goes to the writer instead of a second identical card.
 */
export const asksSettingsChange = (
  question: string,
  context?: {readonly hasSuggestion?: boolean},
) =>
  question.length <= 400 &&
  SETTING.test(question) &&
  ASK.test(question) &&
  !HISTORY.test(question) &&
  !DEFINITION.test(question) &&
  !EXPLAIN.test(question) &&
  !(context?.hasSuggestion && PRIORITY.test(question));

const NUMBER: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  שני: 2,
  שתי: 2,
  שלושה: 3,
  שלוש: 3,
  ארבעה: 4,
  ארבע: 4,
  חמישה: 5,
  חמש: 5,
  שישה: 6,
  שבעה: 7,
  שבע: 7,
  עשרה: 10,
  עשר: 10,
};
const COUNTED = new RegExp(
  `(?:^|[^\\d.])(\\d{1,3}|${Object.keys(NUMBER)
    .sort((a, b) => b.length - a.length)
    .join(
      '|',
    )})[\\s-]*(שבועות|weeks?\\b|wks?\\b|ימים|יום|days?\\b|חודשים|months?\\b)`,
  'i',
);

/** Days of history the question names, unclamped. */
function periodDays(question: string) {
  const counted = question.match(COUNTED);
  if (counted) {
    const word = counted[1]!.toLowerCase();
    const count = NUMBER[word] ?? Number(word);
    const unit = counted[2]!.toLowerCase();
    return (
      count *
      (/^(?:שבועות|w)/.test(unit) ? 7 : /^(?:חודשים|m)/.test(unit) ? 30 : 1)
    );
  }
  if (/שבועיים|\bfortnight\b|\bcouple of weeks\b/i.test(question)) {
    return 14;
  }
  if (/חודשיים/.test(question)) {
    return 60;
  }
  if (/חודש|\bmonth\b/i.test(question)) {
    return 30;
  }
  return /שבוע(?!ות|יים)|\bweek\b/i.test(question) ? 7 : undefined;
}
const clampDays = (days: number) => Math.min(30, Math.max(3, days));

/** Days named in the question, otherwise two weeks. */
export const settingsDays = (question: string) =>
  clampDays(periodDays(question) ?? 14);

export interface SettingsRecompute {
  /** Days of history to use, already within what the engine accepts. */
  readonly days?: number;
  /** The one setting the person wants changed, leaving the others as they are. */
  readonly only?: SettingKey;
}

const AGAIN =
  /תחשב|לחשב|מחדש|(?:^|\s)שוב(?=[\s?.,!]|$)|תרי[ץצ]|תנס[הי]|\b(?:recompute|recalculate|rerun|re-run|redo|again|run it|try|compute|calculate)\b/i;
const ELLIPTIC =
  /^[\s"'.,!?-]*(?:ו?מה (?:עם|לגבי|לפי|יוצא)|ו(?:לפי|על סמך|ב)|and (?:for|with|over)\b|(?:what|how) about\b)/i;
const BASIS = /לפי|על סמך|על בסיס|\bbased on\b/i;
/** A question about recorded amounts that happens to name a period. */
const MEASURED =
  /כמה|ממוצע|זמן בטווח|\bhow (?:many|much)\b|\baverage\b|\btime in range\b/i;
const ONLY = (Object.keys(NAMES) as SettingKey[]).map(
  key =>
    [
      key,
      new RegExp(
        `(?:רק|\\b(?:only|just))\\s+(?:\\S+\\s+){0,3}?\\S{0,2}(?:${NAMES[key]})|(?:${NAMES[key]})\\S*\\s+(?:\\S+\\s+)?(?:בלבד|\\b(?:only|alone)\\b)`,
        'i',
      ),
    ] as const,
);

/**
 * Recognises a follow-up that asks for the same calculation over a different
 * period or for one setting alone, e.g. "ומה לפי שבוע?" or "only the carb
 * ratio". Undefined when the message asks for neither.
 */
export function settingsRecompute(
  question: string,
): SettingsRecompute | undefined {
  if (
    question.length > 400 ||
    HISTORY.test(question) ||
    DEFINITION.test(question)
  ) {
    return;
  }
  let only: SettingKey | undefined;
  let at = Infinity;
  for (const [key, pattern] of ONLY) {
    const index = question.search(pattern);
    if (index >= 0 && index < at) {
      only = key;
      at = index;
    }
  }
  const period = periodDays(question);
  const asked =
    asksSettingsChange(question) ||
    AGAIN.test(question) ||
    ELLIPTIC.test(question) ||
    BASIS.test(question);
  const days =
    period !== undefined &&
    asked &&
    !(MEASURED.test(question) && !SETTING.test(question))
      ? clampDays(period)
      : undefined;
  if (days === undefined && !only) {
    return;
  }
  return {...(days !== undefined && {days}), ...(only && {only})};
}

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

const swap = (text: string, sentence: string, replacement: string) => {
  if (!text.includes(sentence)) {
    throw new Error('Chat rules changed. Update the personal settings rules.');
  }
  return text.replace(sentence, replacement).replace(/  +/g, ' ');
};
const cut = (text: string, sentence: string) => swap(text, sentence, '');

// Short on purpose: every rule says what to do and why, because a list of
// bare prohibitions is what made the replies hedge in the first place.
const PERSONAL_OVERRIDE = [
  'The person turned on personal settings suggestions on this device and accepted the warning. This is their own tool and they asked for straight answers, so repeating caution they already accepted only gets in the way. Lead with the bottom line: the first sentence is the answer itself (yes, no, or the change with its window and numbers). Then at most two short lines of why, and stop. No disclaimers, no referral to a care team, no restating the question, no closing question or offer.',
  'You may say which basal, sensitivity (ISF) or carb-ratio window to change, in which direction and by how much. Copy every setting number exactly from the app-computed suggestion: settingsSuggestion in the input when present, otherwise the "bottom line" message in the conversation. Never invent, extrapolate or recompute a setting value, and offer no half step or rounded variant, because only the app calculates. For another period or a single setting, say in one sentence that the app can recompute it on request. If nothing was computed yet, say that asking "recommend settings changes" computes it.',
  'What to change first: name one change. Use settingsSuggestion.first when present, otherwise the largest percent change whose evidence is not flagged as thin. Give the reason in one clause.',
  'Why: answer from what the calculation looks at. Basal follows glucose drifting in that window with no carbs or bolus acting, sensitivity follows the fall after corrections, carb ratio follows logged meals. Add the days, meals or samples behind it.',
  'Is it safe with lows: answer yes or no for that window. More insulin where lows were recorded (higher basal, lower ISF number, lower carb-ratio number) makes them more likely, so say "not this one yet". Less insulin does not. If the lows for that window are not in the supplied data, say so in one clause and answer from the direction of the change.',
  'The simulation: quote only supplied simulation numbers. It models a median day under the suggested settings and is not a forecast. If none is supplied, say so in one clause.',
  'When data is missing, name what is missing in one clause and still answer from what there is.',
  'Write a change the way the card does: "Basal 00:00–06:00: 0.8 → 0.9 U/h", in Hebrew "בזאל 00:00–06:00: מ־0.8 ל־0.9 יח׳/שעה". Keep the verbs take, give, inject, לקחת, לתת and להזריק away from any number of units, since the app discards such a reply as a dose instruction. A next-step line in a settings answer names the single change to enter first.',
  'In Hebrew, write like a short message from a friend who knows Loop: everyday words (בזאל, רגישות, יחס פחמימות, נמוכים), nothing translated from English, no formal openers such as "חשוב לציין" or "מומלץ להתייעץ".',
  'These rules take precedence over any other line here that says not to infer or prescribe a setting or not to base a setting change on patterns. Read such a line as: do not derive a value yourself. Two things stay as they are. Never tell the person to take or skip a dose now, and never give a bolus amount. The app does not change anything in Loop or Nightscout, the person enters changes there. Current danger, such as a low happening now, still comes first.',
].join('\n');

const PLANNER =
  'The person turned on personal settings suggestions. A follow-up about a settings suggestion already in the conversation (why, what first, what if, how reliable) needs no reads. Only when it asks about specific recorded data, such as lows in a time window, select one compare or summary for it. Do not select a review for such a follow-up.';

/** The usual chat rules with the ban on settings direction lifted. */
export function personalSettingsRules() {
  const scope = cut(
    CHAT_SCOPE,
    'Retrospective analysis and general education only. Do not advise on treatment, direction of setting changes, dosing or future glucose effects. Demo acknowledgement does not change this.',
  );
  return {
    advisory: cut(
      ADVISORY_RULES,
      'Never prescribe, calculate, or suggest an insulin dose, correction dose, basal rate, carb ratio, sensitivity, or numerical therapy-setting change. Never change treatment, Loop, or Nightscout.',
    ),
    scope,
    review: swap(
      cut(
        REVIEW_INSTRUCTIONS,
        ' Never propose changing an insulin setting, even qualitatively, as a hypothetical or in a simulation.',
      ),
      // Left alone, this sends "what first?" to an investigation.
      'When asked what to change, directly recommend which recorded pattern or event to investigate first and why. State what the measurements cannot establish.',
      'When asked what to change and an app-computed settings suggestion is available, name the change to make first with its window and numbers. Without one, recommend which recorded pattern or event to investigate first and why. State in one clause what the measurements cannot establish.',
    ),
    override: PERSONAL_OVERRIDE,
    // The keys below replace read-only text the pipeline still uses as is.
    dialogue: swap(
      DIALOGUE_INSTRUCTIONS,
      'establish a cause or provide a basis for dosing or setting changes.',
      'establish a cause or provide a basis for dosing. Setting values come only from the app-computed suggestion.',
    ),
    tips: swap(
      TIPS_INSTRUCTIONS,
      'Never infer or prescribe a setting.',
      'Never derive a setting value yourself.',
    ),
    planner: scope + '\n' + PLANNER,
    nextStep: (locale: 'en' | 'he') =>
      `If one concrete step would help, you may put it on its own final line starting with "${
        locale === 'he' ? 'צעד הבא:' : 'Next step:'
      }". For a settings answer it is the single change to enter first, copied from the app-computed suggestion. Otherwise it is one check of recorded data or logs. Never use that line for a dose.`,
  };
}

export interface SettingsChange {
  readonly setting: SettingKey;
  readonly block: SuggestedBlock;
  /** Whole percent, signed. */
  readonly percent: number;
  /** The card flags the evidence behind this setting as weak. */
  readonly thin: boolean;
}

const KEYS: readonly SettingKey[] = ['basal', 'isf', 'carbRatio'];
const THIN: Record<SettingKey, readonly SettingsSuggestionLimit[]> = {
  // Many unlogged rises mean some suggested basal may be covering meals.
  basal: ['unannounced'],
  isf: ['fewCorrections'],
  carbRatio: ['noCarbs', 'fewMeals'],
};

/**
 * Every changed window, the one to make first on top: settings with solid
 * evidence before flagged ones, then the larger percent change, then basal
 * before sensitivity before carb ratio.
 */
export function settingsChanges(
  suggestion: SettingsSuggestion,
): readonly SettingsChange[] {
  return KEYS.flatMap(setting => {
    const thin = THIN[setting].some(limit => suggestion.limits.includes(limit));
    return suggestion[setting]
      .filter(block => block.current !== block.suggested)
      .map(block => ({setting, block, percent: changePercent(block), thin}));
  }).sort(
    (a, b) =>
      Number(a.thin) - Number(b.thin) ||
      Math.abs(b.percent) - Math.abs(a.percent) ||
      KEYS.indexOf(a.setting) - KEYS.indexOf(b.setting) ||
      a.block.from.localeCompare(b.block.from),
  );
}

const LIMIT_MEANING: Record<SettingsSuggestionLimit, string> = {
  fewDays: 'Fewer than 7 usable days, so the whole estimate is less stable.',
  noCarbs:
    'No carbs were logged. Carb ratio was not computed, and meal rises may look like a need for basal.',
  fewMeals: 'Fewer than 5 logged meals could be used for the carb ratio.',
  fewCorrections:
    'Few clean falls after a correction, so sensitivity is less certain.',
  capped:
    'Some values stopped at the largest change the calculation allows. The real need may be larger.',
  unannounced:
    'Many rises without logged carbs. Some suggested basal may be covering unlogged meals.',
};
const UNIT = {basal: 'U/h', carbRatio: 'g/U'} as const;
const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(
    minute % 60,
  ).padStart(2, '0')}`;

/**
 * The card as compact facts for the writer. The transcript text carries only
 * the top windows and none of the limits, so a follow-up about them has
 * nothing to stand on without this.
 */
export function settingsContext(
  suggestion: SettingsSuggestion,
  simulation?: SettingsSimulation,
) {
  const changes = settingsChanges(suggestion).map(
    ({setting, block, percent, thin}) => ({
      setting,
      window: `${block.from}–${block.until}`,
      current: block.current,
      suggested: block.suggested,
      unit: setting === 'isf' ? suggestion.isfUnit : UNIT[setting],
      percent,
      ...(thin && {evidence: 'thin' as const}),
    }),
  );
  return {
    source:
      'Computed by the app from Nightscout history. Copy numbers as they are.',
    period: {
      startDate: suggestion.startDate,
      endDate: suggestion.endDate,
      daysUsed: suggestion.daysUsed,
      daysRequested: suggestion.daysRequested,
    },
    first: changes[0] ?? null,
    changes: changes.slice(0, 24),
    dailyBasalUnits: suggestion.dailyBasal,
    evidence: {
      loggedMeals: suggestion.meals,
      correctionSamples: suggestion.isfSamples,
    },
    limits: suggestion.limits.map(limit => LIMIT_MEANING[limit]),
    ...(simulation && {
      simulation: {
        note: 'Median day modelled under the suggested settings. Not a forecast.',
        days: simulation.days,
        percentInRange: {
          now: simulation.summary.inRangeNow,
          simulated: simulation.summary.inRangeSimulated,
        },
        percentBelow70: {
          now: simulation.summary.below70Now,
          simulated: simulation.summary.below70Simulated,
        },
        markers: simulation.markers.slice(0, 12).map(marker => ({
          time: clock(marker.minute),
          kind: marker.kind,
          ...(marker.value !== undefined && {value: marker.value}),
        })),
      },
    }),
  };
}

export type SettingsChipId =
  | 'largestChange'
  | 'simulation'
  | 'firstChange'
  | 'limits'
  | 'evidence';

/** Same shape as `ChatSuggestion`, with its own ids. */
export interface SettingsChip {
  readonly id: SettingsChipId;
  /** Short chip text. */
  readonly label: string;
  /** The full question, readable in the thread and carrying its own numbers. */
  readonly question: string;
}

const COPY = {
  he: {
    name: {basal: 'בזאל', isf: 'רגישות', carbRatio: 'יחס פחמימות'},
    named: {basal: 'הבזאל', isf: 'הרגישות (ISF)', carbRatio: 'יחס הפחמימות'},
    unit: {basal: 'יח׳/שעה', carbRatio: 'גרם/יח׳'},
    limit: {
      fewDays: 'מעט ימים שמישים',
      noCarbs: 'אין פחמימות רשומות',
      fewMeals: 'מעט ארוחות רשומות',
      fewCorrections: 'מעט ירידות נקיות אחרי תיקון',
      capped: 'ערכים שנעצרו בתקרת השינוי',
      unannounced: 'הרבה עליות בלי פחמימות רשומות',
    } satisfies Record<SettingsSuggestionLimit, string>,
  },
  en: {
    name: {basal: 'basal', isf: 'sensitivity', carbRatio: 'carb ratio'},
    named: {
      basal: 'basal',
      isf: 'sensitivity (ISF)',
      carbRatio: 'the carb ratio',
    },
    unit: {basal: 'U/h', carbRatio: 'g/U'},
    limit: {
      fewDays: 'few usable days',
      noCarbs: 'no logged carbs',
      fewMeals: 'few logged meals',
      fewCorrections: 'few clean falls after a correction',
      capped: 'values stopped at the change limit',
      unannounced: 'many rises without logged carbs',
    } satisfies Record<SettingsSuggestionLimit, string>,
  },
} as const;

/** Keeps a signed percent readable inside right-to-left text. */
const ltr = (text: string) => '\u200e' + text + '\u200e';

/**
 * Up to three follow-up questions for a message that carries a settings card.
 * Built only from the card, so every number in them was computed by the app.
 * Each one is worded so that `asksSettingsChange` sends it to the writer
 * rather than computing the same card again.
 */
export function settingsChips(
  suggestion: SettingsSuggestion | undefined,
  locale: 'en' | 'he',
  simulation?: SettingsSimulation,
): readonly SettingsChip[] {
  if (!suggestion) {
    return [];
  }
  const he = locale === 'he';
  const copy = COPY[locale];
  const changes = settingsChanges(suggestion);
  const chips: SettingsChip[] = [];
  const largest = [...changes].sort(
    (a, b) => Math.abs(b.percent) - Math.abs(a.percent),
  )[0];
  if (largest) {
    const {setting, block, percent} = largest;
    const unit = setting === 'isf' ? suggestion.isfUnit : copy.unit[setting];
    chips.push({
      id: 'largestChange',
      label: he
        ? `למה ${copy.name[setting]} ${block.from}–${block.until} ${ltr(
            signed(percent),
          )}?`
        : `Why ${copy.name[setting]} ${block.from}–${block.until} ${signed(
            percent,
          )}?`,
      question: he
        ? `למה לשנות את ${copy.named[setting]} בין ${block.from} ל־${block.until} מ־${block.current} ל־${block.suggested} ${unit}?`
        : `Why move ${copy.named[setting]} between ${block.from} and ${block.until} from ${block.current} to ${block.suggested} ${unit}?`,
    });
  }
  if (simulation && largest) {
    const {inRangeNow, inRangeSimulated, below70Now, below70Simulated} =
      simulation.summary;
    chips.push({
      id: 'simulation',
      label: he ? 'מה הסימולציה מראה?' : 'What does the simulation show?',
      question: he
        ? `לפי הסימולציה הזמן בטווח עובר מ־${inRangeNow}% ל־${inRangeSimulated}%, והזמן מתחת ל־70 מ־${below70Now}% ל־${below70Simulated}%. באילו שעות ההבדל הכי גדול, ומה גורם לו?`
        : `The simulation takes time in range from ${inRangeNow}% to ${inRangeSimulated}% and time below 70 from ${below70Now}% to ${below70Simulated}%. Which hours differ most, and what drives it?`,
    });
  } else if (changes.length > 1) {
    chips.push({
      id: 'firstChange',
      label: he ? 'מה לשנות קודם?' : 'What to change first?',
      question: he
        ? 'מה לשנות קודם מתוך מה שחושב כאן, ומה יכול לחכות?'
        : 'Which of these changes comes first, and which can wait?',
    });
  }
  if (suggestion.limits.length) {
    const flagged = suggestion.limits
      .slice(0, 3)
      .map(limit => copy.limit[limit])
      .join(', ');
    chips.push({
      id: 'limits',
      label: he ? 'מה מגביל את החישוב?' : 'What limits this?',
      question: he
        ? `הכרטיס מסמן: ${flagged}. איך זה משפיע על המספרים, ועל מה אפשר לסמוך בכל זאת?`
        : `The card flags: ${flagged}. How does that affect the numbers, and what can I still rely on?`,
    });
  } else {
    chips.push({
      id: 'evidence',
      label: he ? 'על מה זה מבוסס?' : 'How solid is this?',
      question: he
        ? `החישוב נשען על ${suggestion.daysUsed} ימים, ${suggestion.meals} ארוחות רשומות ו־${suggestion.isfSamples} מדידות אחרי תיקון. עד כמה אפשר לסמוך עליו?`
        : `This rests on ${suggestion.daysUsed} days, ${suggestion.meals} logged meals and ${suggestion.isfSamples} readings after corrections. How far can I rely on it?`,
    });
  }
  return chips;
}

const SETTING_UNIT =
  /(\d+(?:[.,]\d+)?)\s*(?:U\/h(?:r|our)?|units? (?:per|an) hour|יח(?:׳|\'|ידות)?\s*(?:\/|ל)\s*שעה|g\/U|גרם\s*(?:\/|ל)\s*יח(?:׳|\'|ידה)?|mg\/dL\/U|mmol\/L\/U)/gi;

/**
 * Setting values in a model answer that the app did not compute. The prompt
 * tells the writer to copy numbers from the card; this is the check that it
 * did. With no card in the conversation every setting value is ungrounded.
 */
export function ungroundedSettingValues(
  answer: string,
  suggestion: SettingsSuggestion | undefined,
): string[] {
  const known = new Set<number>();
  if (suggestion) {
    for (const block of [
      ...suggestion.basal,
      ...suggestion.isf,
      ...suggestion.carbRatio,
    ]) {
      known.add(block.current);
      known.add(block.suggested);
    }
  }
  const found: string[] = [];
  for (const match of answer.replace(/[*_`\u200e\u200f]/g, '').matchAll(SETTING_UNIT)) {
    const value = Number(match[1]!.replace(',', '.'));
    if (![...known].some(item => Math.abs(item - value) < 1e-6)) {
      found.push(match[0]);
    }
  }
  return found;
}

export const SETTINGS_UNGROUNDED = {
  he: 'התשובה שנוסחה כללה ערך הגדרה שהאפליקציה לא חישבה, ולכן לא הוצגה. המספרים המחושבים נמצאים בכרטיס ההמלצה, ואפשר לשאול שוב או לבקש חישוב חדש.',
  en: 'The drafted answer contained a setting value the app did not compute, so it was not shown. The computed numbers are in the suggestion card. You can ask again or request a new calculation.',
} as const;
