import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';
import {selectQuestions} from '../../src/services/personalChat/preferences';
import {parsePlan} from '../../src/services/personalChat/plan';

const range = {kind: 'summary', startDate: '2026-10-04', endDate: '2026-10-04'};
const endpoint = {
  id: 'forecast',
  name: 'Weather',
  url: 'https://example.org/public',
};
function fixture() {
  const controller = new AbortController();
  const chat = jest
    .fn()
    .mockResolvedValueOnce(JSON.stringify({reads: [range]}))
    .mockResolvedValue('A total of 32.4 units was recorded yesterday.');
  const data = jest
    .fn()
    .mockResolvedValue({recorded: 32.4, quality: 'available'});
  const external = jest
    .fn()
    .mockResolvedValue({data: {value: 21}, partial: false});
  const confirmSearch = jest.fn().mockResolvedValue(true);
  const search = jest.fn().mockResolvedValue({
    text: 'Public education [1]',
    sources: [{title: 'Source', url: 'https://example.org/guide'}],
  });
  const input: Parameters<typeof runPersonalChat>[0] = {
    tools: {data, external, search},
    chat,
    confirmSearch,
    signal: controller.signal,
    locale: 'en',
    webEnabled: true,
    endpoints: [endpoint],
    patientContext: 'Patient prefers plain language',
    messages: [
      {role: 'user', content: 'How much insulin did I receive yesterday?'},
    ],
  };
  return {input, controller, chat, data, external, search, confirmSearch};
}
const userData = (chat: jest.Mock, index: number) =>
  JSON.parse(chat.mock.calls[index][0][1].content);

it('uses explicit calendar dates and keeps tool output and memory out of the planner', async () => {
  const {input, chat, data, search, external} = fixture();
  const out = await runPersonalChat(input);
  expect(out.answer).toContain('32.4');
  expect(out.visibleContext).toContain('2026-10-04');
  expect(data).toHaveBeenCalledWith(range, input.signal);
  expect(JSON.stringify(userData(chat, 0))).not.toContain('plain language');
  expect(JSON.stringify(chat.mock.calls)).not.toContain(endpoint.url);
  expect(userData(chat, 1)).toMatchObject({
    patientContext: input.patientContext,
    observations: [{result: {recorded: 32.4}}],
  });
  expect(search).not.toHaveBeenCalled();
  expect(external).not.toHaveBeenCalled();
});

it('can inspect a specific day after a summary and deduplicates repeated reads', async () => {
  const {input, chat, data} = fixture();
  chat.mockResolvedValueOnce(
    JSON.stringify({reads: [range, {...range, kind: 'events'}]}),
  );
  await runPersonalChat(input);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(data).toHaveBeenCalledTimes(2);
  expect(data.mock.calls[1][0].kind).toBe('events');
  expect(userData(chat, 2).observations).toHaveLength(2);
});

it('allows only configured fixed API sources and no additional calls after seeing untrusted output', async () => {
  const {input, chat, data, external, search} = fixture();
  chat
    .mockReset()
    .mockResolvedValueOnce(
      JSON.stringify({
        reads: [
          {
            kind: 'api',
            id: 'forecast',
            url: 'https://other.org',
            method: 'POST',
          },
          {kind: 'api', id: 'wrong'},
        ],
      }),
    )
    .mockResolvedValueOnce(
      JSON.stringify({reads: [range], webQuery: 'private data'}),
    );
  await expect(runPersonalChat(input)).rejects.toThrow();
  expect(external).toHaveBeenCalledTimes(1);
  expect(external).toHaveBeenCalledWith(endpoint, input.signal);
  expect(data).not.toHaveBeenCalled();
  expect(search).not.toHaveBeenCalled();
});

it.each(['disabled', 'denied', 'personal', 'approved', 'failed'])(
  'separates web research from patient context with %s search',
  async mode => {
    const {input, chat, confirmSearch, search} = fixture();
    const webQuery =
      mode === 'personal' ? 'blood glucose 291 mg' : 'CGM terminology';
    chat
      .mockReset()
      .mockResolvedValueOnce(JSON.stringify({reads: [], webQuery}))
      .mockResolvedValue('General background.');
    confirmSearch.mockResolvedValue(mode !== 'denied');
    if (mode === 'failed') {
      search.mockRejectedValue(new Error('private error'));
    }
    const result = await runPersonalChat({
      ...input,
      webEnabled: mode !== 'disabled',
    });
    if (mode === 'approved' || mode === 'failed') {
      expect(search).toHaveBeenCalledWith(
        webQuery,
        input.signal,
        expect.any(Function),
      );
      expect(confirmSearch).toHaveBeenCalledWith(webQuery);
    } else {
      expect(search).not.toHaveBeenCalled();
    }
    expect(Boolean(result.sources)).toEqual(mode === 'approved');
    expect(JSON.stringify(userData(chat, 1))).not.toContain('private error');
  },
);

it('does not return a dose or execute arbitrary functions or free-form model output', async () => {
  const {input, chat} = fixture();
  chat.mockResolvedValueOnce('Take 4 units now.');
  await expect(runPersonalChat(input)).rejects.toHaveProperty(
    'name',
    'UnsafeRecommendationError',
  );
  expect(parsePlan('{"reads":[{"kind":"writeTreatment"}]}')).toBeUndefined();
  expect(
    parsePlan('{"reads":[{"kind":"insight","name":"agp","days":100}]}'),
  ).toBeUndefined();
  expect(parsePlan('Here is some code')).toBeUndefined();
  expect(
    parsePlan(JSON.stringify({reads: Array(6).fill(range)})),
  ).toBeUndefined();
});
it('stops before sending observations when cancelled or after changing sources', async () => {
  const {input, controller, chat, data} = fixture();
  data.mockImplementationOnce(async () => {
    controller.abort();
    return {value: 1};
  });
  await expect(runPersonalChat(input)).rejects.toThrow();
  expect(chat).toHaveBeenCalledTimes(1);
  const next = fixture();
  let changed = false;
  next.data.mockImplementationOnce(async () => {
    changed = true;
    return {value: 2};
  });
  await expect(
    runPersonalChat({
      ...next.input,
      tools: {
        ...next.input.tools,
        assertCurrentSource: () => {
          if (changed) {
            throw new Error('Changed');
          }
        },
      },
    }),
  ).rejects.toThrow('Changed');
  expect(next.chat).toHaveBeenCalledTimes(1);
});

it('recalls patient-authored preferences and older relevant questions across unrelated turns', () => {
  const rows = [
    ...Array.from({length: 13}, (_, i) => 'Other topic ' + i),
    'תזכור שאני עובדת בלילה',
    'מה קרה בארוחות בוקר?',
  ].map((text, i) => ({text, at: 100 - i}));
  const selected = selectQuestions(rows, 'איזה דפוס יש בארוחות בוקר?');
  expect(selected.map(q => q.text)).toEqual([
    'Other topic 0',
    'Other topic 1',
    'Other topic 2',
    'תזכור שאני עובדת בלילה',
    'מה קרה בארוחות בוקר?',
  ]);
});

describe('personal Loop review', () => {
  const review = JSON.stringify({reads: [{kind: 'review', days: 7}]});
  it('pairs the saved profile with complete days, then checks a specific timeline', async () => {
    const {input, chat, data} = fixture();
    const read = jest.fn(async () => ({source: 'recorded', changes: []}));
    const confirmProfile = jest.fn(async () => true);
    const reply = 'The same hours showed more recorded lows.';
    const followUp = {...range, kind: 'events'};
    chat
      .mockReset()
      .mockResolvedValueOnce(review)
      .mockResolvedValueOnce(JSON.stringify({reads: [followUp]}))
      .mockResolvedValueOnce(reply);
    const result = await runPersonalChat({
      ...input,
      confirmProfile,
      tools: {
        data,
        insights: {description: 'profile', read},
      },
    });
    expect(confirmProfile).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('profile', 15, input.signal);
    expect(read.mock.invocationCallOrder[0]).toBeGreaterThan(
      confirmProfile.mock.invocationCallOrder[0]!,
    );
    expect(data.mock.calls[0][0].kind).toBe('compare');
    expect(data.mock.calls[1][0]).toEqual(followUp);
    expect(userData(chat, 2).observations).toHaveLength(3);
    expect(chat.mock.calls[1][0][0].content).toContain(
      'percentage-point differences',
    );
    expect(result.answer).toBe(reply);
  });

  it('skips profile details on refusal even if the planner requests them again', async () => {
    const {input, chat, data} = fixture();
    const read = jest.fn();
    const confirmProfile = jest.fn(async () => false);
    chat
      .mockReset()
      .mockResolvedValueOnce(review)
      .mockResolvedValueOnce(
        '{"reads":[{"kind":"insight","name":"profile","days":5}]}',
      )
      .mockResolvedValueOnce('CGM only.');
    await runPersonalChat({
      ...input,
      confirmProfile,
      tools: {data, insights: {description: 'profile', read}},
    });
    expect(read).not.toHaveBeenCalled();
    expect(confirmProfile).toHaveBeenCalledTimes(1);
    expect(data).toHaveBeenCalledTimes(1);
    expect(userData(chat, 2).observations[0].error).toContain('not authorized');
  });

  it('recomposes an overlong answer from original data without sending the first draft or reading twice', async () => {
    const {input, chat, data} = fixture();
    chat
      .mockResolvedValueOnce('discarded '.repeat(130))
      .mockResolvedValueOnce('One finding.');
    expect((await runPersonalChat(input)).answer).toBe('One finding.');
    expect(data).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(chat.mock.calls[2])).not.toContain('discarded');
    expect(userData(chat, 2)).toEqual(userData(chat, 1));
  });
  it.each([
    'I would recommend reducing your evening basal.',
    'הייתי ממליץ להוריד ביחס אינסולין סוכר מהערב.',
    'כדאי להעלות את יחס הפחמימות.',
  ])('rejects directional setting changes with no amount', async answer => {
    const {input, chat} = fixture();
    chat.mockResolvedValueOnce(answer);
    await expect(runPersonalChat(input)).rejects.toHaveProperty(
      'name',
      'UnsafeRecommendationError',
    );
  });
  it('permits recorded past settings and rejects invalid review requests', async () => {
    const {input, chat} = fixture();
    const fact = 'The recorded basal changed from 0.8 to 0.7 U/h yesterday.';
    chat.mockResolvedValueOnce(fact);
    expect((await runPersonalChat(input)).answer).toBe(fact);
    expect(parsePlan('{"reads":[{"kind":"review","days":0}]}')).toBeUndefined();
    expect(
      parsePlan('{"reads":[{"kind":"review","days":31}]}'),
    ).toBeUndefined();
  });
});
