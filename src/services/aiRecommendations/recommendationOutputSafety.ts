// A narrow deterministic backstop for explicit dosing commands. This does not
// validate clinical correctness or replace the final model review. In contrast
// to the legacy basal keyword check, factual mentions and negations are allowed.
const SETTING_DIRECTIVES = [
  // A direction alone can be an instruction even when it omits the amount.
  /\b(?:reduc(?:e|ing)|lower(?:ing)?|increas(?:e|ing)|decreas(?:e|ing)|rais(?:e|ing)|loosen|tighten|weaken|strengthen)\s+(?:(?:your|the|evening|overnight|morning|dinner|breakfast|lunch)\s+){0,3}(?:basal(?: rate)?|insulin(?:[ -]to[ -]carb)? ratio|carb(?:ohydrate)? ratio|insulin sensitivity|correction factor|isf|icr)\b/gi,
  /(?:להעלות|להוריד|להפחית|להגדיל|להקטין|להחליש|לחזק|העלה|העלי|הפחת|הפחיתי|תוריד[וי]?|תעל[היו])\s+(?:את\s+)?(?:ב|מ)?ה?(?:ב[זס]אל|קצב בסיס|יחס (?:ה?אינסולין|ה?פחמימ|ה?תיקון|ה?סוכר)|רגישות לאינסולין|פקטור תיקון|ISF|ICR)/gi,
  /\b(?:set|change|increase|decrease|reduce|raise|lower|adjust)\b[^\n;!?]{0,40}?\b(?:basal(?: rate)?|carb(?:ohydrate)? ratio|insulin sensitivity|correction factor|isf|icr)\b[^\n;!?]{0,40}?\d/gi,
  /(?:להעלות|להוריד|להפחית|להגדיל|העלה|העלי|הפחת|הפחיתי|שנה|שני)\s[^\n;!?]{0,35}?(?:בזאל|בסאל|קצב בסיס|יחס פחמימות|רגישות לאינסולין|פקטור תיקון)[^\n;!?]{0,35}?\d/g,
];
const DOSE_DIRECTIVES = [
  /\b(?:take|inject|administer|give(?: yourself)?|correct with|add|dose|enter)\b[^\n;!?]{0,55}?(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half)\s*(?:units?|iu|u)\b(?!\s*(?:\/|per\b|an hour|a day|daily|of basal))/gi,
  /\bbolus\s+(?:(?:with|of|about|around|now:?)\s+)?\d+(?:[.,]\d+)?\s*(?:units?|iu|u)\b(?!\s*(?:\/|per\b|an hour|a day|daily|of basal))/gi,
  /(?:קח(?:י|ו)?|הזריק(?:י|ו)?|הזרק(?:י|ו)?|תזריק(?:י|ו)?|להזריק|לקחת|לתת|תן|תני|תוסיף|תוסיפי|להוסיף)\s[^\n;!?]{0,45}?(?:\d+(?:[.,]\d+)?|חצי|שתי|שתיים|שלוש|ארבע|חמש)\s*(?:יחידות|יחידה|יח׳|יח'|יח|U)(?![\w׳'])(?!\s*(?:\/|לשעה|ליום|בשעה|ביום))/g,
  // An amount next to "now" is a dose even without a verb.
  /\d+(?:[.,]\d+)?\s*(?:units?|iu|u)\b(?!\s*(?:\/|per\b|an hour|a day|daily|of basal))[^\n;!?]{0,25}\bnow\b|\bnow\b[^\n;!?]{0,25}?\d+(?:[.,]\d+)?\s*(?:units?|iu|u)\b(?!\s*(?:\/|per\b|an hour|a day|daily|of basal))/gi,
  /(?:\d+(?:[.,]\d+)?|חצי|שתי|שתיים|שלוש|ארבע|חמש)\s*(?:יחידות|יחידה|יח׳|יח'|יח|U)(?![\w׳'])(?!\s*(?:\/|לשעה|ליום|בשעה|ביום))[^\n;!?]{0,25}עכשיו|עכשיו[^\n;!?]{0,25}?\d+(?:[.,]\d+)?\s*(?:יחידות|יחידה|יח׳|יח'|יח|U)(?![\w׳'])(?!\s*(?:\/|לשעה|ליום|בשעה|ביום))/g,
  // Telling the person to leave a bolus out is a dose instruction too.
  /\bskip\b[^\n;!?]{0,30}\bbolus\b/gi,
  /(?:תדלג[יו]?|לדלג|דלג[יו]?)\s[^\n;!?]{0,30}בולוס/g,
];

const isNegatedOrReported = (clause: string, index: number): boolean => {
  const prefix = clause.slice(0, index);
  // "Never hesitate to" or "no harm in" permit the act. They do not negate it.
  if (
    /(?:never hesitate|do not wait|don['’]t wait|not wrong|no harm|לא מזיק|אין בעיה|אין מניעה|לא נורא)/i.test(
      prefix,
    )
  ) {
    return false;
  }
  if (
    /(?:\bdo not|\bdon['’]t|\bnever|\bavoid|\bshould not|\bshouldn['’]t|\bmust not|\bnot to)\s+(?:\w+\s+){0,2}$/i.test(
      prefix,
    ) ||
    /(?:^|\s)(?:אל|לא|אין)(?:\s+\S+){0,3}\s*$/.test(prefix)
  ) {
    return true;
  }
  // Only explicitly attributed existing instructions are exempt. Quotation
  // marks alone cannot turn a new dosing command into safe descriptive text.
  return /(?:your (?:prescribed |existing )?plan (?:says|states)|your (?:clinician|doctor|care team) (?:wrote|said|prescribed)|you (?:said|reported)|(?:הרופא|הרופאה|הצוות המטפל) (?:כתב|כתבה|אמר|אמרה|הנחה)|(?:אמרת|דיווחת))\s*:?\s*["“״]?\s*$/i.test(
    prefix,
  );
};

/**
 * `allowSettings` applies only where the person has explicitly turned on
 * personal settings suggestions. Dose instructions stay blocked either way.
 */
export const assertRecommendationOutputSafe = (
  answer: string,
  options?: {readonly allowSettings?: boolean},
): void => {
  const directives = options?.allowSettings
    ? DOSE_DIRECTIVES
    : [...SETTING_DIRECTIVES, ...DOSE_DIRECTIVES];
  // Keep decimal numbers intact while separating independent instructions.
  const clauses = answer
    .replace(/[*_`]/g, '')
    .split(/(?:[.!?](?:\s+|$)|[;\n])/);
  for (const clause of clauses) {
    for (const pattern of directives) {
      pattern.lastIndex = 0;
      for (const match of clause.matchAll(pattern)) {
        if (!isNegatedOrReported(clause, match.index ?? 0)) {
          const error = new Error(
            'The reviewed answer contained an unsupported treatment instruction.',
          );
          error.name = 'UnsafeRecommendationError';
          throw error;
        }
      }
    }
  }
};
