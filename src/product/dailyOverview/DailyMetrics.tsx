import React from 'react';
import {StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import type {DestinationLocale} from '../destinations';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';

interface DailyMetric {
  readonly label: string;
  readonly value: string;
  readonly testID?: string;
  readonly color?: string;
  readonly unit?: string;
}

/** Shared strip for glucose and insulin. Keep the number and its unit together in RTL. */
export const DailyMetrics = ({
  locale,
  items,
}: {
  readonly locale: DestinationLocale;
  readonly items: readonly DailyMetric[];
}) => {
  const {width, fontScale} = useWindowDimensions();
  const rtl = locale === 'he';
  const narrow = width < 360;
  const columns = fontScale > 1.25 ? Math.min(2, items.length) : items.length;
  return (
    <View style={[styles.strip, rtl && shared.reverse]}>
      {items.map(({label, value, color, testID, unit}, index) => (
        <View
          key={label}
          accessible
          accessibilityLabel={[label, value, value === '—' ? undefined : unit]
            .filter(Boolean)
            .join(' ')}
          style={[
            styles.metric,
            {width: `${100 / columns}%`},
            index % columns !== 0 && (rtl ? styles.right : styles.left),
          ]}>
          <Text style={[shared.small, styles.label]}>{label}</Text>
          <Text
            testID={testID}
            style={[
              shared.ltrText,
              styles.value,
              narrow && styles.narrow,
              color ? {color} : null,
            ]}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            numberOfLines={1}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 12,
    alignItems: 'stretch',
  },
  metric: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 5,
    borderColor: dailyColors.line,
  },
  right: {borderRightWidth: 1},
  left: {borderLeftWidth: 1},
  label: {textAlign: 'center'},
  value: {
    fontSize: 18,
    color: dailyColors.ink,
    fontWeight: '700',
    letterSpacing: -0.45,
    maxWidth: '100%',
  },
  narrow: {fontSize: 15},
});
