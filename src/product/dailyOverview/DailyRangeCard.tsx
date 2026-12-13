import React, {useId, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import type {DailyOverview} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import type {StoredDailyOverviewPreferences} from '../personalization/types';
import {glucoseRangeLabels} from '../ui/glucoseRangeBands';
import {DAILY_OVERVIEW_COPY} from './copy';
import {DailyDetailsSheet} from './DailyDetailsSheet';
import {DailyHeroMotion, DailyValueText} from './DailyValueMotion';
import {DailyIcon} from './DailyIcon';
import {GlucoseFreshnessNote} from './GlucoseFreshnessNote';
import {
  dailyRangeBands,
  detailedRangeBands,
  RangeGraphic,
} from './DailyRangeGraphic';
import {dailyAsOfTime, dailyValueWithUnit} from './dailyOverviewPresentation';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';

type RangeProps = {
  readonly overview: DailyOverview;
  readonly locale: DestinationLocale;
  readonly rangeStyle: StoredDailyOverviewPreferences['rangeStyle'];
};

const RangeDetails = ({
  overview,
  locale,
  dark,
}: Omit<RangeProps, 'rangeStyle'> & {
  readonly dark: boolean;
}) => {
  const copy = DAILY_OVERVIEW_COPY[locale];
  if (!overview.ranges) {
    return null;
  }
  const thresholds = glucoseRangeLabels(overview.thresholds);
  const cutoff = dailyAsOfTime(overview);
  const rtl = locale === 'he';
  const note = [shared.small, dark && styles.pale, rtl && shared.rtlText];
  return (
    <View style={styles.details}>
      <Text style={note}>{copy.basedOnObservedTime} · mg/dL</Text>
      {detailedRangeBands(overview.ranges).map(band => (
        <View
          key={band.label}
          style={[
            shared.row,
            rtl && shared.reverse,
            styles.detailRow,
            dark && styles.darkDivider,
          ]}>
          <View style={[styles.dot, {backgroundColor: band.color}]} />
          <Text
            style={[styles.label, dark && styles.pale, rtl && shared.rtlText]}>
            {copy[band.label]}
          </Text>
          <Text style={[shared.small, shared.ltrText, dark && styles.pale]}>
            {thresholds[band.label]}
          </Text>
          <Text
            style={[
              shared.ltrText,
              styles.detailPercent,
              dark && styles.white,
            ]}>
            {dailyValueWithUnit(band.percent, '%')}
          </Text>
        </View>
      ))}
      <Text style={note}>
        {dailyValueWithUnit(overview.coveragePercent, '%')}{' '}
        {overview.isPartialDay ? copy.rangeCoverageSoFar : copy.rangeCoverage}
        {cutoff ? ` · ${copy.asOf} ${cutoff}` : ''}
      </Text>
    </View>
  );
};

export const DailyRangeCard = ({overview, locale, rangeStyle}: RangeProps) => {
  const [details, setDetails] = useState(false);
  const gradient = 'tir' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const row = [shared.row, rtl && shared.reverse];
  const {ranges, glucoseFreshness: freshness} = overview;
  const summary = ranges ? dailyRangeBands(ranges) : [];
  const target = glucoseRangeLabels(overview.thresholds).target;
  const showDetails = Boolean(ranges) && rangeStyle !== 'list';
  const hero = ranges ? (
    <DailyHeroMotion>
      <Text
        style={[shared.ltrText, styles.hero]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.65}
        testID="daily-overview-tir-hero"
        accessibilityLabel={`${copy.ranges}: ${dailyValueWithUnit(
          ranges.targetPercent,
          '%',
        )}`}>
        {Math.round(ranges.targetPercent)}%
      </Text>
    </DailyHeroMotion>
  ) : null;
  return (
    <View style={[shared.card, styles.card]} testID="daily-overview-ranges">
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg
          width="100%"
          height="100%"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          <Defs>
            <LinearGradient id={gradient} x1="0%" y1="0%" x2="100%" y2="92%">
              <Stop offset="0%" stopColor="#122138" />
              <Stop offset="55%" stopColor="#182F4A" />
              <Stop offset="100%" stopColor="#145460" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${gradient})`} />
        </Svg>
      </View>
      <View style={row}>
        <View style={[row, styles.headline]}>
          <DailyIcon name="range" locale={locale} color="#65E6D2" />
          <Text
            accessibilityRole="header"
            style={[shared.title, styles.white, rtl && shared.rtlText]}>
            {copy.ranges}
          </Text>
        </View>
        <View style={[row, styles.unit]}>
          <Text style={[shared.small, shared.ltrText, styles.pale]}>
            {target} mg/dL
          </Text>
          {showDetails ? (
            <DailyIcon
              name="forward"
              locale={locale}
              color="#C7D8E7"
              size={16}
            />
          ) : null}
        </View>
      </View>
      <GlucoseFreshnessNote freshness={freshness} locale={locale} dark />
      {ranges ? (
        <View
          testID={`daily-overview-range-visual-${rangeStyle}`}
          style={styles.body}>
          {rangeStyle === 'list' ? (
            <>
              {hero}
              <RangeDetails overview={overview} locale={locale} dark />
            </>
          ) : (
            <View style={[row, styles.summary]}>
              {rangeStyle === 'ring' ? (
                <View style={styles.ring}>
                  <RangeGraphic ranges={ranges} variant="ring" size="100%" />
                  <View style={styles.ringCenter}>
                    {hero}
                    <Text style={[shared.small, styles.pale]}>
                      {copy.target}
                    </Text>
                  </View>
                </View>
              ) : (
                hero
              )}
              <View style={styles.legend}>
                {summary.map((band, index) => (
                  <View
                    key={band.label}
                    style={[
                      row,
                      styles.legendRow,
                      index > 0 && styles.darkDivider,
                    ]}>
                    <View style={[styles.dot, {backgroundColor: band.color}]} />
                    <Text
                      style={[
                        styles.label,
                        styles.pale,
                        rtl && shared.rtlText,
                      ]}>
                      {copy[band.label]}
                    </Text>
                    <DailyValueText
                      style={[
                        styles.percent,
                        shared.ltrText,
                        band.label === 'target' && {color: band.color},
                      ]}>
                      {dailyValueWithUnit(band.percent, '%')}
                    </DailyValueText>
                  </View>
                ))}
              </View>
            </View>
          )}
          {rangeStyle === 'bar' && (
            <RangeGraphic ranges={ranges} variant="bar" />
          )}
          {overview.coverageQuality !== 'adequate' && (
            <Text style={[shared.small, styles.warning, rtl && shared.rtlText]}>
              {copy.coverageLow}
            </Text>
          )}
        </View>
      ) : (
        <Text style={[styles.pale, rtl && shared.rtlText]}>
          {copy.noGlucose}
        </Text>
      )}
      {showDetails && ranges ? (
        <>
          <Pressable
            testID="daily-overview-range-details"
            accessibilityRole="button"
            accessibilityState={{expanded: details}}
            accessibilityLabel={copy.rangeDetails}
            onPress={() => setDetails(true)}
            style={StyleSheet.absoluteFill}
          />
          <DailyDetailsSheet
            locale={locale}
            title={copy.rangeDetails}
            visible={details}
            onClose={() => setDetails(false)}>
            <RangeDetails overview={overview} locale={locale} dark={false} />
          </DailyDetailsSheet>
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {backgroundColor: '#152C43', borderWidth: 0, overflow: 'hidden'},
  white: {color: '#FCFEFF'},
  pale: {color: '#C7D8E7'},
  warning: {color: '#FFCB76'},
  headline: {flexShrink: 1},
  unit: {gap: 3},
  body: {gap: 10},
  summary: {gap: 16, justifyContent: 'center'},
  ring: {width: '44%', maxWidth: 138, aspectRatio: 1},
  ringCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: '11%',
  },
  hero: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1,
    color: '#FCFEFF',
    textAlign: 'center',
  },
  legend: {flex: 1, maxWidth: 280},
  legendRow: {minHeight: 42, gap: 6, paddingVertical: 4},
  dot: {width: 8, height: 8, borderRadius: 4},
  label: {fontSize: 13, color: dailyColors.ink, flex: 1},
  percent: {
    color: '#FCFEFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  details: {gap: 6},
  detailRow: {
    minHeight: 40,
    borderTopColor: dailyColors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  darkDivider: {
    borderTopColor: '#395268',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  detailPercent: {
    fontSize: 15,
    fontWeight: '700',
    color: dailyColors.ink,
    minWidth: 65,
    textAlign: 'center',
  },
});
