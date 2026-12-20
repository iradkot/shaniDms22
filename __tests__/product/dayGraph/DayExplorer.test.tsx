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
  scrub,
  unscale,
} from 'app/product/dayGraph/explorer/timeline';

import {fallingTrend} from 'app/product/dayGraph/explorer/outlook';
import {Surface} from 'app/product/dayGraph/explorer/Surface';
import {ChartTouchSurface} from 'app/components/charts/interaction/ChartTouchSurface';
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
  expect(text()).toContain('עכשיו');
  expect(tree.root.findAllByProps({testID: 'day-graph-timeline'})).toHaveLength(
    0,
  );
  press('previous');
  press('active');
  expect(text()).toContain('-0.25');
  expect(text()).toContain('17.0');
  expect(text()).toContain('-0.75');
  expect(text()).toContain('Lunch');
  expect(text()).toContain('2.3 U');
  expect(text()).toContain('32 g');
  expect(tree.root.findByProps({testID: 'explorer-highlight-1'})).toBeTruthy();
  press('related-0');
  expect(
    tree.root.findByProps({testID: 'explorer-card-1'}).props.accessibilityState
      .selected,
  ).toBe(true);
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
  for (const x of [0, 0.25, 0.4, 0.5, 0.6, 0.99, 1]) {
    expect(unscale(scale(x, true), true)).toBeCloseTo(x);
  }
  expect(frame(0, 6 * hour, 48 * hour, 24 * hour).end).toBe(30 * hour);
  expect(frame(60 * hour, 6 * hour, 48 * hour, 24 * hour).end).toBe(48 * hour);
  expect(at([{x: now}], now - 1)).toBeUndefined();
  expect(at([{x: now}], now + hour)).toBeUndefined();
});
it('scrubs to now even when the window cannot move', () => {
  const full = frame(now, 24 * hour, now, 24 * hour);
  expect(scrub(full, 12 * hour, now, 24 * hour).cursor).toBe(now);
  expect(scrub(full, -12 * hour, now, 24 * hour).cursor).toBe(now - 24 * hour);
});
it.each([false, true])(
  'keeps a contact after vertical scroll and resumes horizontal movement (rail=%s)',
  rail => {
    const onChange = jest.fn(),
      onTap = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <Surface
          rail={rail}
          width={360}
          height={334}
          window={frame(now - hour, 6 * hour, now, 24 * hour)}
          showFuture={false}
          limit={now}
          history={24 * hour}
          lens={false}
          onChange={onChange}
          onTap={onTap}>
          {null}
        </Surface>,
      );
    });
    const handlers = tree.root.findByType(ChartTouchSurface).props;
    const point = (locationX: number, locationY: number) => ({
      nativeEvent: {locationX, locationY},
    });
    handlers.onTouchStart(point(160, 25));
    handlers.onTouchMove(point(161, 90));
    expect(onChange).not.toHaveBeenCalled();
    handlers.onTouchMove(point(130, 100));
    handlers.onTouchMove(point(120, 120));
    handlers.onTouchEnd();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onTap).not.toHaveBeenCalled();
    act(() => tree.unmount());
  },
);
it('projects a recent decline only after the latest relevant entry and skips missing, rising or stale samples', () => {
  const points = [4, 3, 2].map((y, i) => ({x: now - ((2 - i) * hour) / 12, y}));
  const result = fallingTrend(points, [], 'carb', now);
  expect(result).toHaveLength(6);
  expect(result[0]?.y).toBe(1);
  expect(result[5]).toEqual({x: now + hour / 2, y: 0});
  expect(
    fallingTrend(
      points,
      [{kind: 'carb', time: now - 1, value: 15, label: 'meal'}],
      'carb',
      now,
    ),
  ).toEqual([]);
  expect(fallingTrend(points, [], 'bolus', now + hour)).toEqual([]);
  expect(fallingTrend(points.slice(1), [], 'carb', now)).toEqual([]);
  expect(
    fallingTrend(
      points.map((p, i) => ({...p, y: i})),
      [],
      'bolus',
      now,
    ),
  ).toEqual([]);
});
