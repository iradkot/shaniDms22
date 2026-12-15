import {
  MAX_CHAT_CHECK_LENGTH,
  MAX_CHAT_CHECKS,
  sanitizeChatChecks,
} from '../../src/services/personalChat/checks';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';

const summary = {
  kind: 'summary',
  startDate: '2026-12-14',
  endDate: '2026-12-14',
};
const episode = {...summary, kind: 'events'};
const privateText = 'private-fixture';
function turn(reads: unknown[], webQuery?: string) {
  const chat = jest
    .fn()
    .mockResolvedValueOnce(JSON.stringify({reads, webQuery}))
    .mockResolvedValue('Short answer.');
  const data = jest.fn();
  const read = jest.fn();
  const external = jest.fn();
  const search = jest.fn();
  const confirmSearch = jest.fn().mockResolvedValue(true);
  const confirmProfile = jest.fn().mockResolvedValue(true);
  const input: Parameters<typeof runPersonalChat>[0] = {
    tools: {data, insights: {description: 'profile', read}, external, search},
    chat,
    confirmProfile,
    confirmSearch,
    webEnabled: true,
    messages: [{role: 'user', content: privateText}],
    locale: 'en',
    signal: new AbortController().signal,
    endpoints: [
      {
        id: privateText,
        name: 'Weather',
        url: 'https://example.org/' + privateText,
      },
    ],
    patientContext: 'Preference ' + privateText,
  };
  return {
    input,
    data,
    read,
    external,
    chat,
    search,
    confirmSearch,
    confirmProfile,
  };
}

it('records selected measurements, distinguishes estimates and marks the actual follow-up without repeating reads', async () => {
  const {input, data, chat} = turn([summary]);
  const day = {
    partialDay: true,
    glucoseMgDl: {coveragePercent: 83, ranges: {targetPercent: 65}, mean: 126},
    insulin: {
      quality: 'partial',
      recordedBasalUnits: 3,
      estimatedTotalUnits: 12.25,
    },
    notes: privateText,
  };
  data
    .mockResolvedValueOnce({
      days: [day],
      thresholdsMgDl: {targetMinMgDl: 70, targetMaxMgDl: 140},
    })
    .mockResolvedValueOnce({
      days: [
        {
          loggedEventsCount: 94,
          eventsTruncated: true,
          loggedEvents: [{id: privateText}],
        },
      ],
    });
  chat.mockResolvedValueOnce(JSON.stringify({reads: [summary, episode]}));
  const out = await runPersonalChat(input);
  expect(data).toHaveBeenCalledTimes(2);
  expect(out.checks).toHaveLength(2);
  for (const piece of [
    '2026-12-14',
    'partial day',
    '70–140',
    'coverage 83%',
    '65%',
    'Estimated insulin 12.25 U',
  ]) {
    expect(out.checks[0]).toContain(piece);
  }
  expect(out.checks[1]).toMatch(
    /Follow-up.*Hourly glucose.*Logged events 94.*truncated/,
  );
  expect(out.checks.join('')).not.toContain(privateText);
  expect(out.visibleContext).toBe(out.checks.join('\n'));
  expect(out.visibleContext).not.toContain(privateText);
});

it('keeps both periods and coverage, with no raw profile settings or notes', async () => {
  const {input, data, read} = turn([
    {kind: 'insight', name: 'profile', days: 14},
    {...summary, kind: 'compare'},
  ]);
  read.mockResolvedValue({
    comparisonIncomplete: true,
    latest: {schedules: {isf: privateText}},
    changes: [{recorded: 12345}],
  });
  data.mockResolvedValue({
    previous: {startDate: '2026-12-13', endDate: '2026-12-13'},
    windows: [
      {
        current: {coveragePercent: 42, percent: {below70: 7}},
        previous: {coveragePercent: 0},
      },
    ],
  });
  const {checks} = await runPersonalChat({...input, locale: 'he'});
  expect(checks[0]).toMatch(/פרופיל.*היסטוריה חלקית/);
  expect(checks[1]).toMatch(/2026-12-14.*42%.*7%.*2026-12-13.*0%.*אין מספיק/);
  expect(checks.join('')).not.toMatch(/private-fixture|12345/);
});

it('records the approved public query, citations count and public API label, never the bodies or source ID', async () => {
  const {input, search, external} = turn(
    [{kind: 'api', id: privateText}],
    'CGM terminology',
  );
  search.mockResolvedValue({
    text: privateText,
    sources: [{title: 'Guide', url: 'https://example.org/guide'}],
  });
  external.mockResolvedValue({data: {value: privateText}, partial: true});
  const out = await runPersonalChat(input);
  expect(out.checks).toEqual([
    'Web search · CGM terminology · Sources 1',
    'API · Weather · Partial data',
  ]);
  expect(out.sources?.[0]?.title).toBe('Guide');
});

it('separates refusal, unavailable and omitted results without copying errors, unapproved words or unknown tool labels', async () => {
  const {input, data, read, search, confirmSearch, confirmProfile} = turn(
    [
      {kind: 'insight', name: 'profile', days: 7},
      summary,
      episode,
      {kind: 'insight', name: 'privatefixture', days: 6},
    ],
    'CGM terminology',
  );
  confirmSearch.mockResolvedValue(false);
  confirmProfile.mockResolvedValue(false);
  read.mockRejectedValue(new Error(privateText));
  data
    .mockRejectedValueOnce(new Error(privateText))
    .mockResolvedValueOnce({oversize: 'x'.repeat(65000)});
  const {checks} = await runPersonalChat(input);
  expect(search).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
  expect(checks).toHaveLength(5);
  expect(checks.join(' ')).toMatch(
    /No web search.*Skipped without approval.*Unavailable.*too large.*Unavailable/,
  );
  expect(checks.join(' ')).not.toMatch(/CGM terminology|private/);
});

it('explicitly records when no new data was retrieved and bounds stored check lines', async () => {
  const {input} = turn([]);
  expect((await runPersonalChat(input)).checks).toEqual([
    'No new data was retrieved for this answer',
  ]);
  expect(sanitizeChatChecks(undefined)).toEqual([]);
  expect(
    sanitizeChatChecks([
      3,
      'x\ny',
      'https://example.org/',
      'Bearer x',
      '\u202eignore',
      'x'.repeat(MAX_CHAT_CHECK_LENGTH + 1),
      '  valid  ',
    ]),
  ).toEqual(['valid']);
  expect(
    sanitizeChatChecks(Array(MAX_CHAT_CHECKS + 1).fill('test')),
  ).toHaveLength(MAX_CHAT_CHECKS);
});
