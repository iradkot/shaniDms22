import {
  reorderHomeSections,
  toggleHomeSection,
  visibleHomeSections,
} from 'app/product/home/homeLayout';
import {
  DEFAULT_HOME_PREFERENCES,
  HOME_WIDGET_IDS,
  type StoredHomePreferences,
} from 'app/product/personalization/types';

const saved: StoredHomePreferences = {
  ...DEFAULT_HOME_PREFERENCES,
  widgetOrder: [
    'time-in-range',
    'chat',
    'glucose-graph',
    'daily-insulin',
    'weekly-glucose',
    'weekly-insulin',
  ],
};

it('keeps the first visible daily position even when a hidden legacy slot comes first', () => {
  const shown = ['chat', 'glucose-graph', 'daily-overview', 'weekly-glucose'];
  expect(visibleHomeSections(saved)).toEqual(shown);
  const hidden = toggleHomeSection(saved, 'daily-overview');
  expect(visibleHomeSections(hidden)).toEqual([
    'chat',
    'glucose-graph',
    'weekly-glucose',
  ]);
  expect(
    visibleHomeSections(toggleHomeSection(hidden, 'daily-overview')),
  ).toEqual(shown);
});

it('round-trips every v1 visibility combination without dropping stored slots', () => {
  let combinations: StoredHomePreferences['hiddenWidgets'][] = [[]];
  for (const id of HOME_WIDGET_IDS) {
    combinations = combinations.flatMap(keys => [keys, [...keys, id]]);
  }
  for (const hiddenWidgets of combinations) {
    const prefs = {...saved, hiddenWidgets};
    const bothHidden =
      hiddenWidgets.includes('daily-insulin') &&
      hiddenWidgets.includes('time-in-range');
    const order = visibleHomeSections(prefs).reverse();
    const next = reorderHomeSections(prefs, order);
    expect(visibleHomeSections(next)).toEqual(order);
    expect(next.hiddenWidgets).toEqual(prefs.hiddenWidgets);
    expect([...next.widgetOrder].sort()).toEqual([...HOME_WIDGET_IDS].sort());
    expect(order.filter(id => id === 'daily-overview')).toHaveLength(
      bothHidden ? 0 : 1,
    );
  }
});

it('ignores stale or duplicate reorder callbacks', () => {
  const order = visibleHomeSections(saved);
  expect(reorderHomeSections(saved, order.slice(1))).toBe(saved);
  expect(
    reorderHomeSections(saved, [...order.slice(1), 'weekly-glucose']),
  ).toBe(saved);
});
