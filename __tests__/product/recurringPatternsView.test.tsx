import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {StyleSheet, Text} from 'react-native';
import type {TrendsDataSource} from 'app/modules/trends';
import {TrendsOverviewModuleView} from 'app/product/trends';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const END = Date.UTC(2026, 8, 20);
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};

const flatText = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : Array.isArray(value)
    ? value.map(flatText).join('')
    : '';
const texts = (node: renderer.ReactTestInstance): string =>
  node
    .findAllByType(Text)
    .map(text => flatText(text.props.children))
    .join('\n');

/** 03:00 lows on five days; `days` limits how much history is available. */
const source = (days: number): TrendsDataSource => ({
  loadGlucoseSamples: async period =>
    Array.from({length: (days * DAY) / (5 * MINUTE)}, (_, index) => {
      const timestampMs = period.startMs + index * 5 * MINUTE;
      const day = Math.floor((timestampMs - period.startMs) / DAY);
      const minute = (timestampMs % DAY) / MINUTE;
      return {
        timestampMs,
        valueMgDl: day < 5 && minute >= 180 && minute < 210 ? 60 : 110,
      };
    }),
});

const render = async (locale: 'en' | 'he', days: number) => {
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <TrendsOverviewModuleView
        dataSource={source(days)}
        locale={locale}
        now={() => END}
        onOpenHypoInvestigation={jest.fn()}
        thresholds={thresholds}
        timeZoneOffsetMinutes={0}
      />,
    );
  });
  return tree!;
};
const section = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByProps({testID: 'trends-recurring-patterns'})[0]!;

describe('Recurring patterns section', () => {
  it('states a recurring window with its sample size and the overview tiles', async () => {
    const tree = await render('en', 14);
    const content = texts(section(tree));
    expect(content).toContain(
      'Lows began between 00:00 and 04:00 on 5 of 14 days.',
    );
    expect(content).toContain('in 0 of 5 low episodes');
    expect(content).toContain('on 0 of 14 nights');
    expect(content).not.toMatch(/dawn|basal|dose|because/i);
    expect(texts(tree.root)).toContain('Tight range (70–140)');
    expect(texts(tree.root)).toContain('Low episodes per week\n2.5');
    act(() => tree.unmount());
  });

  it('opens the numbers behind a square and steps to the next hour', async () => {
    const tree = await render('en', 14);
    const press = (testID: string) =>
      act(() => tree.root.findByProps({testID}).props.onPress());
    press('trends-patterns-cell-0-3');
    const detail = () =>
      texts(
        tree.root.findAllByProps({testID: 'trends-patterns-cell-detail'})[0]!,
      );
    expect(detail()).toContain('Sunday, 03:00–04:00');
    expect(detail()).toContain('24 readings from 2 dates');
    press('trends-patterns-next-hour');
    expect(detail()).toContain('Sunday, 04:00–05:00');
    act(() => tree.unmount());
  });

  it('shows explicit not-enough-data states in Hebrew with an LTR time axis', async () => {
    const tree = await render('he', 4);
    const content = texts(section(tree));
    expect(content).toContain('4 מתוך 7 ימים מכוסים');
    expect(content).toContain('4 מתוך 5 לילות מלאים');
    expect(texts(tree.root)).toContain(
      'אין מספיק נתונים: נדרשים 7 ימים עם כיסוי של 70%',
    );
    const axis = tree.root.findAllByProps({
      testID: 'trends-patterns-time-axis',
    })[0]!;
    expect(StyleSheet.flatten(axis.props.style)).toMatchObject({
      direction: 'ltr',
      flexDirection: 'row',
    });
    expect(texts(axis).split('\n')[0]).toBe('00:00');
    act(() => tree.unmount());
  });
});
