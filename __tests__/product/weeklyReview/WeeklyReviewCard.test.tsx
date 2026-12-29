import React from 'react';
import {Pressable, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {buildWeeklyReview} from 'app/modules/weeklyReview';
import {
  WeeklyReviewCard,
  type WeeklyReviewCardProps,
} from 'app/product/weeklyReview';

const samples = Array.from({length: 14 * 288}, (_, index) => {
  const at = new Date(2026, 6, 16, 0, index * 5);
  const afternoonHigh = index >= 7 * 288 && at.getHours() === 14;
  const nightLow = index < 7 * 288 && at.getHours() === 2;
  return {
    timestampMs: at.getTime(),
    valueMgDl: afternoonHigh ? 210 : nightLow ? 60 : 120,
  };
});
const review = (readings = samples) =>
  buildWeeklyReview({
    nowMs: new Date(2026, 6, 30, 10).getTime(),
    samples: readings,
    expectedSampleIntervalMs: 300_000,
    thresholds: {
      veryLowMaxMgDl: 54,
      targetMinMgDl: 70,
      targetMaxMgDl: 180,
      highMaxMgDl: 250,
    },
  });

describe('WeeklyReviewCard', () => {
  let tree: renderer.ReactTestRenderer;
  const mount = (props: WeeklyReviewCardProps) => {
    act(() => {
      tree = renderer.create(<WeeklyReviewCard {...props} />);
    });
    return tree.root
      .findAllByType(Text)
      .map(node => [node.props.children].flat(Infinity).join(''))
      .join('\n')
      .replace(/[\u2066\u2069]/g, '');
  };
  const ask = () =>
    tree.root
      .findAllByType(Pressable)
      .find(node => node.props.testID === 'weekly-review-ask');
  afterEach(() => act(() => tree.unmount()));

  it('shows one improvement and one observation with their evidence', () => {
    const text = mount({locale: 'en', review: review()});
    expect(text).toContain('Less time low at night');
    expect(text).toContain('Time below 70 mg/dL went from 16.7% to 0%.');
    expect(text).toContain('Time spent high in the afternoons');
    expect(text).toContain(
      '16.7% of readings were above 180 mg/dL, seen on 7 of 7 days.',
    );
    expect(text).toContain('Last 7 days: 7/7 days, 100% coverage');
    expect(ask()).toBeUndefined();
  });

  it('hands chat an editable Hebrew question about the observed hours', () => {
    const onAskChat = jest.fn();
    const onOpenChat = jest.fn();
    mount({locale: 'he', review: review(), onAskChat, onOpenChat});
    act(() => ask()!.props.onPress());
    expect(onAskChat).toHaveBeenCalledWith(
      expect.stringContaining('12:00–18:00'),
    );
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  it('only opens chat when the host cannot prefill a question', () => {
    const onOpenChat = jest.fn();
    const text = mount({locale: 'en', review: review(), onOpenChat});
    expect(text).toContain('Open chat');
    act(() => ask()!.props.onPress());
    expect(onOpenChat).toHaveBeenCalledTimes(1);
  });

  it('states what is missing instead of guessing', () => {
    const text = mount({locale: 'en', review: review(samples.slice(3000))});
    expect(text).toContain('Not enough data for a weekly review yet');
    expect(text).toContain('at least 70% sensor coverage');
  });
});
