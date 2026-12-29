import {checkFacts, checkLabel} from '../../src/services/personalChat/checks';
import {
  chatComparison,
  sanitizeComparison,
} from '../../src/services/personalChat/comparison';
import {createChatComparison} from '../../src/services/personalChat/dataComparison';
import {chatEvidence} from '../../src/services/personalChat/evidence';
import {chatSuggestions} from '../../src/services/personalChat/suggestions';

const read = {
  kind: 'compare' as const,
  startDate: '2023-12-29',
  endDate: '2024-01-01',
};

/** Four days against four, keeping only the readings a test asks for. */
function compare(keep: (hour: number) => boolean) {
  const midnight = (day: number) => +new Date(2023, 11, day);
  const comparison = createChatComparison(
    {startMs: midnight(29), endMs: midnight(33)},
    {
      veryLowMaxMgDl: 54,
      targetMinMgDl: 70,
      targetMaxMgDl: 180,
      highMaxMgDl: 250,
    },
  );
  for (let day = 25; day <= 32; day++) {
    const startMs = midnight(day);
    const samples = Array.from({length: 288}, (_, i) => ({
      timestampMs: startMs + i * 300_000,
      valueMgDl: day >= 29 && i >= 264 && i < 270 ? 62 : 110,
    })).filter((_, i) => keep(i / 12));
    comparison.addDay({startMs, endMs: midnight(day + 1)}, samples, []);
  }
  return comparison.finish();
}

const complete = compare(() => true);
const chart = chatComparison(read, complete)!;
const hours = [
  '00:00–06:00',
  '06:00–10:00',
  '10:00–12:00',
  '12:00–16:00',
  '16:00–18:00',
  '18:00–22:00',
  '22:00–24:00',
];

it('carries every time band with both periods through sanitising', () => {
  expect(chart.windows?.map(w => w.hours)).toEqual(hours);
  expect(chart.windows?.[6]).toEqual({
    hours: '22:00–24:00',
    previous: {below70: 0, inTarget: 100},
    current: {below70: 25, inTarget: 75},
  });
  expect(sanitizeComparison(JSON.parse(JSON.stringify(chart)))).toEqual(chart);
});

it('leaves out a band without enough data instead of drawing it', () => {
  const partial = chatComparison(
    read,
    compare(hour => hour < 12 || hour >= 16),
  );
  expect(partial?.windows?.map(w => w.hours)).toEqual(
    hours.filter(h => h !== '12:00–16:00'),
  );
});

it('drops a corrupted band without relabelling the others', () => {
  const windows = chart.windows!;
  for (const bad of [
    null,
    {...windows[2], hours: '10:00–13:00'},
    {...windows[2], current: {below70: 101, inTarget: 0}},
    {...windows[2], previous: {below70: 0}},
    {...windows[2], hours: windows[6]!.hours},
  ]) {
    const result = sanitizeComparison({
      ...chart,
      windows: windows.map((w, i) => (i === 2 ? bad : w)),
    });
    const duplicate = bad?.hours === windows[6]!.hours;
    expect(result?.windows).toEqual(
      windows.filter((_, i) => i !== 2 && !(duplicate && i === 6)),
    );
    expect(result?.current).toEqual(chart.current);
  }
});

it('hides the strip below three usable bands and keeps the daily comparison', () => {
  const result = sanitizeComparison({
    ...chart,
    windows: chart.windows!.slice(0, 2),
  });
  expect(result).not.toHaveProperty('windows');
  expect(result?.current).toEqual(chart.current);
  expect(sanitizeComparison({...chart, windows: 'x'})).not.toHaveProperty(
    'windows',
  );
});

const lines = (result: unknown, he: boolean) => [
  [checkLabel(read, he), checkFacts(read, result, he)].join(' · '),
];

it('shows the days and sensor coverage behind an answer in both languages', () => {
  for (const he of [true, false]) {
    expect(chatEvidence(lines(complete, he))).toEqual({
      days: 4,
      coveragePercent: 100,
      quality: 'adequate',
    });
  }
});

it('marks a sparse read as limited even though it has no chart', () => {
  const sparse = compare(hour => hour < 8);
  expect(chatComparison(read, sparse)).toBeUndefined();
  for (const he of [true, false]) {
    const evidence = chatEvidence(lines(sparse, he));
    expect(evidence).toMatchObject({days: 4, quality: 'limited'});
    expect(evidence?.coveragePercent).toBeLessThan(70);
  }
});

it('shows no evidence for unread, unrelated or ambiguous sources', () => {
  const summary = 'Nightscout · Glucose and insulin summary · ';
  for (const checks of [
    undefined,
    ['No new data was retrieved for this answer'],
    [summary + '2026-01-01 · Unavailable'],
    ['API · Glucose and insulin summary · 2026-01-01 · CGM coverage 90%'],
    [
      summary + '2026-01-01 – 2026-01-07 · CGM coverage 90%',
      summary + '2026-02-01 – 2026-02-07 · CGM coverage 60%',
    ],
  ]) {
    expect(chatEvidence(checks)).toBeUndefined();
  }
  expect(chatEvidence([summary + '2026-01-01 · CGM unavailable'])).toEqual({
    days: 1,
    quality: 'limited',
  });
});

it('suggests questions only about a verified comparison', () => {
  const answer = {role: 'assistant', content: 'Answer'} as const;
  expect(chatSuggestions(undefined, 'he')).toEqual([]);
  expect(chatSuggestions(answer, 'he')).toEqual([]);
  expect(
    chatSuggestions({...answer, comparison: {...chart, targetMin: 900}}, 'he'),
  ).toEqual([]);
  expect(
    chatSuggestions({role: 'user', content: 'Q', comparison: chart}, 'en'),
  ).toEqual([]);
  for (const locale of ['he', 'en'] as const) {
    const suggestions = chatSuggestions({...answer, comparison: chart}, locale);
    expect(suggestions.map(s => s.id)).toEqual([
      'worstDay',
      'window',
      'loopChanges',
    ]);
    expect(suggestions[0]?.question).toContain(read.startDate);
    expect(suggestions[1]?.question).toContain('22:00');
  }
  const {window: _window, ...steady} = chart;
  expect(
    chatSuggestions(
      {
        ...answer,
        comparison: {
          ...steady,
          current: {...chart.current, below70: 0, below54: 0},
        },
      },
      'en',
    ).map(s => s.id),
  ).toEqual(['loopChanges']);
});
