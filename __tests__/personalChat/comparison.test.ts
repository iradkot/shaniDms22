import {createRecommendationMemoryStore} from '../../src/services/aiRecommendations/recommendationMemory';
import {
  chatComparison,
  sanitizeComparison,
} from '../../src/services/personalChat/comparison';
import {createChatComparison} from '../../src/services/personalChat/dataComparison';

const read = {
  kind: 'compare' as const,
  startDate: '2023-12-29',
  endDate: '2024-01-01',
};
const chart = {
  targetMin: 80,
  targetMax: 165,
  current: {
    startDate: read.startDate,
    endDate: read.endDate,
    below70: 2.08,
    below54: 0.69,
    inTarget: 97.22,
  },
  previous: {
    startDate: '2023-12-25',
    endDate: '2023-12-28',
    below70: 0,
    below54: 0,
    inTarget: 100,
  },
  window: {hours: '18:00–22:00', current: 12.5, previous: 0},
};

function fixture() {
  const midnight = (day: number) => +new Date(2023, 11, day);
  const compare = createChatComparison(
    {startMs: midnight(29), endMs: midnight(33)},
    {
      veryLowMaxMgDl: 55,
      targetMinMgDl: 80,
      targetMaxMgDl: 165,
      highMaxMgDl: 225,
    },
  );
  for (let day = 25; day <= 32; day++) {
    const startMs = midnight(day);
    const samples = Array.from({length: 288}, (_, i) => {
      // 30 min below 70 (including 10 min below 54), then 10 min below
      // the personal range but above 70, on each of four evenings.
      const offset = i - 18 * 12;
      const valueMgDl =
        day < 29 || offset < 0
          ? 100
          : offset < 2
          ? 49
          : offset < 6
          ? 62
          : offset < 8
          ? 75
          : 100;
      return {timestampMs: startMs + i * 300_000, valueMgDl};
    });
    compare.addDay({startMs, endMs: midnight(day + 1)}, samples, []);
  }
  return compare.finish();
}

const source = fixture();
const whole = source.windows[0]!;
const evening = source.windows.find(w => w.localHours === chart.window.hours)!;

it('compares the same hours and the entire periods separately, with custom targets and zeroes', () => {
  expect(chatComparison(read, {...source, windows: [evening, whole]})).toEqual(
    chart,
  );
  expect(chatComparison(read, {...source, windows: [whole]})).toEqual({
    ...chart,
    window: undefined,
  });
});

it('requires a matched local result with sufficient coverage on both sides', () => {
  expect(chatComparison({...read, kind: 'summary'}, source)).toBeUndefined();
  for (const changes of [
    {source: 'api'},
    {current: source.previous},
    {windows: [evening]},
    {windows: [{...whole, previous: {...whole.previous, quality: 'sparse'}}]},
    {windows: [{...whole, current: {...whole.current, coveragePercent: 47}}]},
    {windows: [{...whole, changePercentagePoints: undefined}]},
    {
      windows: [
        {
          ...whole,
          changePercentagePoints: {
            ...whole.changePercentagePoints,
            below70: -5,
          },
        },
      ],
    },
  ]) {
    expect(chatComparison(read, {...source, ...changes})).toBeUndefined();
  }
});

it('omits a time band without a reliable baseline even when the full periods are comparable', () => {
  for (const changes of [
    {previous: {...evening.previous, quality: 'short'}},
    {changePercentagePoints: undefined},
    {localHours: '00:00–24:00'},
    {localHours: '99:00–26:00'},
  ]) {
    const result = chatComparison(read, {
      ...source,
      windows: [whole, {...evening, ...changes}],
    });
    expect(result?.current).toEqual(chart.current);
    expect(result).not.toHaveProperty('window');
  }
});

it('rejects bad dates, unmatched periods and invalid measurements in saved charts', () => {
  for (const changes of [
    {targetMin: chart.targetMax},
    {targetMax: Infinity},
    {targetMin: -1},
    {current: {...chart.current, startDate: '2023-02-30'}},
    {current: {...chart.current, endDate: '2024-01-02'}},
    {previous: {...chart.previous, endDate: read.startDate}},
    {previous: {...chart.previous, below70: 101}},
    {current: {...chart.current, below54: 3}},
    {current: {...chart.current, inTarget: '62'}},
    {current: {...chart.current, below70: NaN}},
  ]) {
    expect(sanitizeComparison({...chart, ...changes})).toBeUndefined();
  }
});

it('persists only whitelisted assistant chart fields and preserves old history', async () => {
  let serialized = '';
  const storage = {
    getItem: async () => serialized || null,
    setItem: async (_key: string, value: string) => {
      serialized = value;
    },
  };
  const store = () =>
    createRecommendationMemoryStore({storage, scopeId: 'workspace-a'});
  const comparison = {
    ...chart,
    raw: 'redacted',
    current: {...chart.current, notes: 'redacted'},
    window: {...chart.window, metadata: 'redacted'},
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
          {role: 'assistant', content: 'Earlier answer'},
          {role: 'user', content: 'Compare', comparison},
          {
            role: 'assistant',
            content: 'Answer',
            comparison,
            checks: ['Nightscout'],
          },
        ],
      },
    ],
  }));
  expect(serialized).not.toContain('redacted');
  expect((await store().read()).conversations[0]?.messages).toEqual([
    {role: 'assistant', content: 'Earlier answer'},
    {role: 'user', content: 'Compare'},
    {
      role: 'assistant',
      content: 'Answer',
      comparison: chart,
      checks: ['Nightscout'],
    },
  ]);
});
