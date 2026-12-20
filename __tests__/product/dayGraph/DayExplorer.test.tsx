import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Pressable, Text} from 'react-native';
import {withTheme} from '../../mocks/withTheme';
import {DayGraphModuleView} from 'app/product/dayGraph/DayGraphModuleView';
import type {DayGraphPeriod, DayGraphSnapshot} from 'app/modules/dayGraph';
import {
  at,
  frame,
  hour,
  scale,
  unscale,
} from 'app/product/dayGraph/explorer/timeline';

const today = new Date(2026, 1, 5).getTime();
const now = today + 2 * hour;
const yesterday = today - 24 * hour;
const reading = now - 12 * hour;
function fixture({dayStartMs}: DayGraphPeriod): DayGraphSnapshot {
  const history = dayStartMs === yesterday;
  return {
    freshness: {kind: 'fresh', fetchedAtMs: now},
    glucoseSamples: history
      ? [
          {
            identity: {sourceId: 's', recordId: '1'},
            timestampMs: reading,
            valueMgDl: 125,
          },
        ]
      : [],
    timelineItems: history
      ? [
          {
            identity: {sourceId: 's', recordId: '2'},
            kind: 'external-carb',
            sourceLabel: 'source',
            title: 'Lunch',
            timestampMs: reading,
            carbohydratesGrams: 32,
          },
        ]
      : [],
    insulinEvents: history
      ? [{kind: 'bolus', units: 2.3, timestampMs: reading - hour}]
      : [],
    activeLoadSamples: history
      ? [
          {
            timestampMs: reading,
            iobUnits: -0.25,
            bolusIobUnits: 0.5,
            basalIobUnits: -0.75,
            cobGrams: 17,
          },
        ]
      : [],
  };
}
it('renders rolling history across an empty live day and keeps the cursor across tab changes', async () => {
  const loadDayGraph = jest.fn(async (period: DayGraphPeriod) =>
    fixture(period),
  );
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      withTheme(
        <DayGraphModuleView
          locale="he"
          now={() => now}
          dataSource={{loadDayGraph}}
        />,
      ),
    );
  });
  const press = (id: string) =>
    act(() => {
      tree.root
        .findAllByType(Pressable)
        .find(n => n.props.testID === 'explorer-' + id)!
        .props.onPress();
    });
  const text = () =>
    tree.root
      .findAllByType(Text)
      .map(n => n.props.children)
      .flat()
      .join(' ');
  expect(loadDayGraph).toHaveBeenCalledWith({
    dayStartMs: yesterday,
    dayEndMs: today,
  });
  expect(text()).toContain('Lunch');
  press('active');
  expect(text()).toContain('-0.25');
  expect(text()).toContain('17.0');
  expect(text()).toContain('-0.75');
  press('settings');
  press('combined');
  press('lens');
  press('events');
  press('previous');
  expect(text()).toContain('2.3 U');
  press('now');
  press('active');
  expect(text()).not.toContain('-0.25');
  press('range-6');
  expect(
    tree.root.findByProps({testID: 'explorer-range-6'}).props.accessibilityState
      .selected,
  ).toBe(true);
  act(() => tree.unmount());
});
it('keeps the lens invertible, clamps both edges and never borrows a future load', () => {
  for (const x of [0, 0.25, 0.4, 0.5, 0.6, 0.99, 1])
    {expect(unscale(scale(x, true), true)).toBeCloseTo(x);}
  expect(frame(0, 6 * hour, 48 * hour, 24 * hour).end).toBe(30 * hour);
  expect(frame(60 * hour, 6 * hour, 48 * hour, 24 * hour).end).toBe(48 * hour);
  expect(at([{x: now}], now - 1)).toBeUndefined();
  expect(at([{x: now}], now + hour)).toBeUndefined();
});
