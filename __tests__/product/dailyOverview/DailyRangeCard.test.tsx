import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Animated, Text, View} from 'react-native';
import {Circle, Line} from 'react-native-svg';
import * as Reanimated from 'react-native-reanimated';
import {
  rangeArc,
  rangeEdges,
  RING_RADIUS,
} from 'app/product/ui/glucoseRangeGeometry';
import {RANGE_DURATION_MS} from 'app/product/dailyOverview/dailyRangeMotion';
import {buildDailyOverview, getLocalDayPeriod} from 'app/modules/dailyOverview';
import {
  buildTrendsRangeSummary,
  compactGlucoseRanges,
} from 'app/modules/trends';
import {DailyRangeMotionContext} from 'app/product/dailyOverview/DailyRangeGraphic';
import {DailyRangeCard} from 'app/product/dailyOverview/DailyRangeCard';
import {GlucoseRangeRing} from 'app/product/ui/GlucoseRangeRing';
import {TrendsRangeCard} from 'app/product/trends/TrendsOverviewCards';

const period = getLocalDayPeriod(new Date(2026, 11, 13).getTime());
const thresholds = {
  veryLowMaxMgDl: 50,
  targetMinMgDl: 75,
  targetMaxMgDl: 145,
  highMaxMgDl: 220,
};
const minute = 60_000;
// Five readings each have a different duration, all classified with custom cutoffs.
const glucoseSamples = [49, 50, 145, 220, 221].map((valueMgDl, index) => ({
  timestampMs: period.startMs + [0, 1, 3, 8, 11][index]! * minute,
  valueMgDl,
}));
const observed = {...period, endMs: period.startMs + 15 * minute};
const input = {thresholds, expectedSampleIntervalMs: 5 * minute};
const overview = buildDailyOverview({
  ...input,
  period,
  asOfMs: observed.endMs,
  source: {
    glucoseSamples,
    glucoseFreshness: {kind: 'fresh', fetchedAtMs: observed.endMs},
    insulinSummary: {quality: 'unavailable'},
  },
});

const rendered = (tree: renderer.ReactTestRenderer) =>
  tree.root
    .findAllByType(Text)
    .map(text => React.Children.toArray(text.props.children).join(''));

it('shares cutoffs and ring rendering without changing time versus reading weights', () => {
  const {ranges} = buildTrendsRangeSummary({
    ...input,
    period: observed,
    samples: glucoseSamples,
  });
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <DailyRangeCard overview={overview} locale="he" rangeStyle="ring" />,
    );
  });
  const ring = () => tree.root.findByType(GlucoseRangeRing);
  expect(ring().props.bands).toMatchObject([
    {label: 'low', percent: 20},
    {label: 'target', percent: 33.33},
    {label: 'high', percent: 46.67},
  ]);
  expect(rendered(tree)).toEqual(
    expect.arrayContaining(['75–145 mg/dL', '20%', '33.33%', '46.67%']),
  );
  act(() => {
    tree.root
      .findByProps({testID: 'daily-overview-range-details'})
      .props.onPress();
  });
  const labels = ['<50', '50–<75', '75–145', '>145–220', '>220'];
  expect(rendered(tree)).toEqual(
    expect.arrayContaining([...labels, '6.67%', '13.33%', '26.67%']),
  );
  act(() => {
    tree.root.findByProps({testID: 'daily-overview-close'}).props.onPress();
  });
  expect(rendered(tree)).not.toContain('<50');
  act(() => {
    tree.update(
      <TrendsRangeCard ranges={ranges!} thresholds={thresholds} locale="en" />,
    );
  });
  expect(rendered(tree)).toEqual(expect.arrayContaining(labels));
  expect(
    ring().props.bands.map((band: {percent: number}) => band.percent),
  ).toEqual([20, 20, 20, 20, 20]);
  expect(compactGlucoseRanges(ranges!)).toEqual({
    lowPercent: 40,
    targetPercent: 20,
    highPercent: 40,
  });
  act(() => tree.unmount());
});

it('keeps a tiny slice visible and leaves a full ring unbroken', () => {
  const ring = (low: number) => (
    <GlucoseRangeRing
      size={130}
      separated
      bands={[
        {label: 'low', percent: low, color: 'red'},
        {label: 'target', percent: 100 - low, color: 'green'},
      ]}
    />
  );
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(ring(0.01));
  });
  const circles = () => tree.root.findAllByType(Circle);
  expect(circles()).toHaveLength(2);
  expect(parseFloat(circles()[0]!.props.strokeDasharray)).toBeGreaterThan(0);
  act(() => tree.update(ring(0)));
  expect(circles()).toHaveLength(1);
  const {r, strokeDasharray} = circles()[0]!.props;
  expect(parseFloat(strokeDasharray)).toBeCloseTo(2 * Math.PI * r);
  act(() => tree.unmount());
});

it('keeps boundaries ordered and closes gaps continuously as a band disappears', () => {
  const full = 2 * Math.PI * RING_RADIUS;
  expect(rangeEdges([0, 0, 0])).toEqual([0, 0, 0, 0]);
  expect(rangeEdges([20, 50, 30])).toEqual([0, 0.2, 0.7, 1]);
  const tiny = rangeEdges([0, 99.999, 0.001]);
  expect(rangeArc(tiny, 0, true).strokeOpacity).toBe(0);
  expect(rangeArc(tiny, 1, true).strokeDasharray[0]).toBeCloseTo(full, 1);
  expect(rangeArc(tiny, 2, true).strokeDasharray[0]).toBeGreaterThan(0);
});

afterEach(() => jest.restoreAllMocks());

it('uses a single native timeline, preserves the live frame on interruption and skips identical refreshes', () => {
  const motion = {current: undefined};
  const frame = {value: [0, 0, 1, 1]};
  const shared = jest
    .spyOn(Reanimated, 'useSharedValue')
    .mockReturnValue(frame as Reanimated.SharedValue<unknown>);
  const timing = jest.spyOn(Reanimated, 'withTiming');
  const props = jest.spyOn(Reanimated, 'useAnimatedProps');
  const cancel = jest.spyOn(Reanimated, 'cancelAnimation');
  const jsTiming = jest.spyOn(Animated, 'timing');
  const view = (targetPercent: number, rangeStyle: 'ring' | 'bar' = 'ring') => (
    <DailyRangeMotionContext.Provider value={motion}>
      <DailyRangeCard
        locale="he"
        rangeStyle={rangeStyle}
        overview={{
          ...overview,
          ranges: {
            veryLowPercent: 0,
            lowPercent: 0,
            targetPercent,
            highPercent: 100 - targetPercent,
            veryHighPercent: 0,
          },
        }}
      />
    </DailyRangeMotionContext.Provider>
  );
  let tree!: renderer.ReactTestRenderer;

  act(() => {
    tree = renderer.create(view(100));
  });
  expect(timing).not.toHaveBeenCalled();
  const arcs = tree.root.findAllByType(Circle);
  expect(arcs).toHaveLength(3);
  act(() => tree.update(view(40)));
  expect(timing).toHaveBeenCalledWith([0, 0, 0.4, 1], {
    duration: RANGE_DURATION_MS,
  });
  expect(rendered(tree)).toContain('40%');
  // Drive the captured animated props directly, without a React render.
  frame.value = [0, 0, 0.7, 1];
  expect(props.mock.calls[1]![0]()).toEqual(rangeArc(frame.value, 1, true));
  act(() => tree.update(view(40)));
  expect(timing).toHaveBeenCalledTimes(1);
  expect(frame.value).toEqual([0, 0, 0.7, 1]);
  act(() => tree.update(view(90)));
  expect(cancel).toHaveBeenCalledWith(frame);
  expect(timing).toHaveBeenCalledTimes(2);
  expect(timing).toHaveBeenLastCalledWith([0, 0, 0.9, 1], expect.anything());
  expect(tree.root.findAllByType(Circle)[1]).toBe(arcs[1]);
  expect(props).toHaveBeenCalledTimes(3);
  frame.value = [0, 0, 0.8, 1];
  act(() => tree.update(<View />));
  expect(motion.current).toEqual([0, 0, 0.8, 1]);
  shared.mockRestore();
  act(() => tree.update(view(60, 'bar')));
  const lines = tree.root.findAllByType(Line);
  expect(lines[1]!.props.animatedProps).toEqual({x1: 0, x2: 80});
  expect(lines[2]!.props.animatedProps).toEqual({x1: 80, x2: 100});
  expect(timing).toHaveBeenLastCalledWith([0, 0, 0.6, 1], expect.anything());
  expect(rendered(tree)).toContain('60%');
  expect(jsTiming).not.toHaveBeenCalled();
  act(() => tree.unmount());
});
