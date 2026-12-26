import type {AiConversationSummary, AiLocale} from '../../modules/ai';
import {
  followUpPrompts,
  sanitizeFollowUp,
} from '../../services/personalChat/followUp';
import {sanitizeComparison} from '../../services/personalChat/comparison';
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

// Work only with the app's public check lines. Preserve original values and
// units, including unavailable/partial markers and the prior period boundary.
const separate = /^(?:מול |vs |\d{4}-\d\d-\d\d)/;
export function chatCheckRows(checks: unknown) {
  return sanitizeChatChecks(checks).map(line => {
    const fields = line.split(' · ');
    const source = /^(?:בדיקת המשך|Follow-up)$/.test(fields[0]!) ? 1 : 0;
    const end = source + 3;
    if (
      fields[source] !== 'Nightscout' ||
      fields.length <= end ||
      (fields.length === end + 1 &&
        !/^(?:פרופיל מתאריך |Profile effective )/.test(fields[end]!))
    ) {
      return {heading: line, details: []};
    }
    const heading = fields.slice(0, end).join(' · ');
    const details: string[] = [];
    const facts = fields.slice(end);
    for (let i = 0; i < facts.length; i++) {
      const fact = facts[i]!;
      const next = facts[i + 1];
      if (
        next &&
        !separate.test(fact) &&
        !separate.test(next) &&
        fact.length + next.length <= 48
      ) {
        details.push(fact + ' · ' + next);
        i++;
      } else {
        details.push(fact);
      }
    }
    return {
      heading,
      title: fields[source + 1],
      subtitle: [...fields.slice(0, source + 1), fields[source + 2]].join(
        ' · ',
      ),
      details,
    };
  });
}

// The chart's time band is distinct from the whole-period percentages
// already present in the source lines. Copy it only from verified metadata.
function chartWindow(value: unknown, locale: AiLocale) {
  const comparison = sanitizeComparison(value);
  if (!comparison?.window) {
    return;
  }
  const {window, current, previous} = comparison;
  const [from, to] = window.hours.split('–');
  const he = locale === 'he';
  const range = ({startDate, endDate}: typeof current, percent: number) =>
    he
      ? `  מ־${startDate} עד ${endDate} · ${percent}%`
      : `  ${startDate} – ${endDate} · ${percent}%`;
  return [
    he
      ? `• זמן מתחת ל־70 מ״ג/ד״ל בין ${from} ל־${to}`
      : `• Time below 70 mg/dL from ${from} to ${to}`,
    range(current, window.current),
    range(previous, window.previous),
  ].join('\n');
}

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

      const followUp = sanitizeFollowUp(message.followUp);
      if (followUp) {
        parts.push(
          [
            locale === 'he' ? 'שאלות המשך' : 'Follow-up questions',
            ...followUpPrompts(followUp, locale).map(p => '• ' + p.question),
          ].join('\n'),
        );
      }
      const checks = chatCheckRows(message.checks).map(({heading, details}) =>
        ['• ' + heading, ...details.map(text => '  ' + text)].join('\n'),
      );
      const band = chartWindow(message.comparison, locale);
      if (band) {
        checks.push(band);
      }
      parts.push(
        checks.length ? [copy.checks, ...checks].join('\n') : copy.missing,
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
