import type {PersonalChatCall} from '../../src/services/llm/personalChatModels';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';
import {reviewExamples} from '../../src/services/personalChat/review';
import {createChatComparison} from '../../src/services/personalChat/dataComparison';

type Turn = Parameters<typeof runPersonalChat>[0];

function fixture(question: string, plan: object, ...answers: string[]) {
  const data = jest.fn(async (_request: unknown) => ({}));
  const planner = JSON.stringify(plan);
  const chat = jest.fn(
    async (
      _messages: Parameters<Turn['chat']>[0],
      _signal: AbortSignal,
      call?: PersonalChatCall,
    ) => {
      if (call?.phase === 'plan') {
        call.onModel?.('planner');
        return planner;
      }
      call?.onModel?.('writer-' + answers.length);
      return answers.shift() ?? '';
    },
  );
  const input: Turn = {
    messages: [{role: 'user', content: question}],
    tools: {data},
    locale: 'he',
    endpoints: [],
    suggestMemory: true,
    patientContext: JSON.stringify({
      notes: [
        {
          text: 'private-routine',
          category: 'routine',
          confirmedOn: '2026-07-18',
          needsConfirmation: true,
        },
      ],
    }),
    chat,
    webEnabled: true,
    signal: new AbortController().signal,
    confirmSearch: jest.fn(async () => true),
  };
  const payload = (i: number) => JSON.parse(chat.mock.calls[i]![0][1]!.content);
  const prompt = (i: number) => chat.mock.calls[i]![0][0]!.content;
  const phases = () => chat.mock.calls.map(call => call[2]?.phase);
  return {input, data, phases, prompt, payload};
}

it('can acknowledge an answer without opening a second topic, promoting an inferred fact or searching', async () => {
  const note = 'אני חוזרת מאוחר בימי שלישי';
  const {input, data, phases, prompt, payload} = fixture(
    note,
    {reads: [], memoryQuote: note},
    'תודה, זה עוזר לי להבין איך נראה השבוע שלך.',
  );
  const out = await runPersonalChat({
    ...input,
    messages: [
      {role: 'assistant', content: 'מה השתנה בשגרת הערב שלך?'},
      ...input.messages,
    ],
  });
  expect(out.memoryQuote).toBe(note);
  expect(out.visibleContext).not.toMatch(/private-routine|חוזרת|notes/);
  expect(data).not.toHaveBeenCalled();
  expect(input.confirmSearch).not.toHaveBeenCalled();
  expect(phases()).toEqual(['plan', 'chat']);
  expect(prompt(0)).toContain('memoryQuote');
  expect(JSON.stringify(payload(0))).not.toMatch(/private-routine|שגרת הערב/);
  expect(payload(1).conversation[0].content).toContain('שגרת הערב');
  expect(payload(1).patientContext).toEqual(input.patientContext);
  expect(prompt(1)).toContain('needsConfirmation');
  expect(prompt(1)).toContain('Do not re-ask');
  expect(prompt(1)).toContain('ONE easy question');
  expect(prompt(1)).toContain('עברית ישראלית');
  expect(out.checks).toEqual([
    'לא נשלפו נתונים חדשים לתשובה הזו',
    'מודל התשובה · writer-1',
  ]);
});

it('honors an answer and an investigation in the same turn, rewrites parallel offers once, and never re-reads the timeline', async () => {
  const request = {
    kind: 'events',
    startDate: '2026-12-10',
    endDate: '2026-12-10',
  };
  const question = 'כן, אני אוכלת מאוחר. תבדוק מה היה ב־10 בדצמבר';
  const reply = 'ב־10 בדצמבר נרשם אירוע פחמימות מאוחר. זה תואם את מה שסיפרת.';
  const {input, data, payload, phases} = fixture(
    question,
    {reads: [request]},
    'באיזו שעה? בינתיים, אני יכול לבדוק עוד.',
    reply,
  );
  data.mockResolvedValue({days: [{loggedEventsCount: 1}]});
  const out = await runPersonalChat(input);
  expect(out.answer).toBe(reply);
  expect(data).toHaveBeenCalledTimes(1);
  expect(payload(2)).toEqual(payload(1));
  expect(payload(2).question).toEqual(question);
  expect(payload(2).observations[0].read).toEqual(request);
  expect(phases()).toEqual(['plan', 'investigation', 'investigation']);
  expect(out.checks.join(' ')).toContain('writer-1');
  expect(out.checks.join(' ')).not.toMatch(/writer-2|planner/);
});

it('uses a single focused rewrite for multiple questions even without a read and never accepts memory when disabled', async () => {
  const {input, data, prompt, phases} = fixture(
    'Can you investigate this?',
    {reads: [], memoryQuote: 'Can you investigate this?'},
    'When? Which exercise? What else?',
    'Which day did it happen?',
  );
  const out = await runPersonalChat({
    ...input,
    locale: 'en',
    suggestMemory: false,
  });
  expect(out.answer).toBe('Which day did it happen?');
  expect(out.memoryQuote).toBeUndefined();
  expect(prompt(0)).not.toContain('memoryQuote');
  expect(phases()).toEqual(['plan', 'investigation', 'investigation']);
  expect(data).not.toHaveBeenCalled();
});

it('labels an approved web search separately and keeps memory out of the public query', async () => {
  const webQuery = 'glucose monitoring terminology';
  const {input, phases} = fixture(
    'Look this up.',
    {reads: [], webQuery},
    'General background [1].',
  );
  const search = jest.fn(
    async (_q: string, _s: AbortSignal, report?: (id: string) => void) => {
      report?.('search-model');
      return {
        text: 'Public result',
        sources: [{title: 'Source', url: 'https://example.org'}],
      };
    },
  );
  const out = await runPersonalChat({...input, locale: 'en', tools: {search}});
  expect(input.confirmSearch).toHaveBeenCalledWith(webQuery);
  expect(search).toHaveBeenCalledWith(
    webQuery,
    input.signal,
    expect.any(Function),
  );
  expect(out.checks).toEqual([
    'Web search · glucose monitoring terminology · Sources 1',
    'Answer model · writer-1',
    'Search model · search-model',
  ]);
  expect(phases()).toEqual(['plan', 'investigation']);
  expect(out.visibleContext).not.toContain('private-routine');
});

it('inspects at most two in-range days with recurring lows before composing a review', async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 15, 12));
  try {
    const {input, data, phases, payload} = fixture(
      'בדוק את התוכנית שלי',
      {reads: [{kind: 'review', days: 7}]},
      'בין 22:00 ל־24:00 נמדד סוכר מתחת ל־70 בארבעה ימים.',
    );
    const compare = createChatComparison(
      {
        startMs: +new Date(2026, 11, 8),
        endMs: +new Date(2026, 11, 15),
      },
      {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 140,
        highMaxMgDl: 180,
      },
    );
    for (let date = 1; date <= 14; date++) {
      const startMs = +new Date(2026, 11, date);
      const samples = Array.from({length: 288}, (_, i) => ({
        timestampMs: startMs + i * 5 * 60_000,
        valueMgDl: date > 10 && i >= 264 ? 65 : 100,
      }));
      compare.addDay(
        {startMs, endMs: +new Date(2026, 11, date + 1)},
        samples,
        [],
      );
    }
    data.mockResolvedValueOnce(compare.finish());
    const read = jest.fn(async () => ({changes: []}));
    const out = await runPersonalChat({
      ...input,
      tools: {data, insights: {description: 'profile', read}},
      confirmProfile: async () => true,
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(data.mock.calls.map(call => call[0])).toEqual([
      {kind: 'compare', startDate: '2026-12-08', endDate: '2026-12-14'},
      {kind: 'events', startDate: '2026-12-14', endDate: '2026-12-14'},
      {kind: 'events', startDate: '2026-12-13', endDate: '2026-12-13'},
    ]);
    expect(payload(1).observations).toHaveLength(4);
    expect(out.followUp?.hours).toEqual('22:00–24:00');
    expect(payload(1).focus.hours).toBe(out.comparison?.window?.hours);
    expect(phases()).toEqual(['plan', 'investigation']);
    expect(out.checks.filter(line => line.includes('בדיקת המשך'))).toHaveLength(
      2,
    );
  } finally {
    jest.useRealTimers();
  }
});

it('does not expand a review from sparse, isolated, duplicate or out-of-range dates', () => {
  const request = {
    kind: 'compare' as const,
    startDate: '2026-12-08',
    endDate: '2026-12-14',
  };
  const current = {
    quality: 'adequate',
    daysWithAny: {below70: 2},
    percent: {below70: 5},
    datesWithMostMinutesBelow70: [
      '2026-12-10',
      '2026-12-10',
      '2026-10-01',
      '2026-12-15',
    ],
  };
  const result = {
    source: 'Nightscout',
    windows: [
      {current: {...current, quality: 'sparse', percent: {below70: 50}}},
      {current: {...current, daysWithAny: {below70: 1}}},
    ],
  };
  expect(reviewExamples(request, result)).toEqual([]);
  expect(reviewExamples(request, {...result, windows: [{current}]})).toEqual([
    {kind: 'events', startDate: '2026-12-10', endDate: '2026-12-10'},
  ]);
});

it.each([
  ['he', 'אזכור להבא.', 'שמרתי את המידע.', 'אישור במכשיר'],
  ['en', 'I will remember.', 'I’ve saved that.', 'confirm them on this device'],
] as const)(
  'clarifies an unsupported save promise after one retry in %s',
  async (locale, draft, second, clarification) => {
    const {input, phases, data} = fixture(
      'Remember this.',
      {reads: []},
      draft,
      second,
    );
    const out = await runPersonalChat({...input, locale});
    expect(out.answer).toContain(clarification);
    expect(out.answer).toContain(second);
    expect(phases()).toEqual(['plan', 'chat', 'chat']);
    expect(data).not.toHaveBeenCalled();
  },
);
