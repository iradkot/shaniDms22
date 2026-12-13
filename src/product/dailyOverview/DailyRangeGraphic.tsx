import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {
  compactGlucoseRanges,
  type TrendsRangeDistribution,
} from '../../modules/trends';
import type {StoredDailyOverviewPreferences} from '../personalization/types';
import {GlucoseRangeRing} from '../ui/GlucoseRangeRing';
import {glucoseBands} from '../ui/glucoseRangeBands';

const colors = {
  veryLow: '#FF6C81',
  low: '#FFA4AF',
  target: '#68DFC7',
  high: '#F4C276',
  veryHigh: '#E19650',
} as const;
const summaryColors = {
  low: '#FF8398',
  target: '#52DFC5',
  high: '#FFCA6C',
} as const;
const summaryLabels = ['low', 'target', 'high'] as const;

const summaryBands = (compact: ReturnType<typeof compactGlucoseRanges>) =>
  summaryLabels.map(label => ({
    label,
    color: summaryColors[label],
    percent: compact[`${label}Percent`],
  }));

export const dailyRangeBands = (ranges: TrendsRangeDistribution) =>
  summaryBands(compactGlucoseRanges(ranges));

type Bands = ReturnType<typeof summaryBands>;
export const DailyRangeMotionContext = createContext<
  {current: Bands | undefined} | undefined
>(undefined);

// Only geometry is animated. The legend and the TIR number always use the
// selected day's actual distribution, including while a transition is running.
function useRangeBands(ranges: TrendsRangeDistribution) {
  const motion = useContext(DailyRangeMotionContext);
  const {lowPercent, targetPercent, highPercent} = compactGlucoseRanges(ranges);
  const target = useMemo(
    () => summaryBands({lowPercent, targetPercent, highPercent}),
    [lowPercent, targetPercent, highPercent],
  );
  const [frame, setFrame] = useState(() => motion?.current ?? target);
  useLayoutEffect(() => {
    if (!motion) {
      return;
    }
    const from = motion.current;
    if (!from || from.every((band, i) => band.percent === target[i]?.percent)) {
      motion.current = target;
      setFrame(target);
      return;
    }
    // One progress value keeps all boundaries in sync. A rapid second tap
    // starts at the last rendered frame, even across a loading placeholder.
    const progress = new Animated.Value(0);
    const listener = progress.addListener(({value}) => {
      const next =
        value === 1
          ? target
          : target.map((band, i) => {
              const start = from[i]?.percent ?? 0;
              return {...band, percent: start + (band.percent - start) * value};
            });
      motion.current = next;
      setFrame(next);
    });
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 500,
      useNativeDriver: false,
      isInteraction: false,
    });
    animation.start();
    return () => {
      progress.removeListener(listener);
      animation.stop();
    };
  }, [motion, target]);
  return motion?.current ? frame : target;
}

export const detailedRangeBands = (ranges: TrendsRangeDistribution) =>
  glucoseBands(ranges, colors);

export const RangeGraphic = ({
  ranges,
  variant,
  miniature = false,
  size = 152,
}: {
  readonly ranges: TrendsRangeDistribution;
  readonly variant: StoredDailyOverviewPreferences['rangeStyle'];
  readonly miniature?: boolean;
  readonly size?: number | '100%';
}) => {
  const bands = useRangeBands(ranges);
  if (variant === 'ring') {
    return (
      <GlucoseRangeRing bands={bands} size={miniature ? 38 : size} separated />
    );
  }
  if (variant === 'bar') {
    return (
      <View
        style={[styles.rangeBar, miniature && styles.miniBar]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        {bands.map(band =>
          band.percent > 0 ? (
            <View
              key={band.label}
              style={{flex: band.percent, backgroundColor: band.color}}
            />
          ) : null,
        )}
      </View>
    );
  }
  return (
    <View
      style={styles.miniList}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {summaryLabels.map(label => (
        <View key={label} style={styles.miniListRow}>
          <View style={[styles.dot, {backgroundColor: summaryColors[label]}]} />
          <View style={styles.miniLine} />
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  rangeBar: {
    flexDirection: 'row',
    height: 15,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#E6EEEB',
  },
  miniBar: {width: 48, height: 12},
  miniList: {width: 38, gap: 4},
  miniListRow: {flexDirection: 'row', alignItems: 'center', gap: 5},
  miniLine: {height: 3, backgroundColor: '#A7B7C2', flex: 1, borderRadius: 2},
  dot: {width: 8, height: 8, borderRadius: 4},
});
