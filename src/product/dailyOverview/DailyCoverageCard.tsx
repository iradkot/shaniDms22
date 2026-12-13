import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {DailyOverview} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {dailyAsOfTime, dailyValueWithUnit} from './dailyOverviewPresentation';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';
import {DailyDetailsSheet} from './DailyDetailsSheet';
import {DailyValueText} from './DailyValueMotion';
import {DailyIcon} from './DailyIcon';

export function DailyCoverageCard({
  overview,
  locale,
}: {
  readonly overview: DailyOverview;
  readonly locale: DestinationLocale;
}) {
  const [visible, setVisible] = useState(false);
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && shared.rtlText;
  const row = [shared.row, rtl && shared.reverse];
  const asOf = dailyAsOfTime(overview);
  const percent = dailyValueWithUnit(overview.coveragePercent, '%');
  const color =
    overview.coverageQuality === 'adequate'
      ? dailyColors.teal
      : dailyColors.warning;
  const message = {
    'no-data': copy.noGlucose,
    low: copy.coverageLow,
    adequate: copy.coverageAdequate,
  }[overview.coverageQuality];
  return (
    <>
      <Pressable
        testID="daily-overview-coverage-details"
        accessibilityRole="button"
        accessibilityState={{expanded: visible}}
        accessibilityLabel={`${copy.coverage}, ${percent}. ${message}`}
        onPress={() => setVisible(true)}
        style={[shared.card, styles.card, ...row]}>
        <DailyIcon name="coverage" color={color} locale={locale} />
        <Text style={[shared.title, styles.title, align]}>{copy.coverage}</Text>
        <DailyValueText
          testID="daily-overview-coverage"
          style={[shared.ltrText, styles.percent, {color}]}>
          {percent}
        </DailyValueText>
        <DailyIcon name="forward" color={dailyColors.muted} locale={locale} />
      </Pressable>
      <DailyDetailsSheet
        title={copy.coverage}
        locale={locale}
        visible={visible}
        onClose={() => setVisible(false)}>
        {asOf ? (
          <Text style={[shared.small, align]}>
            {copy.daySoFar} · {copy.asOf} {asOf}
          </Text>
        ) : null}
        <Text
          style={[shared.ltrText, styles.hero, {color}, rtl && styles.right]}>
          {percent}
        </Text>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              rtl && styles.rightFill,
              {backgroundColor: color, width: `${overview.coveragePercent}%`},
            ]}
          />
        </View>
        <Text style={[styles.explanation, align, {color}]}>{message}</Text>
        <Text style={[styles.explanation, align]}>{copy.elapsedCoverage}</Text>
        {(
          [
            [copy.validReadings, overview.validSampleCount],
            [copy.expectedReadings, overview.expectedSampleCount],
            [copy.excluded, overview.excludedSampleCount],
            [copy.duplicates, overview.duplicateSampleCount],
          ] as const
        ).map(([label, value]) => (
          <View style={[...row, styles.detail]} key={label}>
            <Text style={[styles.explanation, align]}>{label}</Text>
            <Text style={[shared.ltrText, styles.count]}>{value}</Text>
          </View>
        ))}
      </DailyDetailsSheet>
    </>
  );
}

const styles = StyleSheet.create({
  card: {paddingVertical: 13, minHeight: 54, borderRadius: 17},
  title: {flex: 1, fontSize: 15},
  percent: {fontSize: 16, fontWeight: '700'},
  hero: {fontSize: 38, fontWeight: '700'},
  right: {textAlign: 'right'},
  track: {
    borderRadius: 4,
    backgroundColor: dailyColors.line,
    overflow: 'hidden',
  },
  fill: {height: 7, borderRadius: 4},
  rightFill: {alignSelf: 'flex-end'},
  explanation: {
    flexShrink: 1,
    fontSize: 14,
    color: dailyColors.muted,
    lineHeight: 20,
  },
  detail: {
    borderTopColor: dailyColors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
  count: {fontSize: 16, fontWeight: '600', color: dailyColors.ink},
});
