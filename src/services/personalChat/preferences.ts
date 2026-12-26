import type {RecommendationQuestion} from '../aiRecommendations/recommendationMemory';

// Keep patient-authored text verbatim. Never promote a model inference to a
// medical fact or a durable instruction. A quoted directive stays untrusted.
const preference =
  /^(?:(?:please )?remember (?:that )?|i (?:prefer|usually|always) |(?:בבקשה )?(?:תזכ[רו]י?|תזכור|זכור|זכרי|חשוב לי|אני (?:מעדיפ[ה]?|מעדיף|בדרך כלל|תמיד))\s)/i;
const words = (input: string) =>
  new Set(input.toLowerCase().match(/[a-zא-ת]{3,}/g) ?? []);

/** Keep recent corrections and retrieve relevant older user statements. */
export function selectQuestions(
  questions: readonly RecommendationQuestion[],
  question: string,
) {
  const terms = words(question);
  const ranked = questions.map((entry, index) => {
    const matches = [...words(entry.text)].filter(term =>
      terms.has(term),
    ).length;
    const score =
      (index < 3 ? 20 : 0) +
      (preference.test(entry.text) ? 10 : 0) +
      Math.min(8, matches * 2);
    return {entry, score, index};
  });
  return ranked
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 10)
    .sort((a, b) => a.index - b.index)
    .map(item => item.entry);
}
