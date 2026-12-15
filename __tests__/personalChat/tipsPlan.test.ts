import type {ChatRead} from '../../src/services/personalChat/plan';
import {planPersonalTips} from '../../src/services/personalChat/tipsPlan';

const now = new Date(2026, 11, 15, 15, 15);
const question = 'תן לי טיפים על סמך הסוכר ואינסולין שלי מהשבוע האחרון';
const partial = {
  kind: 'summary',
  startDate: '2026-12-09',
  endDate: '2026-12-15',
} as const;
const week = {
  startDate: '2026-12-08',
  endDate: '2026-12-14',
  profileDays: 15,
  includeProfile: true,
};
const fortnight = {...week, startDate: '2026-12-01', profileDays: 29};
const route = (
  text: string,
  reads: readonly ChatRead[] = [partial],
  history: readonly string[] = [],
) => planPersonalTips(text, reads, now, history);

it('repairs a summary including the partial 15th for the reported Hebrew request', () => {
  expect(route(question)).toEqual(week);
});

it.each([
  'בלי שאלות. ' + question,
  'Can you give me tips based on my blood sugar and insulin over the past week?',
  'What should I improve based on my glucose last week?',
  'תמליץ לי מה לבדוק בסוכר שלי בשבעת הימים האחרונים',
  'Should I change my insulin plan based on the past week?',
  'שווה לי לשנות תכנית אינסולין או משהו?',
  'תן לי 5 המלצות על סמך הנתונים שלי מהשבוע האחרון',
])('recognizes a personal request even with an empty plan — %s', text => {
  expect(route(text, [])).toEqual(week);
});

it.each([
  'תן לי המלצות לשיפור תכנית האינסולין שלי על סמך השבועיים האחרונים',
  'תן לי טיפים לפי הסוכר שלי ב־14 הימים האחרונים',
  'Any suggestions based on my CGM in the last 14 days?',
  'Give me advice based on my insulin use in the past two weeks',
])('uses two complete local weeks — %s', text => {
  expect(route(text)).toEqual(fortnight);
});

it('respects a custom period, DST, the new year and the 30-day profile cap', () => {
  expect(route('המלצות לפי הסוכר שלי ב-3 ימים אחרונים')).toEqual({
    ...week,
    startDate: '2026-12-12',
    profileDays: 7,
  });
  expect(route('Tips based on my glucose in the past 21 days')).toEqual({
    ...week,
    startDate: '2026-11-24',
    profileDays: 30,
  });
  for (const [date, startDate, endDate] of [
    [new Date(2027, 0, 4, 0, 15), '2026-12-28', '2027-01-03'],
    [new Date(2026, 2, 30, 0, 15), '2026-03-23', '2026-03-29'],
  ] as const) {
    expect(planPersonalTips(question, [], date, [])).toEqual({
      ...week,
      startDate,
      endDate,
    });
  }
});

it('preserves an explicit completed historical period without using an unrelated current profile', () => {
  const period = {startDate: '2026-12-02', endDate: '2026-12-08'};
  expect(
    route('טיפים לפי הסוכר שלי מ-2 עד 8 בדצמבר', [
      {kind: 'summary', ...period},
    ]),
  ).toEqual({
    ...period,
    profileDays: 21,
    includeProfile: true,
  });
  const old = {startDate: '2026-09-01', endDate: '2026-09-07'};
  expect(
    route('Tips for my insulin from 2026-09-01 to 2026-09-07', [
      {kind: 'compare', ...old},
    ]),
  ).toEqual({
    ...old,
    profileDays: 30,
    includeProfile: false,
  });
});

it.each([
  'כמה אינסולין קיבלתי השבוע?',
  'איך השתנה הזמן שלי בטווח בשבוע האחרון?',
  'סכם לי את נתוני הסוכר והאינסולין שלי בשבועיים האחרונים',
  'הצג גרף סוכר של השבוע האחרון',
  'Show me my basal settings',
  'Summarize my blood sugar and insulin last week',
  'Explain insulin resistance',
  'Give me tips for using insulin safely',
  'תן לי עצות כלליות לשיפור הסוכר',
  'What are the general recommendations for glucose?',
  'Give me tips for my running shoes last week',
  'תן לי המלצות למסעדות לשבוע הקרוב',
  'I had a low, I need help now. Any tips based on my glucose?',
  'הסוכר שלי עכשיו 46, יש לך טיפים?',
  'אני עם היפו חמור. תן לי טיפים לגבי הסוכר שלי מהשבוע האחרון',
  'I had a seizure, any tips for my glucose this past week?',
  'תן לי טיפים על הסוכר שלי היום',
  'My glucose is 45, what should I do?',
  'מה כדאי לי לעשות אם הסוכר שלי 50?',
  'Give me advice for my daughter’s blood sugar',
  'המלצות לסוכר של הבן שלי',
  'Tips for my glucose this week so far',
  'Tips for my glucose three weeks ago',
  'Tips for my glucose from 2 weeks ago',
  'Tips for my glucose based on the last 7 days and the last 14 days',
  'Tips for my glucose in the 7 days before surgery',
  'תן לי המלצות לסוכר שלי לפני שבועיים',
  'תן לי המלצות לסוכר שלי בחודש האחרון',
  'Recommendations based on my glucose in the past week including today',
  'Tips for my glucose over the last 24 hours',
  'Tips for my glucose in the last 90 days',
  'Give me tips based on my glucose in June',
  'Show my glucose last week without recommendations',
  'רק סיכום סוכר שלי מהשבוע האחרון בלי טיפים',
  'תן לי טיפים על הסוכר שלי בלי לקרוא נתונים',
  'תן לי טיפים על הסוכר שלי אבל אל תשתמש בנתונים שלי',
  'Give me tips on my insulin for the next two weeks',
  'Tips for my glucose but do not access my records',
])('does not broaden the requested scope — %s', text => {
  expect(route(text)).toBeUndefined();
});

it('leaves multi-period, invalid and non-local plans alone', () => {
  expect(
    route(question, [partial, {kind: 'api', id: 'weather'}]),
  ).toBeUndefined();
  expect(
    route(question, [partial, {...partial, startDate: '2026-11-01'}]),
  ).toBeUndefined();
  const specific = 'Tips based on my insulin from 2026-12-01 to 2026-12-03';
  for (const [startDate, endDate] of [
    ['2026-12-01', '2026-12-05'],
    ['2026-12-03', '2026-12-01'],
    ['2026-11-31', '2026-12-03'],
  ] as const) {
    expect(
      route(specific, [{kind: 'summary', startDate, endDate}]),
    ).toBeUndefined();
  }
  expect(route(specific, [])).toBeUndefined();
});

it.each([
  'בלי לקרוא את הפרופיל',
  'אל תשתמש בפרופיל שלי',
  'בלי גישה לפרופיל',
  'אל תבדוק את ההגדרות',
  'without my profile',
  'do not use my settings',
])('does not request profile access after %s', optOut => {
  expect(route(question + ', ' + optOut, [{kind: 'review', days: 7}])).toEqual({
    ...week,
    includeProfile: false,
  });
});

it('uses immediate personal context only for a direct follow-up, respecting its scope', () => {
  const previous = 'סכם את הסוכר שלי בשבועיים האחרונים בלי פרופיל';
  expect(route('אז מה כדאי לשפר?', [], [previous])).toEqual({
    ...fortnight,
    includeProfile: false,
  });
  expect(
    route('Any tips?', [], ['Summarize my glucose for last week']),
  ).toEqual(week);
  expect(route('כן, עשיתי ספורט', [], [previous])).toBeUndefined();
  expect(route('כן, הרגשתי את הירידה', [partial], [question])).toBeUndefined();
  expect(
    route('I was asleep, no symptoms', [partial], [question]),
  ).toBeUndefined();
  expect(route('תן לי טיפים לטיול', [], [previous])).toBeUndefined();
  expect(route('יש לך טיפים?', [], [previous, 'What is CGM?'])).toBeUndefined();
  expect(route('יש לך טיפים?', [], [])).toBeUndefined();
});

it('folds redundant local reads only for the same review window', () => {
  const {startDate, endDate} = week;
  const summary = {kind: 'summary', startDate, endDate} as const;
  const compare = {kind: 'compare', startDate, endDate} as const;
  const profile = {kind: 'insight', name: 'profile', days: 15} as const;
  const review = {kind: 'review', days: 7} as const;
  for (const reads of [
    [summary, compare],
    [review, summary],
    [partial, review],
    [partial, compare, profile],
    [profile, summary, compare, review],
  ]) {
    expect(route(question, reads)).toEqual(week);
  }
  expect(route(question + ' בלי פרופיל', [profile, summary])).toEqual({
    ...week,
    includeProfile: false,
  });
  for (const read of [
    {...summary, startDate: '2026-12-01', endDate: '2026-12-07'},
    {...compare, endDate: '2026-12-13'},
    {...review, days: 14},
    {...profile, name: 'agp'},
    {...summary, kind: 'events', startDate: endDate},
  ] as const) {
    expect(route(question, [summary, read])).toBeUndefined();
  }
});

it('matches the same historical dates regardless of profile read order', () => {
  const window = {startDate: '2026-12-03', endDate: '2026-12-05'};
  const text = 'Tips based on my glucose from 2026-12-03 to 2026-12-05';
  expect(
    route(text, [
      {kind: 'insight', name: 'profile', days: 16},
      {kind: 'compare', ...window},
      {kind: 'summary', ...window},
    ]),
  ).toEqual({...window, includeProfile: true, profileDays: 16});
});
