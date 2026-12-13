import React from 'react';
import {StyleSheet, View} from 'react-native';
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

export const dailyRangeBands = (ranges: TrendsRangeDistribution) => {
  const compact = compactGlucoseRanges(ranges);
  return summaryLabels.map(label => ({
    label,
    color: summaryColors[label],
    percent: compact[`${label}Percent`],
  }));
};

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
  readonly size?: number;
}) => {
  if (variant === 'ring') {
    return (
      <GlucoseRangeRing
        bands={dailyRangeBands(ranges)}
        size={miniature ? 38 : size}
        separated
      />
    );
  }
  if (variant === 'bar') {
    return (
      <View
        style={[styles.rangeBar, miniature && styles.miniBar]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        {dailyRangeBands(ranges).map(band =>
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
