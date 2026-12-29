import type {AiConversationMessage, AiLocale} from '../../modules/ai';
import {sanitizeComparison} from './comparison';

export type ChatSuggestionId = 'worstDay' | 'window' | 'loopChanges';

export interface ChatSuggestion {
  readonly id: ChatSuggestionId;
  /** Short chip text. */
  readonly label: string;
  /** The full question, readable in the thread and exact about its dates. */
  readonly question: string;
}

/** Follow-up questions about a chart the app has verified. The model never
 * supplies them, and each one only asks to look at recorded data. */
export function chatSuggestions(
  message: AiConversationMessage | undefined,
  locale: AiLocale,
): readonly ChatSuggestion[] {
  const comparison =
    message?.role === 'assistant'
      ? sanitizeComparison(message.comparison)
      : undefined;
  if (!comparison) {
    return [];
  }
  const {current, previous, window} = comparison;
  const he = locale === 'he';
  const span = he
    ? `בין ${current.startDate} ל־${current.endDate}`
    : `from ${current.startDate} to ${current.endDate}`;
  const suggestions: ChatSuggestion[] = [];
  // Without any time below 70 there is no such day to look for.
  if (current.below70 > 0) {
    suggestions.push({
      id: 'worstDay',
      label: he ? 'באיזה יום היו הכי הרבה נמוכים?' : 'Which day had most lows?',
      question: he
        ? `באיזה יום ${span} היה הכי הרבה זמן מתחת ל־70, ומה נרשם באותו יום?`
        : `Which day ${span} had the most time below 70, and what was recorded that day?`,
    });
  }
  if (window) {
    const [from, until] = window.hours.split('–');
    suggestions.push({
      id: 'window',
      label: he ? `מה קורה ב־${window.hours}?` : `A look at ${window.hours}`,
      question: he
        ? `מה נרשם סביב השעות ${from} עד ${until} ${span}, בימים עם זמן מתחת ל־70?`
        : `What was recorded around ${from} to ${until} on days with time below 70, ${span}?`,
    });
  }
  suggestions.push({
    id: 'loopChanges',
    label: he ? 'היו שינויים ב־Loop?' : 'Any Loop changes?',
    question: he
      ? `אילו שינויים בהגדרות Loop נרשמו בין ${previous.startDate} ל־${current.endDate}?`
      : `Which Loop settings changes were recorded from ${previous.startDate} to ${current.endDate}?`,
  });
  return suggestions;
}
