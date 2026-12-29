import React, {useEffect} from 'react';
import {
  addDays,
  differenceInCalendarDays,
  formatISO,
  startOfDay,
  subDays,
} from 'date-fns';
import {createBrowserChatData} from '../src/platform/web/ai/browserChatData';
import {AiAnalystModuleView} from '../src/product/ai';
import type {AiAnalystModuleRuntime} from '../src/product/ai/runtime';
import {useRecommendationRuntime} from '../src/product/ai/useRecommendationRuntime';
import type {AiLocale} from '../src/modules/ai';
import {
  ThemeSettingsProvider,
  useThemeSettings,
} from '../src/contexts/ThemeSettingsContext';
import {APP_THEME_OPTIONS} from '../src/style/theme';
import {withChatModel} from '../src/services/llm/personalChatModels';

// Optional: ?chat&patterns varies the day and ?chat&theme=darkFocus recolours it.
const params = new URLSearchParams(window.location.search);
const theme = APP_THEME_OPTIONS.find(o => o.id === params.get('theme'))?.id;

/** A synthetic day with a rise after breakfast and different late evenings in
 * each week. Sensor data is thin around noon, and before the last month. */
function patternReading(date: number) {
  const local = new Date(date);
  const day = differenceInCalendarDays(Date.now(), date);
  const hour = local.getHours() + local.getMinutes() / 60;
  if ((hour >= 12 && hour < 16 && day % 3) || (day > 30 && hour > 8)) {
    return;
  }
  const latest = day <= 7;
  const near = (at: number, width: number) =>
    Math.exp(-(((hour - at) / width) ** 2));
  const daily = 14 * Math.sin(day * 2.4);
  const low = day % 2 ? (latest ? 72 : 40) : 12;
  return Math.max(
    48,
    Math.round(
      112 +
        daily +
        near(9.5, 1.6) * (latest ? 62 : 84) +
        near(19.5, 1.2) * 45 -
        near(22.8, 0.8) * low -
        near(3.2, 1) * (latest ? 14 : 48),
    ),
  );
}

const store = new Map<string, string>();
const storage = {
  getItem: async (key: string) => store.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    store.set(key, value);
  },
};

const fresh = <T,>(records: T[]) => ({
  records,
  complete: true,
  freshness: {kind: 'fresh' as const, fetchedAtMs: Date.now()},
});

// Exercise the same calculations as the app. The two longest low evenings
// aren't consecutive, and one is missing basal records.
const data = createBrowserChatData({
  thresholds: {
    veryLowMaxMgDl: 54,
    targetMinMgDl: 70,
    targetMaxMgDl: 140,
    highMaxMgDl: 250,
  },
  assertCurrentSource: () => {},
  client: {
    readEntries: async (from, through) => {
      const records = [];
      const now = Date.now();
      const durations = new Map([
        [1, 25],
        [2, 45],
        [4, 35],
      ]);
      for (let date = from; date <= through; date += 5 * 60_000) {
        if (params.has('patterns')) {
          const sgv = patternReading(date);
          if (sgv !== undefined) {
            records.push({date, sgv});
          }
          continue;
        }
        const local = new Date(date);
        const minute = local.getMinutes();
        const lowMinutes =
          durations.get(differenceInCalendarDays(now, date)) ?? 0;
        const low =
          local.getHours() === 22 && minute >= 10 && minute < 10 + lowMinutes;
        records.push({
          date,
          sgv: low
            ? minute === 20
              ? 51
              : 63
            : 110 + Math.round(15 * Math.sin(date / 3_600_000)),
        });
      }
      return fresh(records);
    },
    readRecordedTreatments: async (from, through) => {
      const records = [];
      for (let day = startOfDay(from); +day <= through; day = addDays(day, 1)) {
        if (differenceInCalendarDays(Date.now(), day) !== 4) {
          records.push({
            eventType: 'Basal',
            date: +day,
            duration: 1440,
            deliveredUnits: 18.2,
          });
        }
        for (const [hour, deliveredUnits] of [
          [8, 4],
          [13, 5.2],
          [20, 5],
        ] as const) {
          records.push({
            eventType: 'Meal Bolus',
            date: new Date(day).setHours(hour, 30),
            carbs: 40,
            deliveredUnits,
          });
        }
      }
      return fresh(records.filter(({date}) => date >= from && date <= through));
    },
  },
});

const tips = /טיפים|tips/i;
const trend = /השתנה הזמן שלי בטווח|time in range change/i;
const thin = /לפני חודשיים|two months ago/i;
const followUp = /לא הרגשתי אותן|I did not feel them/i;

function PreviewTheme() {
  const {isLoaded, setThemeId} = useThemeSettings();
  useEffect(() => {
    if (isLoaded && theme) {
      setThemeId(theme);
    }
  }, [isLoaded, setThemeId]);
  return null;
}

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
    chat: async (messages, _signal, call) => {
      await new Promise<void>(resolve => setTimeout(resolve, 160));
      if (call?.phase === 'plan') {
        console.debug('preview-plan');
        const {question} = JSON.parse(messages[1]!.content);
        if (tips.test(question)) {
          // Deliberately under-plan the request, including today so far.
          const day = (back: number) =>
            formatISO(subDays(new Date(), back), {representation: 'date'});
          return JSON.stringify({
            reads: [{kind: 'summary', startDate: day(6), endDate: day(0)}],
          });
        }
        if (
          followUp.test(question) ||
          /פילאטיס|pilates|מה זכור לך|what do you remember/i.test(question)
        ) {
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
        if (trend.test(question) || thin.test(question)) {
          const back = thin.test(question) ? 50 : 0;
          const day = (n: number) =>
            formatISO(subDays(new Date(), n + back), {representation: 'date'});
          return JSON.stringify({
            reads: [{kind: 'compare', startDate: day(7), endDate: day(1)}],
          });
        }
        if (question === 'error') {
          throw new Error('synthetic');
        }
        return JSON.stringify({
          reads: [{kind: 'summary', startDate: date, endDate: date}],
        });
      }
      const payload = JSON.parse(messages[1]!.content);
      if (payload.followUp) {
        // Exercise the ordinary writer on a fresh, period-matched review.
        // Never log question text, answers or data, even in the preview.
        console.debug('preview-follow-up-' + call?.phase);
        if (
          payload.followUp.hours === '22:00–24:00' &&
          payload.observations.some(
            (item: {read?: {kind?: string}; result?: unknown}) =>
              item.read?.kind === 'events' && item.result,
          ) &&
          /אכלתי מאוחר יותר|I ate later/.test(payload.followUp.answers.meal)
        ) {
          const answer = he
            ? 'האכילה המאוחרת מוסיפה הקשר. בשני הערבים שבדקתי נרשם בולוס ב־20:30, כ־100 דקות לפני מדידה מתחת ל־70.\n\nהתיעוד חלקי ולא מוכיח מה גרם לירידות בין 22:00 לחצות. אם המדידות מתחת ל־54 אומתו, חשוב לבחון את התוכנית עם הצוות בהקדם.'
            : 'Eating later adds context. Both evenings show a bolus log at 20:30, 100 minutes before a reading below 70.\n\nRecords are partial and cannot explain the lows from 22:00 to midnight. If readings below 54 were confirmed, review the plan promptly with your care team.';
          // Exercise real fallback routing with synthetic rejections only.
          return withChatModel(
            'gpt-5.5',
            call,
            _signal,
            undefined,
            async id => {
              if (id === 'gpt-5.5') {
                return answer;
              }
              const code =
                id === 'gpt-6.3-astra'
                  ? 'unsupported_model'
                  : 'provider_model_unavailable';
              throw Object.assign(new Error('Synthetic rejection'), {
                status: 400,
                code,
              });
            },
          );
        }
        return he
          ? 'תודה, זה מוסיף הקשר. בנתוני ההדגמה אי אפשר לקבוע מה גרם לירידות.'
          : 'Thanks for adding context. The sample data cannot show what caused these lows.';
      }
      if (tips.test(payload.question)) {
        console.debug('preview-draft-' + call?.phase);
        // Both drafts fail to connect the measurements.
        return he
          ? 'כדאי לבדוק אוכל ופעילות גופנית.'
          : 'Check food and exercise.';
      }
      if (
        followUp.test(payload.question) &&
        payload.conversation.at(-1)?.content.endsWith('?') &&
        !payload.observations.length
      ) {
        return he
          ? 'תודה, זה מוסיף הקשר לירידות שלא הרגשת.'
          : "Thanks, that adds context to the lows you didn't feel.";
      }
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
      if (thin.test(payload.question)) {
        return he
          ? '**אין מספיק נתונים להשוואה**\n\nבתקופה הזו נמדד רק חלק קטן מהיממה.'
          : '**Not enough data to compare**\n\nOnly a small part of each day was measured in this period.';
      }
      if (trend.test(payload.question)) {
        return he
          ? '## הזמן בטווח השתנה לפי השעה\n\nהשינוי לא היה אחיד לאורך היממה.\n\n- **בלילה** נמדד פחות זמן מתחת ל־70 מאשר בשבוע הקודם\n- **בין 22:00 ל־24:00** נמדדו ירידות בכמה ערבים\n\nצעד הבא: לפתוח ערב אחד עם ירידה ולראות מה נרשם ב־Loop לפניה.'
          : '## Time in range changed by hour\n\nThe change was not even across the day.\n\n- **Overnight** had less time below 70 than the week before\n- **From 22:00 to 24:00** there were lows on several evenings\n\nNext step: open one evening with a low and see what Loop recorded before it.';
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
        read: async () => {
          console.debug('preview-profile-read');
          return {
            profileRead: true,
            latest: {effectiveFrom: formatISO(subDays(new Date(), 10))},
          };
        },
      },
      data,
      search: async () => ({
        text: 'Synthetic source',
        sources: [{title: 'Example article', url: 'https://example.org'}],
      }),
    },
  });
  return (
    <ThemeSettingsProvider>
      <PreviewTheme />
      <AiAnalystModuleView locale={locale} runtime={runtime} />
    </ThemeSettingsProvider>
  );
}
