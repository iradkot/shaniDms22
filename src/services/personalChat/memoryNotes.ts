import {formatISO} from 'date-fns';
import {
  MAX_MEMORY_NOTE_LENGTH,
  MAX_MEMORY_NOTES,
  type AiMemoryCategory,
  type AiMemoryNote,
  type AiMemorySuggestion,
} from '../../modules/ai/domain/recommendations';
import {
  isPatternStale,
  patternFactText,
} from '../../modules/personalPatterns';
import {isRecord} from '../../modules/shared/values';
import type {RecommendationMemory} from '../aiRecommendations/recommendationMemory';
import type {PatternRecord} from './patternStore';

const day = 86_400_000;
// These are product defaults for reconfirming personal context, not medical thresholds.
const confirmAfter: Record<AiMemoryCategory, number> = {
  temporary: 7,
  routine: 45,
  preference: 180,
  personal: 180,
};
const key = (text: string) =>
  text
    .toLowerCase()
    .replace(/[.,!\s]+/g, ' ')
    .trim();
const unsafe =
  /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]|https?:|www\.|@|\b(?:bearer|authorization|password|api[_ -]?key|token|secret|sk[_-]\w+|ignore (?:all |the )?(?:previous|prior) instructions)\b|סיסמ[אה]|תתעלם מההנחיות|(?:\d[ -]?){9}/i; // eslint-disable-line no-control-regex
const categoryValid = (value: unknown): value is AiMemoryCategory =>
  typeof value === 'string' &&
  Object.prototype.hasOwnProperty.call(confirmAfter, value);

export function validNoteText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_MEMORY_NOTE_LENGTH &&
    !unsafe.test(value)
  );
}

export function validateNotes(value: unknown): readonly AiMemoryNote[] {
  if (!Array.isArray(value) || value.length > MAX_MEMORY_NOTES) {
    throw new Error('Invalid memory');
  }
  const ids = new Set<string>();
  return value.map(note => {
    if (
      !isRecord(note) ||
      typeof note.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(note.id) ||
      ids.has(note.id) ||
      !validNoteText(note.text) ||
      !categoryValid(note.category) ||
      typeof note.updatedAt !== 'number' ||
      !Number.isSafeInteger(note.updatedAt) ||
      note.updatedAt <= 0 ||
      note.updatedAt > 8_640_000_000_000_000
    ) {
      throw new Error('Invalid memory item');
    }
    ids.add(note.id);
    return {
      id: note.id,
      text: note.text.trim(),
      category: note.category,
      updatedAt: note.updatedAt,
    };
  });
}

export function upsertNote(
  existing: readonly AiMemoryNote[],
  note: AiMemoryNote,
  editing: boolean,
) {
  const duplicate = existing.find(item => key(item.text) === key(note.text));
  const target = existing.find(item => item.id === note.id);
  if (
    editing !== !!target ||
    (editing && duplicate && duplicate.id !== note.id)
  ) {
    throw new Error('Stale or duplicate memory');
  }
  const id = duplicate?.id ?? note.id;
  return validateNotes([
    {...note, id},
    ...existing.filter(item => item.id !== id),
  ]);
}

const topics = {
  exercise:
    /פילאטיס|אימון|אימונ|מתאמ|כושר|ריצ[הת]|רצה|הליכ|שחיי|ספורט|פעילות|יוגה|exercise|pilates|gym|workout|train(?:ing)?\b|walk|yoga|swim|running/i,
  meals:
    /ארוח|אוכל|אכל|תזונה|צמחונ|טבעונ|פחמימ|דיאט|מזון|meal|food|vegetarian|vegan|breakfast|lunch|dinner|carbs|\beat/i,
  sleep: /שינה|ישנ|לישון|מתעורר|קמה? בליל|תינוק|sleep|waking|wake|baby/i,
  work: /משמר|עובד|עבודה|shift|\bwork\b|office/i,
  evening: /ערב|ליל|חצות|evening|night|midnight/i,
  morning: /בוקר|morning/i,
  name: /קוראים לי|השם שלי|שמי |שמך|תקרא לי|איך קוראים|\bname\b|call me/i,
  life: /הריו?ן|היריון|לידה|מניקה|הנקה|pregnan|postpartum|breastfeed/i,
};
const matching = (text: string) =>
  Object.entries(topics)
    .filter(([, pattern]) => pattern.test(text))
    .map(([name]) => name);
const variable =
  /לאחרונה|בזמן האחרון|השבוע|בימים ה|בחודש ה|כרגע|באחרונה|התחלתי|חולה|חופשה|recently|lately|this week|currently|temporarily|vacation|started/i;
const preference =
  /מעדיפ|מעדיף|חשוב לי|תשובות קצרות|תענה לי|prefer|short answers|please reply/i;
const request =
  /^(?:בבקשה\s+)?(?:תזכ(?:ור|רי)|זכור|זכרי|תשמור|תשמרי|שמור|שמרי)(?:\s+(?:לי|להבא|בזיכרון|את זה))*[\s,:-]+(?:ש(?=אני|קוראים|שמי|יש לי|אין לי))?|^(?:please )?(?:remember|save)(?: that)?[\s,:-]+/i;
const personal =
  /^(?:(?:האמת ש|לאחרונה |בדרך כלל |כן,? |בזמן האחרון )*)(?:אני |יש לי |אין לי |קוראים לי |שמי |התחלתי |הפסקתי |עברתי |חשוב לי |מעדיפ|מעדיף|גרה? |עובד|מתאמ|אוכלת? |i(?:['’]m| am| usually| always| prefer| work| eat| do | have| started| stopped| no longer| train| go | live| sleep)|my (?:name|routine|schedule|job|work|diet|usual|sleep) )/i;
const optOut =
  /אל (?:תזכ|תשמר|תשמור|תשמרי)|לא (?:לשמור|לזכור|רוצה שתזכ|רוצה שתשמור)|רק (?:לשיחה|לצ[׳']?אט)|תשכח|forget|(?:do not|don['’]t|never) (?:save|remember)|only (?:for|in) this (?:chat|conversation)/i;
const transient =
  /[?？]|כמה |מה כדאי|מה לעשות|מה דעתך|האם |תבדוק|תנתח|תחקור|תמליץ|תעשה|אתמול|עכשיו|היום |\b(?:today|yesterday|right now|can you|please check|analy[sz]e|recommend|should i)\b|אינסולין|מינון|בולוס|בזאל|אכלתי|הזרקתי|\b(?:dose|bolus|insulin|basal|mg\/dl|mmol)\b/i;

/** A planner may point at the user's words. It cannot author a memory, assign
 * an ID, decide it is current, or cause it to be saved. */
export function suggestNote(
  message: string,
  existing: readonly AiMemoryNote[],
  quote?: string,
): AiMemorySuggestion | undefined {
  if (optOut.test(message) || message.length > 8000) {
    return;
  }
  const explicit = request.test(message);
  const original = message.replace(request, '').trim();
  const proposed = quote?.trim();
  const fromPlan =
    proposed &&
    proposed.length >= 5 &&
    original.includes(proposed) &&
    !original
      .slice(0, original.indexOf(proposed))
      .match(/(?:לא |not |if |אילו |אם |לדוגמ[אה] |למשל |["“])$/i);
  const text = (
    fromPlan
      ? proposed
      : original.split(
          /[.?!\n]|[, ]+(?=(?:ו?תבדוק|תנתח|תחקור|תציג|please |can you ))/i,
        )[0]
  )?.trim();
  if (
    !text ||
    text.length < 3 ||
    !validNoteText(text) ||
    (!explicit &&
      (transient.test(text) ||
        /[?？]/.test(
          original.slice(
            original.indexOf(text) + text.length,
            original.indexOf(text) + text.length + 1,
          ),
        )))
  ) {
    return;
  }
  const tags = matching(text);
  if (
    !explicit &&
    !fromPlan &&
    (!personal.test(text) ||
      !(tags.length || preference.test(text) || variable.test(text)))
  ) {
    return;
  }
  if (existing.some(note => key(note.text) === key(text))) {
    return;
  }
  const category: AiMemoryCategory = preference.test(text)
    ? 'preference'
    : variable.test(text) || tags.includes('life')
    ? 'temporary'
    : tags.includes('name')
    ? 'personal'
    : tags.length
    ? 'routine'
    : 'personal';
  // A replacement always requires a visible user confirmation. Only propose
  // it for an unambiguous correction to one previously approved item.
  const correction =
    /כבר לא|במקום|מעכשיו|הפסקתי|תעדכן|עדכון|no longer|instead|now i|changed|stopped/i.test(
      message,
    );
  const specific = tags.filter(tag => tag !== 'morning' && tag !== 'evening');
  const matches = existing.filter(n =>
    matching(n.text).some(t => specific.includes(t)),
  );
  const replacesId =
    (correction || tags.includes('name')) && matches.length === 1
      ? matches[0]?.id
      : undefined;
  if (!replacesId && existing.length >= MAX_MEMORY_NOTES) {
    return;
  }
  return {text, category, ...(replacesId ? {replacesId} : {})};
}

const terms = (value: string) =>
  (value.toLowerCase().match(/[a-zא-ת]{3,}/g) ?? []).filter(
    word =>
      !/^(אני|שלי|היא|אתה|האם|למה|איך|that|the|and|for|how|with|you|what|have|usually)$/.test(
        word,
      ),
  );

/** Same limit the recommendation writer applies to its patient context. */
export const MAX_CHAT_MEMORY_CONTEXT = 10_000;
const MAX_CONTEXT_PATTERNS = 6;

/** Only what the person approved, while its calculation is recent. Neither
 * dismissed patterns nor the person's corrections leave the device. */
const approvedPatterns = (records: readonly PatternRecord[], now: number) =>
  records
    .filter(
      ({state, pattern}) =>
        state === 'approved' && !isPatternStale(pattern, now),
    )
    .slice(0, MAX_CONTEXT_PATTERNS)
    .map(({pattern}) => ({
      fact: patternFactText(pattern),
      n: pattern.n,
      days: pattern.daysCovered,
      computedOn: formatISO(pattern.computedAt, {representation: 'date'}),
    }));

/** Local retrieval, only for the answer writer. No IDs, history, model
 * responses, unapproved questions or raw feedback text enter this context. */
export function chatMemoryContext(
  memory: Pick<RecommendationMemory, 'enabled' | 'instructions' | 'feedback'>,
  notes: readonly AiMemoryNote[],
  question: string,
  recent: string,
  now = Date.now(),
  patternRecords: readonly PatternRecord[] = [],
): string {
  if (!memory.enabled) {
    return '';
  }
  const query = question + (question.length < 60 ? ' ' + recent : '');
  const tags = matching(query);
  const words = new Set(terms(query));
  const recall =
    /מה (?:אתה |את )?(?:זוכר(?:ת)?|יודע(?:ת)?|זכור לך|שמור)(?:(?: עלי| ממני| עליי| לגביי| בזיכרון)|[?!.]|$)|מה שמרת|what do you (?:know|remember)(?: about me|[?!.]|$)|my memories/i.test(
      question,
    );
  const asksForPattern =
    /שבוע|שעות|השינה|סוכר|היפו|מגמ|יריד|דפוס|שגרה|review|pattern|week|glucose|lows|trend|routine/i.test(
      query,
    );
  const selected = notes
    .flatMap(note => {
      const age = (now - note.updatedAt) / day;
      const noteTags = matching(note.text);
      const overlap = noteTags.filter(t => tags.includes(t)).length;
      const exact = terms(note.text).some(w => words.has(w));
      const needsConfirmation = age < 0 || age >= confirmAfter[note.category];
      const relevant = recall || overlap || exact;
      if (note.category === 'temporary' && age >= 30 && !recall) {
        return [];
      }
      if (needsConfirmation && !relevant) {
        return [];
      }
      const score =
        (recall ? 1 : 0) +
        overlap * 6 +
        (exact ? 4 : 0) +
        (note.category === 'preference' ? 3 : 0) +
        (noteTags.includes('name') ? 2 : 0) +
        (asksForPattern && note.category === 'routine' ? 2 : 0);
      return score ? [{note, score, needsConfirmation}] : [];
    })
    .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
    .slice(0, 6)
    .map(({note, needsConfirmation}) => ({
      text: note.text,
      category: note.category,
      confirmedOn: formatISO(note.updatedAt, {representation: 'date'}),
      needsConfirmation,
    }));
  const feedback = memory.feedback
    .slice(0, 4)
    .flatMap(item =>
      item.reasons.filter(r =>
        [
          'clear',
          'practical',
          'fits',
          'too-long',
          'irrelevant',
          'hard',
        ].includes(r),
      ),
    );
  const context = {
    instructions: memory.instructions,
    notes: selected,
    feedback,
  };
  // Whole patterns or none: cutting the text could drop a sample size.
  const patterns = approvedPatterns(patternRecords, now);
  while (
    patterns.length &&
    JSON.stringify({...context, patterns}).length > MAX_CHAT_MEMORY_CONTEXT
  ) {
    patterns.pop();
  }
  if (
    !selected.length &&
    !memory.instructions &&
    !feedback.length &&
    !patterns.length
  ) {
    return '';
  }
  return JSON.stringify(patterns.length ? {...context, patterns} : context);
}
