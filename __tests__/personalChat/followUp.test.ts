import type {ChatFollowUp} from '../../src/modules/ai';
import {createRecommendationMemoryStore} from '../../src/services/aiRecommendations/recommendationMemory';
import {
  buildChatFollowUp,
  followUpPrompts,
  formatFollowUpReply,
  parseFollowUpReply,
  sanitizeFollowUp,
} from '../../src/services/personalChat/followUp';

const period = {
  startDate: '2026-12-08',
  endDate: '2026-12-14',
  hours: '12:00–16:00',
};
const card: ChatFollowUp = {
  ...period,
  questions: ['awareness', 'meal', 'activity'],
};
const build = (userContext: string, hasPriorLog = true) =>
  buildChatFollowUp({...period, userContext, hasPriorLog});

it('asks about intake only with a corroborating prior log and adapts overnight wording', () => {
  expect(build('')).toEqual(card);
  expect(build('', false)?.questions).toEqual([
    'awareness',
    'verification',
    'activity',
  ]);
  expect(
    followUpPrompts({...card, hours: '00:00–06:00'}, 'en')[2]?.question,
  ).toMatch(/day before/);
});

it('avoids known topics and respects opt-outs in either language', () => {
  expect(build('לא הרגשתי אותן, התאמנתי ובדקתי באצבע')?.questions).toEqual([
    'meal',
  ]);
  expect(build('I felt them. I ate later.')?.questions).toEqual([
    'activity',
    'verification',
  ]);
  expect(
    build('I felt them, ate less, walked and checked with a fingerstick.'),
  ).toBeUndefined();
  for (const reply of [
    'בלי שאלות',
    'לא מעוניין לענות',
    'לא זוכרת',
    'אל תשאל יותר',
    "Don't ask",
    'no more questions',
  ]) {
    expect(build(reply)).toBeUndefined();
  }
});

it.each(['he', 'en'])(
  'round trips partial selections and separate free text in %s',
  locale => {
    const [first, , third] = followUpPrompts(card, locale);
    const answers = {
      activity: third!.choices[0]!,
      awareness: first!.choices[1]!,
    };
    const extra =
      'Personal context\n\n' + third!.question + ' ' + third!.choices[1]!;
    const text = formatFollowUpReply(card, locale, answers, ' ' + extra + ' ');
    expect(text).toBe(
      [
        first!.question + ' ' + answers.awareness,
        third!.question + ' ' + answers.activity,
        '',
        extra,
      ].join('\n'),
    );
    expect(parseFollowUpReply(card, locale, text)).toEqual({answers, extra});
    expect(formatFollowUpReply(card, locale, {activity: 'unknown'}, '  ')).toBe(
      '',
    );
    expect(formatFollowUpReply(card, locale, {}, ' note ')).toBe('note');
  },
);

it('requires a matching card, known choices and one reply per selected question', () => {
  const text = formatFollowUpReply(card, 'he', {meal: 'אכלתי פחות'}, '');
  expect(parseFollowUpReply(card, 'he', text)).toEqual({
    answers: {meal: 'אכלתי פחות'},
    extra: '',
  });
  expect(parseFollowUpReply(undefined, 'he', text)).toBeUndefined();
  expect(
    parseFollowUpReply({...card, questions: ['activity']}, 'he', text),
  ).toBeUndefined();
  for (const reply of [
    '',
    'אכלתי פחות',
    text + '!',
    text + '\n' + text,
    text + '\n\n' + 'x'.repeat(8000),
  ]) {
    expect(parseFollowUpReply(card, 'he', reply)).toBeUndefined();
  }
});

it('rejects corrupted ranges, invalid time bands, oversized or unrecognized question sets', () => {
  for (const change of [
    {startDate: '2026-02-30'},
    {startDate: card.endDate},
    {endDate: '2027-01-08'},
    {hours: '12:00–48:00'},
    {hours: '12:00–15:00'},
    {questions: []},
    {questions: ['meal', 'meal']},
    {questions: ['__proto__']},
    {questions: ['api']},
    {questions: [...card.questions, 'verification']},
  ]) {
    expect(sanitizeFollowUp({...card, ...change})).toBeUndefined();
  }
  expect(sanitizeFollowUp({...card, hours: '00:00–24:00'})).toBeDefined();
});

it('persists only bounded assistant metadata, with no draft answers or raw observations', async () => {
  let serialized = '';
  const storage = {
    getItem: async () => serialized || null,
    setItem: async (_key: string, value: string) => {
      serialized = value;
    },
  };
  const store = () =>
    createRecommendationMemoryStore({storage, scopeId: 'workspace-a'});
  const followUp = {
    ...card,
    answers: {meal: 'redacted'},
    observations: ['redacted'],
  };
  await store().update(memory => ({
    ...memory,
    conversations: [
      {
        id: 'abc',
        title: 'Chat',
        specialist: 'general-chat',
        createdAt: 1,
        updatedAt: 2,
        messages: [
          {role: 'user', content: 'Tips', followUp},
          {role: 'assistant', content: 'Finding', followUp},
        ],
      },
    ],
  }));
  expect(serialized).not.toContain('redacted');
  expect((await store().read()).conversations[0]?.messages).toEqual([
    {role: 'user', content: 'Tips'},
    {role: 'assistant', content: 'Finding', followUp: card},
  ]);
});
