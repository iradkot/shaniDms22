import type {AiConversationSummary, AiLocale} from '../../modules/ai';
import {sanitizeChatChecks} from '../../services/personalChat/checks';
import {isPublicCitationUrl} from '../../services/personalChat/search';
import {formatDateTime} from '../time/formatEventTime';

export type ChatTranscript = Pick<
  AiConversationSummary,
  'messages' | 'truncated'
>;

const labels = {
  he: {
    title: 'ShaniDMS · שיחה עם הצ׳אט',
    question: 'שאלה',
    answer: 'תשובה',
    checks: 'מה נבדק',
    missing: 'פירוט הבדיקות לא נשמר לתשובה הזו.',
    sources: 'מקורות',
    partial: 'תחילת השיחה אינה זמינה בהיסטוריה השמורה.',
  },
  en: {
    title: 'ShaniDMS · Chat transcript',
    question: 'Question',
    answer: 'Answer',
    checks: 'What was checked',
    missing: 'Check details were not saved for this answer.',
    sources: 'Sources',
    partial:
      'The beginning of this conversation is no longer available in history.',
  },
};

// A public host can still issue a signed URL. Do not include access links.
const privateParameter =
  /[?&#](?:access[_-]?token|token|api[_-]?key|key|secret|auth(?:orization)?|password|sig(?:nature)?|x-amz-[^=&#]+|x-goog-[^=&#]+)=/i;

function canCopyLink(url: string) {
  try {
    return (
      isPublicCitationUrl(url) &&
      !privateParameter.test(decodeURIComponent(url))
    );
  } catch {
    return false;
  }
}

/** Copy an explicit subset of the visible thread. Never serialize the runtime,
 * visibleContext (it can contain cross-chat memory), tool payloads or drafts. */
export function formatChatTranscript(
  {messages, truncated}: ChatTranscript,
  locale: AiLocale,
) {
  const copy = labels[locale];
  const parts = [copy.title];
  if (truncated) {
    parts.push(copy.partial);
  }
  let turn = 0;
  let lastRole: string | undefined;
  for (const message of messages) {
    if (!message.content.trim()) {
      continue;
    }
    if (message.role === 'user') {
      turn++;
      parts.push(copy.question + ' ' + turn + '\n' + message.content);
    } else if (message.role === 'assistant') {
      if (lastRole !== 'user') {
        turn++;
      }
      const when = message.answeredAt;
      const time =
        when &&
        Number.isSafeInteger(when) &&
        when > 0 &&
        when <= 8_640_000_000_000_000
          ? ' · ' + formatDateTime(when, locale)
          : '';
      parts.push(copy.answer + ' ' + turn + time + '\n' + message.content);

      const checks = sanitizeChatChecks(message.checks);
      parts.push(
        checks.length
          ? [copy.checks, ...checks.map(line => '• ' + line)].join('\n')
          : copy.missing,
      );

      const links = (message.sources ?? []).flatMap(({title, url}, i) => {
        if (!canCopyLink(url)) {
          return [];
        }
        return [
          '[' + (i + 1) + '] ' + title.replace(/\s+/g, ' ').trim() + '\n' + url,
        ];
      });
      if (links.length) {
        parts.push([copy.sources, ...links].join('\n'));
      }
    }
    lastRole = message.role;
  }
  return turn ? parts.join('\n\n') : '';
}
