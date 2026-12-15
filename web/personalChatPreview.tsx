import React from 'react';
import {formatISO, subDays} from 'date-fns';
import {AiAnalystModuleView} from '../src/product/ai';
import type {AiAnalystModuleRuntime} from '../src/product/ai/runtime';
import {useRecommendationRuntime} from '../src/product/ai/useRecommendationRuntime';
import type {AiLocale} from '../src/modules/ai';

const store = new Map<string, string>();
const storage = {
  getItem: async (key: string) => store.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    store.set(key, value);
  },
};

/** Uses the real runtime with synthetic adapters, without credentials or network access. */
export function ChatPreview({
  base,
  locale,
}: {
  base: AiAnalystModuleRuntime;
  locale: AiLocale;
}) {
  const he = locale === 'he';
  const runtime = useRecommendationRuntime(base, {
    scopeId: 'synthetic-chat-preview',
    locale,
    storage,
    loadEvidence: async () => 'Synthetic data',
    chat: async messages => {
      await new Promise<void>(resolve => setTimeout(resolve, 160));
      if (messages[0]?.content.startsWith('Select only reads')) {
        const {question} = JSON.parse(messages[1]!.content);
        if (/פילאטיס|pilates|מה זכור לך|what do you remember/i.test(question)) {
          return JSON.stringify({reads: []});
        }
        const date = formatISO(subDays(new Date(), 1), {
          representation: 'date',
        });
        if (/web|אינטרנט|ברשת/i.test(question)) {
          return JSON.stringify({
            reads: [],
            webQuery: 'glucose monitoring terminology',
          });
        }
        if (question === 'profile') {
          return JSON.stringify({reads: [{kind: 'review', days: 7}]});
        }
        if (question === 'error') {
          throw new Error('synthetic');
        }
        return JSON.stringify({
          reads: [{kind: 'summary', startDate: date, endDate: date}],
        });
      }
      const payload = JSON.parse(messages[1]!.content);
      if (/פילאטיס|pilates/i.test(payload.question)) {
        return he
          ? 'הבנתי, זה עוזר לי להבין איך נראה ערב רגיל אצלך.'
          : 'Thanks, that helps me understand what your evenings are like.';
      }
      if (/מה זכור לך|what do you remember/i.test(payload.question)) {
        const context = JSON.parse(payload.patientContext || '{}');
        return (
          context.notes?.[0]?.text ||
          (he ? 'אין פרטים שמורים.' : 'No saved details.')
        );
      }
      if (payload.question === 'profile') {
        return payload.observations.some(
          (row: {result?: {profileRead?: boolean}}) => row.result?.profileRead,
        )
          ? he
            ? 'קראתי את פרופיל הדוגמה.'
            : 'Read the sample profile.'
          : he
          ? 'המשכנו עם נתוני הסוכר בלבד.'
          : 'Used glucose records only.';
      }
      if (messages[1]?.content.includes('citations')) {
        return he
          ? 'דוגמה לתשובה עם מקור מקושר [1].'
          : 'Example with a linked source [1].';
      }
      if (messages[1]?.content.includes('No search performed')) {
        return he ? 'המשכנו ללא חיפוש ברשת.' : 'Continued without searching.';
      }
      return he
        ? '**אתמול תועדו 32.4 יחידות אינסולין** בסך הכול.\n\n- בזאל 18.2 יחידות\n- בולוס 14.2 יחידות\n\nיש תיעוד בזאל לכל היממה.'
        : '**32.4 units of insulin** were recorded yesterday.\n\n- Basal 18.2 units\n- Recorded bolus: 14.2 units\n\nBasal records cover the full day.';
    },
    chatTools: {
      insights: {
        description: 'profile',
        read: async () => ({profileRead: true}),
      },
      data: async () => ({
        recordedBasalUnits: 18.2,
        bolusUnits: 14.2,
        totalUnits: 32.4,
      }),
      search: async () => ({
        text: 'Synthetic source',
        sources: [{title: 'Example article', url: 'https://example.org'}],
      }),
    },
  });
  return <AiAnalystModuleView locale={locale} runtime={runtime} />;
}
