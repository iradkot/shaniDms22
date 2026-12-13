import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {DailyOverviewPeriod} from '../../modules/dailyOverview';
import {
  dailyColors,
  dailyOverviewCardStyles as card,
} from './dailyOverviewCardStyles';
import type {DestinationLocale} from '../destinations';
import {
  formatDailyDate,
  formatDailyDateRange,
  formatDailyPeriodLabel,
  formatDailyWindow,
  type DailyDateRange,
} from './dailyOverviewPresentation';

/** Reused inside cards and comparison rows, so their date never depends on the page header. */
export const DailyPeriodLabel = ({
  period,
  dayLabel,
  locale,
  testID,
  dateRange,
}: {
  readonly period: DailyOverviewPeriod;
  readonly dayLabel: string;
  readonly locale: DestinationLocale;
  readonly testID?: string;
  readonly dateRange?: DailyDateRange;
}) => (
  <View
    accessible
    accessibilityLabel={formatDailyPeriodLabel(period, dayLabel, dateRange)}
    testID={testID}
    style={[styles.badge, locale === 'he' && card.reverse]}>
    <Text style={[styles.day, locale === 'he' && card.rtlText]}>
      {dayLabel}
    </Text>
    <Text style={styles.numeric}>
      {dateRange
        ? formatDailyDateRange(dateRange)
        : formatDailyDate(period.startMs)}
    </Text>
    <Text style={styles.numeric}>{formatDailyWindow(period)}</Text>
  </View>
);

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  day: {fontSize: 13, fontWeight: '700', color: dailyColors.muted},
  numeric: {
    fontSize: 13,
    fontWeight: '600',
    color: dailyColors.muted,
    writingDirection: 'ltr',
  },
});
