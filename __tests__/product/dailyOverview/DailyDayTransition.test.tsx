import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, Animated, Text} from 'react-native';
import {
  DailyDayTransition,
  useDailyMotionEnabled,
} from 'app/product/dailyOverview/DailyDayTransition';
import {DailyCardPlaceholder} from 'app/product/dailyOverview/DailyCardPlaceholder';

afterEach(() => jest.restoreAllMocks());

function DateLabel({
  day,
  locale,
  label,
}: {
  day: number;
  locale: 'he' | 'en';
  label: string;
}) {
  const enabled = useDailyMotionEnabled();
  return (
    <DailyDayTransition locale={locale} dayStartMs={day} enabled={enabled}>
      <Text>{label}</Text>
    </DailyDayTransition>
  );
}

it.each(['he', 'en'] as const)(
  'animates only a change of day, in the %s reading direction',
  async locale => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    const start = jest.fn();
    const stop = jest.fn();
    jest
      .spyOn(Animated, 'timing')
      .mockReturnValue({start, stop, reset: jest.fn()});
    const setOffset = jest.spyOn(Animated.Value.prototype, 'setValue');
    const view = (day: number, label: string) => (
      <DateLabel day={day} locale={locale} label={label} />
    );
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(view(2, 'summary'));
    });
    expect(start).not.toHaveBeenCalled();
    act(() => tree.update(view(1, 'cached')));
    expect(setOffset).toHaveBeenLastCalledWith(locale === 'he' ? 1 : -1);
    const sameDay = tree.root.findByType(Text);
    act(() => tree.update(view(1, 'refreshed')));
    expect(tree.root.findByType(Text)).toBe(sameDay);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    act(() => tree.update(view(2, 'summary')));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(setOffset).toHaveBeenLastCalledWith(locale === 'he' ? -1 : 1);
    act(() => tree.unmount());
    expect(stop).toHaveBeenCalledTimes(2);
  },
);

it('honors reduced motion and never invents a number for an uncached date', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const timing = jest.spyOn(Animated, 'timing');
  const view = (day: number) => (
    <>
      <DateLabel day={day} locale="he" label="יום ראשון" />
      <DailyCardPlaceholder locale="he" id="ranges" />
      <DailyCardPlaceholder locale="he" id="glucoseWithMean" />
      <DailyCardPlaceholder locale="he" id="insulin" />
      <DailyCardPlaceholder locale="he" id="coverage" />
    </>
  );
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(view(4));
  });
  act(() => tree.update(view(3)));
  expect(timing).not.toHaveBeenCalled();
  const text = tree.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .join(' ');
  expect(text).toContain('ממוצע');
  expect(text).not.toMatch(/[0-9%]/);
  expect(
    tree.root.findByProps({testID: 'daily-overview-placeholder-insulin'}).props
      .accessibilityState.busy,
  ).toBe(true);
  act(() => tree.unmount());
});
