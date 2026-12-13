import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {GLUCOSE_BANDS} from '../ui/glucoseRangeBands';
import {DAILY_OVERVIEW_COPY} from './copy';
import {DailyMetrics} from './DailyMetrics';
import {DailyIcon} from './DailyIcon';
import {INSULIN_ACCENT} from './DailyInsulinGraphics';
import type {DailyOverviewCard} from './DailyOverviewCards';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';

type CardProps = React.ComponentProps<typeof DailyOverviewCard>;

const glucoseHeader = {
  title: 'metrics',
  icon: 'activity',
  color: dailyColors.teal,
} as const;
const headers = {
  ranges: {title: 'ranges', icon: 'range', color: '#65E6D2'},
  insulin: {title: 'insulin', icon: 'insulin', color: INSULIN_ACCENT},
  coverage: {title: 'coverage', icon: 'coverage', color: dailyColors.teal},
  mean: glucoseHeader,
  glucose: glucoseHeader,
  glucoseWithMean: glucoseHeader,
} as const;

/** Preserve the selected layout while the incoming day has no usable data. */
export function DailyCardPlaceholder({
  id,
  locale,
  rangeStyle = 'ring',
}: Pick<CardProps, 'id' | 'locale'> & {
  readonly rangeStyle?: CardProps['rangeStyle'];
}) {
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const row = [shared.row, rtl && shared.reverse];
  const ranges = id === 'ranges';
  const coverage = id === 'coverage';
  const insulin = id === 'insulin';
  const {title, icon, color} = headers[id];
  const labels = {
    ranges:
      rangeStyle === 'list'
        ? GLUCOSE_BANDS.map(band => copy[band])
        : [copy.low, copy.target, copy.high],
    glucoseWithMean: [copy.mean, copy.minimum, copy.maximum, copy.cv],
    glucose: [copy.minimum, copy.maximum, copy.cv],
    mean: [copy.mean],
    insulin: [copy.total, copy.basal, copy.bolus],
    coverage: [],
  }[id];
  return (
    <View
      style={[
        shared.card,
        ranges && styles.ranges,
        coverage && styles.coverage,
        insulin && styles.insulin,
      ]}
      testID={`daily-overview-placeholder-${id}`}
      accessible
      accessibilityState={{busy: true}}
      accessibilityLabel={`${copy[title]}, ${copy.loading}`}>
      <View style={row}>
        <DailyIcon name={icon} color={color} locale={locale} />
        <Text
          style={[
            shared.title,
            styles.title,
            rtl && shared.rtlText,
            ranges && styles.white,
          ]}>
          {copy[title]}
        </Text>
        <View style={[styles.line, ranges && styles.darkLine]} />
      </View>
      {ranges ? (
        <View style={[...row, styles.summary]}>
          {rangeStyle === 'ring' && <View style={styles.ring} />}
          {rangeStyle === 'bar' && (
            <View style={[styles.line, styles.darkLine, styles.big]} />
          )}
          <View style={[styles.legend, rangeStyle === 'list' && styles.list]}>
            {labels.map(label => (
              <View key={label} style={[...row, styles.legendRow]}>
                <Text style={[shared.small, styles.pale]}>{label}</Text>
                <View style={[styles.line, styles.darkLine]} />
              </View>
            ))}
          </View>
        </View>
      ) : !coverage ? (
        <DailyMetrics
          locale={locale}
          items={labels.map(label => ({label, value: null}))}
        />
      ) : null}
      {ranges && rangeStyle === 'bar' && (
        <View style={[styles.bar, styles.darkLine]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  ranges: {backgroundColor: '#182F4A', borderWidth: 0},
  coverage: {paddingVertical: 13, minHeight: 54, borderRadius: 17},
  insulin: {paddingVertical: 14},
  title: {flex: 1},
  white: {color: '#FCFEFF'},
  pale: {color: '#C7D8E7'},
  line: {
    width: 44,
    height: 13,
    borderRadius: 7,
    backgroundColor: dailyColors.line,
  },
  darkLine: {backgroundColor: '#38536E'},
  summary: {gap: 16, justifyContent: 'center'},
  big: {height: 25, width: 70},
  bar: {height: 13, borderRadius: 8},
  ring: {
    width: '44%',
    maxWidth: 138,
    aspectRatio: 1,
    borderRadius: 80,
    borderWidth: 11,
    borderColor: '#38536E',
  },
  legend: {flex: 1, maxWidth: 280},
  list: {minHeight: 324, justifyContent: 'space-evenly'},
  legendRow: {minHeight: 42},
});
