import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {DayGraphDataSource} from '../../src/modules/dayGraph';
import {
  AppOwnedUriJournalMediaStore,
  InMemoryJournalLocalStore,
  createJournalEngine,
  parseNightscoutSourceId,
  parseProductUserId,
  parseWorkspaceId,
  type JournalWorkspace,
  type ParseResult,
} from '../../src/modules/journal';
import {MealsView} from '../../src/product/meals';

const minute = 60_000;
const day = 24 * 60 * minute;
const now = new Date(2026, 5, 20, 20).getTime();

const valueOf = <T,>(result: ParseResult<T>): T => {
  if (!result.ok) {
    throw new Error('Invalid fixture value.');
  }
  return result.value;
};

const openWorkspace = async (): Promise<JournalWorkspace> => {
  let next = 0;
  const opened = await createJournalEngine({
    localStore: new InMemoryJournalLocalStore(),
    mediaStore: new AppOwnedUriJournalMediaStore(),
    clock: {now: () => now},
    ids: {
      nextEntryId: kind => `${kind}-${++next}`,
      nextOperationId: () => `operation-${++next}`,
    },
  }).open({
    productUserId: valueOf(parseProductUserId('history-user')),
    workspaceId: valueOf(parseWorkspaceId('history-workspace')),
    nightscoutSourceId: valueOf(parseNightscoutSourceId('history-source')),
  });
  if (!opened.ok) {
    throw new Error(opened.error.message);
  }
  return opened.value;
};

const loopSource = (): DayGraphDataSource => ({
  loadDayGraph: jest.fn(async period => ({
    glucoseSamples: Array.from({length: 46}, (_, index) => ({
      identity: {sourceId: 'ns', recordId: `bg-${index}`},
      timestampMs: period.dayStartMs + index * 5 * minute,
      valueMgDl: index < 10 ? 100 : 150,
    })),
    // Loop writes temp basals during every meal.
    timelineItems: [60, 90, 120].map(offset => ({
      kind: 'treatment' as const,
      identity: {sourceId: 'ns', recordId: `temp-${offset}`},
      sourceLabel: 'Nightscout',
      timestampMs: period.dayStartMs + offset * minute,
      title: 'Temp Basal',
    })),
    insulinEvents: [],
    freshness: {kind: 'fresh' as const, fetchedAtMs: now},
  })),
});

const openLatestMeal = async (startedMinutesAgo: number) => {
  const workspace = await openWorkspace();
  const capture = async (name: string, mealStart: number) => {
    const result = await workspace.meals.capture({name, mealStart});
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    return result.value.id;
  };
  for (const daysAgo of [2, 5, 9]) {
    await capture('Pasta', now - daysAgo * day);
  }
  await capture('Rice', now - 4 * day);
  const focusedMealId = await capture(
    'Pasta',
    now - startedMinutesAgo * minute,
  );
  const source = loopSource();
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <MealsView
        focusedMealId={focusedMealId}
        locale="en"
        now={() => now}
        outcomeDataSource={source}
        workspace={workspace.meals}
      />,
    );
  });
  await act(async () => {
    await new Promise<void>(resolve => setImmediate(() => resolve()));
  });
  const has = (testID: string) =>
    tree.root.findAllByProps({testID}).length > 0;
  return {tree, source, has};
};

describe('Meal history in MealDetail', () => {
  it('shows earlier matching meals and loads no unrelated ones', async () => {
    const {tree, source, has} = await openLatestMeal(300);
    expect(has('event-outcome-card')).toBe(true);
    expect(has('meal-in-progress')).toBe(false);
    expect(has('meal-history-summary')).toBe(true);
    // The opened meal plus its three matches. Rice is never read.
    expect(source.loadDayGraph).toHaveBeenCalledTimes(4);
    act(() => tree.unmount());
  });

  it('replaces the final peak with an in-progress state for three hours', async () => {
    const {tree, source, has} = await openLatestMeal(60);
    expect(has('meal-in-progress')).toBe(true);
    expect(has('event-outcome-card')).toBe(false);
    expect(has('meal-history-summary')).toBe(true);
    expect(source.loadDayGraph).toHaveBeenCalledTimes(3);
    act(() => tree.unmount());
  });
});
