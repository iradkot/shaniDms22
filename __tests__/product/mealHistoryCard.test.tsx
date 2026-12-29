import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {DayGraphDataSource} from '../../src/modules/dayGraph';
import type {ComparableMealFacts} from '../../src/modules/eventOutcomes';
import {
  MealHistoryCard,
  MealInProgressCard,
} from '../../src/product/meals/MealHistoryCard';

const minute = 60_000;
const day = 24 * 60 * minute;
const start = new Date(2026, 5, 1, 12).getTime();

const createSource = (): DayGraphDataSource => ({
  loadDayGraph: jest.fn(async period => {
    const mealStartMs = period.dayStartMs + 45 * minute;
    return {
      glucoseSamples: Array.from({length: 46}, (_, index) => ({
        identity: {sourceId: 'ns', recordId: `bg-${index}`},
        timestampMs: period.dayStartMs + index * 5 * minute,
        valueMgDl: index < 10 ? 100 : index < 24 ? 160 : 120,
      })),
      timelineItems: [],
      insulinEvents: [
        {
          kind: 'bolus' as const,
          timestampMs: mealStartMs - 12 * minute,
          units: 4,
        },
      ],
      freshness: {kind: 'fresh' as const, fetchedAtMs: start},
    };
  }),
});

const meals = (count: number): readonly ComparableMealFacts[] =>
  Array.from({length: count}, (_, index) => ({
    id: `meal-${index}`,
    mealStartMs: start - (index + 1) * day,
    name: 'Pasta',
    tags: [],
    carbohydratesGrams: 60,
  }));

const render = async (
  source: DayGraphDataSource,
  count: number,
  locale: 'en' | 'he' = 'en',
) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <MealHistoryCard
        cacheOwner={source}
        dataSource={source}
        locale={locale}
        matchedByName
        meals={meals(count)}
        nowMs={start}
      />,
    );
  });
  await act(async () => {
    await new Promise<void>(resolve => setImmediate(() => resolve()));
  });
  return tree;
};

const textOf = (tree: TestRenderer.ReactTestRenderer): string =>
  tree.root
    .findAllByType('Text' as never)
    .map(node => [node.props.children].flat().join(''))
    .join('\n');

describe('MealHistoryCard', () => {
  it('shows rows, a summary and descriptive timing without a tap', async () => {
    const tree = await render(createSource(), 6);
    const text = textOf(tree);
    expect(text).toContain('6 meals on 6 dates');
    expect(text).toContain('Bolus recorded 12 min before Meal Start');
    expect(text).toContain('6 meals, 6 dates');
    expect(text).toContain('Show all 6 meals');
    expect(text).not.toMatch(/should|bolus earlier/i);
    act(() => tree.unmount());
  });

  it('shows rows only under three meals', async () => {
    const tree = await render(createSource(), 2);
    const text = textOf(tree);
    expect(text).toContain('2 comparable meals so far');
    expect(text).toContain('Not enough data yet. Each group needs 5 meals');
    expect(
      tree.root.findAllByProps({testID: 'meal-history-summary'}),
    ).toHaveLength(0);
    act(() => tree.unmount());
  });

  it('says so when nothing matches, in Hebrew too', async () => {
    const tree = await render(createSource(), 0, 'he');
    expect(textOf(tree)).toContain('אין עדיין מספיק נתונים');
    act(() => tree.unmount());
  });

  it('reuses loaded outcomes when the card opens again', async () => {
    const source = createSource();
    const first = await render(source, 3);
    act(() => first.unmount());
    const second = await render(source, 3);
    expect(source.loadDayGraph).toHaveBeenCalledTimes(3);
    act(() => second.unmount());
  });

  it('reports a failed load instead of an empty history', async () => {
    const tree = await render(
      {
        loadDayGraph: async () => {
          throw new Error('offline');
        },
      },
      2,
    );
    expect(textOf(tree)).toContain('could not be loaded');
    act(() => tree.unmount());
  });

  it('shows an open meal as in progress, without a peak', () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <MealInProgressCard locale="en" windowEndLabel="21:40" />,
      );
    });
    expect(textOf(tree)).toContain('Still in progress');
    act(() => tree.unmount());
  });
});
