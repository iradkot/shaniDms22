import {formatFollowUpReply} from '../../src/services/personalChat/followUp';
import {formatChatTranscript} from '../../src/product/ai/chatTranscript';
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
    const {answer, checks, comparison, followUp} = await runPersonalChat({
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
    expect(answer).not.toContain('?');
    expect(followUp).toEqual({
      ...fullWeek,
      hours: '22:00–24:00',
      questions: ['awareness', 'meal', 'activity'],
    });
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
    const {answer, followUp} = await runPersonalChat({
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
    expect(followUp?.questions ?? []).not.toContain('awareness');
    if (context === 'declined questions') {
      expect(followUp).toBeUndefined();
    }
  },
);

const calmReply = [
  '**ירידות בשלושה ערבים**',
  '• בין 22:00 ל־24:00 הסוכר היה מתחת ל־70 במשך 7.1% מהזמן.',
  '• ב־14/12 ב־22:30 נמדדו 48 מ״ג/ד״ל, 45 דקות אחרי רישום בולוס.',
  'בזאל מתועד חלקית. אם הירידות מתחת ל־54 אומתו, חשוב לבחון בהקדם את התוכנית עם הצוות.',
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

it('rechecks the original time band with detailed logs after a single combined reply, even across midnight', async () => {
  const {input, chat, data, read, confirmProfile, payload} = fixture(calmReply);
  const first = await runPersonalChat(input);
  const extra = 'אני בדרך כלל חוזרת מאוחר מהעבודה.';
  const answers = {meal: 'אכלתי מאוחר יותר', activity: 'כן'};
  const content = formatFollowUpReply(first.followUp!, 'he', answers, extra);
  const messages = [
    ...input.messages,
    {
      role: 'assistant' as const,
      content: first.answer,
      followUp: first.followUp,
    },
    {role: 'user' as const, content},
  ];
  jest.setSystemTime(now + 86_400_000);
  jest.clearAllMocks();
  chat.mockImplementation(async ([], _signal, call) => {
    call?.onModel?.('gpt-5.5', {
      requested: 'gpt-6.3-astra',
      reason: 'unsupported_model',
      intermediate: {
        requested: 'gpt-6.2-sol',
        reason: 'provider_model_unavailable',
      },
    });
    return 'האיחור שתיארת מוסיף הקשר. ב־14/12 נרשם בולוס 45 דקות לפני המדידה. תזמון האכילה בפועל לא ידוע.';
  });
  const result = await runPersonalChat({
    ...input,
    messages,
    suggestMemory: true,
  });
  expect(chat.mock.calls.map(call => call[2]?.phase)).toEqual([
    'investigation',
  ]);
  expect(data.mock.calls.map(([request]) => request)).toEqual([
    {kind: 'compare', ...fullWeek},
    {kind: 'events', startDate: '2026-12-14', endDate: '2026-12-14'},
    {kind: 'events', startDate: '2026-12-13', endDate: '2026-12-13'},
  ]);
  expect(data.mock.calls[1]?.[2]).toMatchObject({allowProfileEstimates: false});
  expect(read).not.toHaveBeenCalled();
  expect(confirmProfile).not.toHaveBeenCalled();
  expect(input.confirmSearch).not.toHaveBeenCalled();
  expect(payload(0).followUp).toEqual({
    ...fullWeek,
    hours: '22:00–24:00',
    answers,
    extra,
  });
  const example = payload(0).observations[1].result.days[0];
  expect(
    example.hourlyGlucoseMgDl.map((h: {from: string}) => h.from.slice(11, 16)),
  ).toEqual(['19:00', '20:00', '21:00', '22:00', '23:00']);
  expect(result.comparison).toBeUndefined();
  expect(example.loggedEvents.length).toBeGreaterThan(0);
  expect(result.followUp).toBeUndefined();
  expect(result.followUpExtra).toBe(extra);
  expect(result.memoryQuote).toBeUndefined();
  const copy = formatChatTranscript(
    {
      messages: [
        ...messages,
        {role: 'assistant', content: result.answer, checks: result.checks},
      ],
    },
    'he',
  );
  expect(copy).toContain('שאלות המשך');
  expect(copy).toContain(content);
  expect(copy).toContain('מודל התשובה · gpt-5.5');
  expect(copy).toContain('השרת לא אישר את המודל gpt-6.3-astra');
  expect(copy).toContain('המודל לא זמין אצל הספק gpt-6.2-sol');
});

it.each(['בלי בדיקה נוספת', 'יש לי היפו עכשיו'])(
  'does not launch historical reads when the added detail is %s',
  async extra => {
    const {input, chat, data, read} = fixture('קיבלתי את התשובה.');
    const followUp = {
      ...fullWeek,
      hours: '22:00–24:00',
      questions: ['awareness'] as const,
    };
    const content = formatFollowUpReply(
      followUp,
      'he',
      {awareness: 'רק חלק מהן'},
      extra,
    );
    await runPersonalChat({
      ...input,
      messages: [
        ...input.messages,
        {role: 'assistant', content: calmReply, followUp},
        {role: 'user', content},
      ],
    });
    expect(data).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(chat.mock.calls.map(call => call[2]?.phase)).toEqual(['chat']);
  },
);

it('anchors a colloquial Loop request to the chart and preserves a post-period default profile change', async () => {
  const {input, chat, payload} = fixture(
    'הייתי מתמקד בין 18:00 ל־22:00. זה נושא לצוות המטפל.',
  );
  const content =
    'תעבור על ההגדרות תכנית של הלופ שלי ותגיד לי מה לדעתך שווה לי לשנות?';
  chat.mockResolvedValueOnce(
    JSON.stringify({reads: [{kind: 'review', days: 7}]}),
  );
  const result = await runPersonalChat({
    ...input,
    messages: [{role: 'user', content}],
    tools: {
      ...input.tools,
      insights: {
        description: 'profile',
        read: async () => ({
          source: 'Nightscout default profile records',
          changes: [{effectiveFrom: '2026-12-15T10:00:00', field: 'basal'}],
        }),
      },
    },
  });
  expect(result.followUp?.questions).toEqual([
    'profileChange',
    'meal',
    'activity',
  ]);
  expect(result.followUp?.hours).toEqual(result.comparison?.window?.hours);
  expect(result.answer).toContain('22:00 ל־24:00');
  expect(result.answer).toContain('אחרי תקופת ההשוואה');
  expect(result.answer).not.toMatch(/18:00|צוות/);
  expect(payload(1).focus.priorLogs).toEqual({
    assessed: 3,
    bolus: 3,
    carbs: 0,
    both: 0,
  });
});
