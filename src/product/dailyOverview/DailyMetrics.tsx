import React from 'react';
import {StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {DailyValueText} from './DailyValueMotion';
import type {DestinationLocale} from '../destinations';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';

interface DailyMetric {
  readonly label: string;
  /** Null reserves a slot while loading. Missing results still render an em dash. */
  readonly value: string | null;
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
          accessible={value !== null}
          accessibilityLabel={[label, value, value === '—' ? undefined : unit]
            .filter(Boolean)
            .join(' ')}
          style={[
            styles.metric,
            {width: `${100 / columns}%`},
            index % columns !== 0 && (rtl ? styles.right : styles.left),
          ]}>
          <Text style={[shared.small, styles.label]}>{label}</Text>
          <DailyValueText
            testID={testID}
            style={[
              shared.ltrText,
              styles.value,
              narrow && styles.narrow,
              value === null && styles.placeholder,
              color ? {color} : null,
            ]}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            numberOfLines={1}>
            {value ?? '\u00a0'}
          </DailyValueText>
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
  placeholder: {
    width: 44,
    backgroundColor: dailyColors.line,
    transform: [{scaleY: 0.65}],
    borderRadius: 9,
    overflow: 'hidden',
  },
});
