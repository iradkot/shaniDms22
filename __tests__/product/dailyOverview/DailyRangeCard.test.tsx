import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Animated, Text, View} from 'react-native';
import {Circle} from 'react-native-svg';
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

it('resizes only the chart, resuming interrupted and uncached transitions from the drawn frame', () => {
  const motion = {current: undefined};
  const stop = jest.fn();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop,
    reset: jest.fn(),
  });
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
  const advance = (index: number, fraction: number) =>
    act(() =>
      (timing.mock.calls[index]![0] as Animated.Value).setValue(fraction),
    );
  const ring = () =>
    tree.root
      .findByType(GlucoseRangeRing)
      .props.bands.map((band: {percent: number}) => band.percent);
  try {
    act(() => {
      tree = renderer.create(view(100));
    });
    expect(timing).not.toHaveBeenCalled();
    act(() => tree.update(view(40)));
    expect(timing.mock.calls[0]![1]).toMatchObject({duration: 500, toValue: 1});
    expect(rendered(tree)).toContain('40%');
    advance(0, 0.5);
    expect(ring()).toEqual([0, 70, 30]);
    act(() => tree.update(view(40)));
    expect(timing).toHaveBeenCalledTimes(1);
    act(() => tree.update(view(90)));
    expect(stop).toHaveBeenCalledTimes(1);
    advance(0, 1);
    expect(ring()).toEqual([0, 70, 30]);
    advance(1, 0.5);
    expect(ring()).toEqual([0, 80, 20]);
    act(() => tree.update(<View />));
    act(() => tree.update(view(60, 'bar')));
    const widths = () =>
      tree.root
        .findAllByType(View)
        .filter(
          node =>
            node.props.style?.backgroundColor && node.props.style.flex > 1,
        )
        .map(node => node.props.style.flex);
    expect(widths()).toEqual([80, 20]);
    advance(2, 0.5);
    expect(widths()).toEqual([70, 30]);
    advance(2, 1);
    expect(widths()).toEqual([60, 40]);
    expect(rendered(tree)).toContain('60%');
  } finally {
    act(() => tree.unmount());
    timing.mockRestore();
  }
});
