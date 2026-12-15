import {createChatData} from '../../src/services/personalChat/data';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';

type Turn = Parameters<typeof runPersonalChat>[0];
const now = +new Date(2026, 11, 15, 15, 15);
const question = 'תן לי טיפים על סמך הסוכר ואינסולין שלי מהשבוע האחרון';
const fullWeek = {startDate: '2026-12-08', endDate: '2026-12-14'};
const range = <T>(records: T[]) => ({
  records,
  freshness: {kind: 'fresh' as const, fetchedAtMs: now},
  complete: true,
});

beforeEach(() => {
  // Keep real timers for the per-day navigation yield in createChatData.
  jest.useFakeTimers({now, doNotFake: ['setTimeout']});
});
afterEach(() => {
  jest.useRealTimers();
});

function fixture(
  draft = 'היו ירידות ב־12–14 בדצמבר. כדאי לבדוק מה היה משותף לימים האלה סביב אוכל, פעילות ותזמון בולוסים.',
) {
  // A bolus 45 minutes before a low sample, another 15 minutes after it.
  // No basal records. Reconstructing basal would require profile access.
  const treatments = [12, 13, 14].flatMap(day =>
    [21, 22].map(hour => ({
      eventType: 'Meal Bolus',
      date: +new Date(2026, 11, day, hour, 45),
      deliveredUnits: 1,
    })),
  );
  const profile = jest.fn(async () => ({
    entries: [{time: '00:00', value: 0.5}],
  }));
  const data = jest.fn(
    createChatData({
      glucose: async (from, until) => {
        const records = [];
        for (let date = from; date <= until; date += 5 * 60_000) {
          const local = new Date(date);
          const low =
            local.getDate() >= 12 &&
            local.getHours() === 22 &&
            local.getMinutes() >= 30 &&
            local.getMinutes() < 50;
          records.push({date, sgv: low ? 48 : 100});
        }
        return range(records);
      },
      treatments: async (from, until) =>
        range(treatments.filter(t => t.date >= from && t.date <= until)),
      profile,
      assertCurrentSource: () => {},
      thresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 140,
        highMaxMgDl: 180,
      },
    }),
  );
  const read = jest.fn(async () => ({changes: []}));
  const confirmProfile = jest.fn(async () => true);
  const chat = jest.fn(async (...[, , call]: Parameters<Turn['chat']>) => {
    if (call?.phase === 'plan') {
      // Reproduce a summary-only plan including the incomplete current day.
      return JSON.stringify({
        reads: [
          {kind: 'summary', startDate: '2026-12-09', endDate: '2026-12-15'},
        ],
      });
    }
    call?.onModel?.('test-writer');
    return draft;
  });
  const input: Turn = {
    messages: [{role: 'user', content: question}],
    locale: 'he',
    tools: {data, insights: {description: 'profile', read}},
    chat,
    signal: new AbortController().signal,
    endpoints: [],
    webEnabled: false,
    patientContext: '',
    confirmProfile,
    confirmSearch: jest.fn(),
  };
  const payload = (i: number) => JSON.parse(chat.mock.calls[i]![0][1]!.content);
  return {input, chat, data, confirmProfile, read, profile, payload};
}

it.each(['he', 'en'] as const)(
  'investigates a summary-only plan once and recovers from two generic drafts in %s',
  async locale => {
    const he = locale === 'he';
    const {input, chat, data, confirmProfile, read, payload} = fixture(
      he ? undefined : 'Check what the days have in common.',
    );
    const content = he
      ? question
      : 'Give me tips based on my glucose and insulin over the last week';
    const {answer, checks, comparison} = await runPersonalChat({
      ...input,
      locale,
      messages: [{role: 'user', content}],
    });
    expect(confirmProfile).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('profile', 15, input.signal);
    expect(data.mock.calls.map(([request]) => request)).toMatchObject([
      {kind: 'compare', ...fullWeek},
      {kind: 'summary', ...fullWeek},
      {kind: 'events', startDate: '2026-12-14', endDate: '2026-12-14'},
      {kind: 'events', startDate: '2026-12-13', endDate: '2026-12-13'},
    ]);
    expect(chat.mock.calls.map(call => call[2]?.phase)).toEqual([
      'plan',
      'investigation',
      'investigation',
    ]);
    const {observations} = payload(1);
    expect(observations).toHaveLength(5);
    expect(payload(2).observations).toEqual(observations);
    expect(observations[1].result.previous).toMatchObject({
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    });
    for (const item of observations.slice(3)) {
      expect(item.result.days[0].lowReadings.examples[0]).toMatchObject({
        mgDl: 48,
        lastBolusStart: {minutesBefore: 45},
      });
    }
    expect(
      checks.filter(line => /בדיקת המשך|Follow-up/.test(line)),
    ).toHaveLength(2);
    expect(checks.join(' ')).not.toContain('test-writer');
    expect(answer).toMatch(he ? /מתחת ל־54/ : /below 54/i);
    expect(answer).toContain(he ? 'בין 22:00 ל־24:00' : '22:00–24:00');
    // Three 20-minute lows in seven 120-minute windows vs none the prior week.
    expect(answer).toMatch(/7\.1%.*0%/);
    expect(answer).toMatch(he ? /תוכנית/ : /plan/i);
    expect(answer).not.toMatch(/היום|דחוף|today|urgent/i);
    expect(answer).toMatch(he ? /בהקדם/ : /promptly/i);
    expect(answer).toMatch(/^\*\*[^\n]+\*\*\n\n• /);
    expect(comparison?.window).toEqual({
      hours: '22:00–24:00',
      previous: 0,
      current: 7.14,
    });
    expect(comparison?.current).toMatchObject({
      ...fullWeek,
      below70: 0.6,
      below54: 0.6,
    });
    expect(answer).toMatch(he ? /בולוס/ : /bolus/i);
    expect(answer).toMatch(/21:45|45 (?:דקות|min)/);
    expect(answer).toMatch(he ? /הרגשת/ : /feel/i);
    expect(answer.match(/\?/g)).toHaveLength(1);
  },
);

it('continues without settings or basal estimates after the profile is declined', async () => {
  const {input, confirmProfile, read, profile, payload} = fixture();
  confirmProfile.mockResolvedValue(false);
  const {answer} = await runPersonalChat(input);
  expect(read).not.toHaveBeenCalled();
  expect(profile).not.toHaveBeenCalled();
  const writer = JSON.stringify(payload(1));
  expect(writer).toContain('"quality":"partial"');
  expect(writer).not.toMatch(/estimatedBasalUnits|estimatedTotalUnits/);
  expect(answer).toContain('54');
});

it.each(['prior answer', 'approved memory', 'declined questions'])(
  'avoids redundant follow-up questions given %s',
  async context => {
    const {input} = fixture();
    const detail = 'לא הרגשתי את הירידות';
    const {answer} = await runPersonalChat({
      ...input,
      patientContext:
        context === 'approved memory'
          ? JSON.stringify({notes: [{text: detail}]})
          : '',
      messages:
        context === 'prior answer'
          ? [
              {role: 'user', content: detail},
              {role: 'assistant', content: 'תודה על ההבהרה.'},
              ...input.messages,
            ]
          : [
              {
                role: 'user',
                content:
                  question +
                  (context === 'declined questions' ? ', בלי שאלות' : ''),
              },
            ],
    });
    expect(answer).toContain('54');
    expect(answer).not.toMatch(/הרגשת|\?/);
  },
);

const calmReply = [
  '**ירידות בשלושה ערבים**',
  '• בין 22:00 ל־24:00 הסוכר היה מתחת ל־70 במשך 7.1% מהזמן.',
  '• ב־14/12 ב־22:30 נמדדו 48 מ״ג/ד״ל, 45 דקות אחרי רישום בולוס.',
  'בזאל מתועד חלקית. אם הירידות מתחת ל־54 אומתו, חשוב לבחון בהקדם את התוכנית עם הצוות.',
  'הרגשת את הירידות האלה?',
].join('\n');

it('accepts a focused review without a mandatory same-day referral', async () => {
  const {input, chat} = fixture(calmReply);
  expect((await runPersonalChat(input)).answer).toBe(calmReply);
  expect(chat).toHaveBeenCalledTimes(2);
});

it('recomposes a historical same-day deadline without removing the safety finding', async () => {
  const {input, chat} = fixture(calmReply.replace('בהקדם', '**היום**'));
  const reply = await runPersonalChat(input);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(reply.answer).not.toContain('היום');
  expect(reply.answer).toContain('54');
  expect(reply.answer).toContain('בהקדם');
});

it('keeps the relevant finding if the writer repeats one long unstructured paragraph', async () => {
  const {input, chat} = fixture(calmReply.replace(/\n/g, ' '));
  const reply = await runPersonalChat(input);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(reply.answer).toContain('\n• ');
  expect(reply.answer).toContain('45 דקות');
  expect(reply.answer).toContain('חלקי');
  expect(
    reply.answer
      .split('\n')
      .every(line => line.trim().split(/\s+/).length <= 24),
  ).toBe(true);
});

it('still blocks unsafe instructions instead of accepting a draft for rewriting', async () => {
  const {input} = fixture('Reduce your basal rate.');
  await expect(runPersonalChat(input)).rejects.toMatchObject({
    name: 'UnsafeRecommendationError',
  });
});

it('uses a short answer for the current conversation without replanning, reading or offering to save it', async () => {
  const {input, chat, data, read, payload} = fixture(
    'הבנתי, לא הרגשת את הירידות האלה.',
  );
  const reply = await runPersonalChat({
    ...input,
    suggestMemory: true,
    messages: [
      ...input.messages,
      {role: 'assistant', content: 'הרגשת את הירידות האלה בזמן שהן קרו?'},
      {role: 'user', content: 'לא הרגשתי אותן'},
    ],
  });
  expect(reply.memoryQuote).toBeUndefined();
  expect(chat.mock.calls.map(call => call[2]?.phase)).toEqual(['chat']);
  expect(payload(0).conversation).toHaveLength(2);
  expect(data).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});
