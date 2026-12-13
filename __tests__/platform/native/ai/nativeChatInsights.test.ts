import {formatISO} from 'date-fns';
import {assertChatWorkspace} from 'app/platform/native/ai/nativeChatData';
import {createNativeChatInsights} from 'app/platform/native/ai/nativeChatInsights';
import {runAiAnalystTool} from 'app/services/aiAnalyst/aiAnalystLocalTools';
import type {AiWorkspaceScope} from 'app/services/aiMemory/aiWorkspaceScope';

jest.mock('app/services/aiAnalyst/aiAnalystLocalTools', () => ({
  runAiAnalystTool: jest.fn(),
}));

jest.mock('app/platform/native/ai/nativeChatData', () => ({
  assertChatWorkspace: jest.fn(),
}));

jest.mock('app/api/apiRequests', () => ({
  fetchBgDataForDateRangeUncached: jest.fn(async (_start: Date, end: Date) => {
    const now = end.getTime();
    return Array.from({length: 12}, (_, index) => ({
      date: now - (12 - index) * 300000,
      sgv: index <= 1 ? 51 : 123,
    }));
  }),
}));

const tool = jest.mocked(runAiAnalystTool);
const workspace = {productUserId: 'user', workspaceId: 'workspace'} as AiWorkspaceScope;
const check = jest.fn();
const {read} = createNativeChatInsights(workspace, check);
const signal = new AbortController().signal;

beforeEach(() => {
  jest.resetAllMocks();
});

it('accepts only named, bounded historical operations and forwards the workspace', async () => {
  for (const [name, days] of [
    ['addMemoryEntry', 7],
    ['getPumpProfile', 7],
    ['constructor', 7],
    ['get_glucose_patterns', 7],
    ['compare', 0],
    ['meals', 6],
    ['patterns', 31],
    ['overnight', 3],
    ['settings', 1.5],
    ['agp', Infinity],
  ] as const) {
    await expect(read(name, days, signal)).rejects.toThrow();
  }
  expect(tool).not.toHaveBeenCalled();
  tool.mockResolvedValue({
    ok: true,
    result: {
      hourlyAverages: [{hour: 2, count: 84, avgBg: 129, id: 'secret'}],
    },
  });
  await expect(read('overnight', 7, signal)).resolves.toMatchObject({
    localHours: [{hour: 2, count: 84, avgBg: 129}],
  });
  expect(tool).toHaveBeenCalledWith(workspace, 'getGlucosePatterns', {
    daysBack: 7,
    focusTime: 'overnight',
  });
  expect(check).toHaveBeenCalledTimes(2);
  expect(assertChatWorkspace).toHaveBeenCalledTimes(2);
  expect(assertChatWorkspace).toHaveBeenCalledWith(workspace);
});

it('exposes dated change categories without IDs, summaries, settings values or arbitrary strings', async () => {
  const date = formatISO(Date.now() - 86400000);
  tool.mockResolvedValue({
    ok: true,
    result: {
      events: Array(300).fill({
        date,
        changeTypes: ['basal', 'secret'],
        id: 'secret',
        enteredBy: 'secret',
        summary: 'change basal to 3',
        changes: [{oldValue: 1.2, newValue: 2}],
      }),
    },
  });
  const result = await read('settings', 14, signal);
  expect(result).toEqual({
    note: expect.any(String),
    events: Array(20).fill({date, types: ['basal']}),
  });
  tool.mockResolvedValue({ok: true, result: {events: []}});
  await expect(read('settings', 14, signal)).rejects.toThrow();
});

it.each(['lows', 'highs'])('limits %s and drops non-numeric data and drivers', async name => {
  tool.mockResolvedValue({
    ok: true,
    result: {
      thresholdMgdl: 75,
      totalCount: 40,
      events: Array(40).fill({
        startMs: 50000,
        nadirMgdl: {secret: 2},
        peakMgdl: 'secret',
        driver: 'secret',
      }),
    },
  });
  const value = await read(name, 1, signal);
  expect(value).toEqual(
    expect.objectContaining({
      thresholdMgdl: 75,
      detectedCount: 40,
      examples: expect.objectContaining({length: 24}),
    }),
  );
  expect(JSON.stringify(value)).not.toContain('secret');
});

it('does not treat incomplete or stale meal history as valid', async () => {
  const result = {
    mealCount: 6,
    recentMeals: [{type: 'dinner', date: 'secret', carbsG: 18, name: 'secret'}],
  };
  tool.mockResolvedValue({ok: true, result: {...result, availability: {treatments: 'stale'}}});
  await expect(read('meals', 7, signal)).rejects.toThrow();
  tool.mockResolvedValue({ok: true, result: {...result, availability: {treatments: 'available'}}});
  const meals = await read('meals', 7, signal);
  expect(meals).toMatchObject({matchedCarbEntries: 6, examples: [{type: 'dinner', carbsG: 18}]});
  expect(JSON.stringify(meals)).not.toContain('secret');
});

it('compares disjoint inclusive periods, projecting only measured AGP facts', async () => {
  tool.mockResolvedValue({
    ok: true,
    result: {
      topSegments: [{current: {sampleCount: 27, medianBg: 105}}],
      insights: ['secret'],
      settingsDiffs: [{current: 'secret'}],
      dataQuality: {currentCoveragePct: 81},
      loopMode: {current: {knownCoveragePct: 60, diagnostics: 'secret'}},
    },
  });
  const agp = await read('agp', 14, signal);
  expect(agp).toMatchObject({
    quality: {currentCoveragePct: 81},
    loop: {current: {knownCoveragePct: 60}},
    segments: [{current: {sampleCount: 27, medianBg: 105}}],
  });
  expect(JSON.stringify(agp)).not.toContain('secret');
  const args = tool.mock.calls[0]![2];
  expect(Date.parse(args.period2Start) - Date.parse(args.period1End)).toBe(1);
  expect(Date.parse(args.period2End) - Date.parse(args.period1End)).toBe(14 * 86_400_000);
});

it('ignores cancelled or moved workspaces and does not expose raw failures', async () => {
  const cancel = new AbortController();
  tool.mockResolvedValue({ok: true, result: {}});
  const pending = read('compare', 3, cancel.signal);
  cancel.abort();
  await expect(pending).rejects.toThrow();
  await expect(read('compare', 3, cancel.signal)).rejects.toThrow();
  expect(tool).toHaveBeenCalledTimes(1);
  check
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw new Error('changed');
    });
  await expect(read('compare', 3, signal)).rejects.toThrow('changed');
  tool.mockResolvedValue({ok: false, error: 'secret'});
  await expect(read('compare', 3, signal)).rejects.toThrow('Historical insight unavailable.');
});

it('projects the real local CGM tools against synthetic Nightscout readings', async () => {
  const real = jest.requireActual<typeof import('app/services/aiAnalyst/aiAnalystLocalTools')>(
    'app/services/aiAnalyst/aiAnalystLocalTools',
  );
  tool.mockImplementation(real.runAiAnalystTool);
  await expect(read('patterns', 7, signal)).resolves.toMatchObject({
    sampleCount: 12,
    stats: {minBg: 51, maxBg: 123},
  });
  await expect(read('lows', 7, signal)).resolves.toMatchObject({
    detectedCount: 1,
    examples: [{nadirMgdl: 51, minutesLow: 5}],
  });
  await expect(read('compare', 7, signal)).resolves.toMatchObject({
    previous: {count: 12},
    recent: {count: 12},
  });
});
