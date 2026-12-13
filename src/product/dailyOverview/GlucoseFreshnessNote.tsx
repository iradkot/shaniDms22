import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {DailyOverview} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';
import {formatDailyClock, formatDailyDate} from './dailyOverviewPresentation';

export function GlucoseFreshnessNote({
  freshness,
  locale,
  dark = false,
}: {
  readonly freshness: DailyOverview['glucoseFreshness'];
  readonly locale: DestinationLocale;
  readonly dark?: boolean;
}) {
  if (freshness.kind === 'fresh') {
    return null;
  }
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const label =
    freshness.kind === 'stale'
      ? copy.glucoseCached
      : copy.glucoseFreshnessUnknown;
  const fetchedTime =
    freshness.kind === 'stale'
      ? `${formatDailyDate(freshness.fetchedAtMs)} ${formatDailyClock(
          freshness.fetchedAtMs,
        )}`
      : undefined;
  return (
    <View
      style={[shared.row, rtl && shared.reverse, styles.wrap]}
      accessible
      accessibilityLabel={fetchedTime ? `${label} ${fetchedTime}` : label}
      testID="daily-overview-glucose-freshness">
      <Text
        style={[
          shared.small,
          dark ? styles.light : styles.warning,
          rtl && shared.rtlText,
        ]}>
        {label}
      </Text>
      {fetchedTime ? (
        <Text style={[shared.small, shared.ltrText, dark && styles.pale]}>
          {fetchedTime}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {flexWrap: 'wrap'},
  pale: {color: '#C7D8E7'},
  light: {color: '#FFCB76'},
  warning: {color: dailyColors.warning},
});
