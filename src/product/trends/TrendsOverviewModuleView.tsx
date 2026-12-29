import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {compactGlucoseRanges, type TrendsPeriod} from '../../modules/trends';
import {
  RANGE_DAYS,
  useMatchedPeriods,
  type MatchedPeriodOptions,
} from './useMatchedPeriods';
import type {DestinationLocale} from '../destinations';
import {ProductPage, ProductSection, productUiTokens} from '../ui';
import {TrendsEvidenceMetadataView} from './TrendsEvidenceMetadataView';
import {
  TrendsComparisonCard,
  TrendsDailyCard,
  TrendsPatternTiles,
  TrendsRangeCard,
  formatTrendValue,
  trendsDateLabel,
} from './TrendsOverviewCards';
import {TRENDS_OVERVIEW_COPY} from './trendsOverviewCopy';
import {DayRangeSelector} from './DayRangeSelector';
import {TrendsLoadState} from './TrendsLoadState';
import {RecurringPatternsSection} from './RecurringPatternsSection';

export interface TrendsOverviewModuleViewProps extends MatchedPeriodOptions {
  readonly locale: DestinationLocale;
  readonly onOpenHypoInvestigation: (period: TrendsPeriod) => void;
  readonly showGri?: boolean;
}

export const TrendsOverviewModuleView = (
  props: TrendsOverviewModuleViewProps,
) => {
  const {locale, thresholds, onOpenHypoInvestigation, showGri = false} = props;
  const copy = TRENDS_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const {
    rangeDays,
    setRangeDays,
    currentPeriod,
    timeZoneOffsetMinutes,
    retry,
    state,
  } = useMatchedPeriods({
    ...props,
    errorMessage: copy.failed,
    includeDailyTrends: true,
    includePatterns: true,
  });

  const current = state.kind === 'ready' ? state.comparison.current : undefined;
  const qualityMessage =
    current?.coverageQuality === 'no-data'
      ? copy.noData
      : current?.interpretationQuality === 'representative'
      ? copy.adequateCoverage
      : current?.durationQuality === 'short'
      ? copy.shortPeriod
      : copy.lowCoverage;

  return (
    <ProductPage
      locale={locale}
      subtitle={copy.subtitle}
      testID="trends-overview-view"
      title={copy.title}>
      <View style={styles.periodCard}>
        <DayRangeSelector
          options={RANGE_DAYS}
          selected={rangeDays}
          onSelect={setRangeDays}
          daysLabel={copy.days}
          rtl={rtl}
          testIDPrefix="trends-range"
          segmented
        />
        <Text style={[styles.periodDates, rtl && styles.rtlText]}>
          {trendsDateLabel(
            currentPeriod.startMs,
            locale,
            timeZoneOffsetMinutes,
          )}{' '}
          –{' '}
          {trendsDateLabel(currentPeriod.endMs, locale, timeZoneOffsetMinutes)}
        </Text>
      </View>

      {state.kind !== 'ready' ? (
        <TrendsLoadState
          state={state}
          copy={copy}
          rtl={rtl}
          testIDPrefix="trends-overview"
          onRetry={retry}
        />
      ) : (
        <>
          <View style={styles.coverageCard}>
            <View style={[styles.row, rtl && styles.rowReverse]}>
              <Text style={[styles.coverageTitle, rtl && styles.rtlText]}>
                {copy.coverage}
              </Text>
              <Text
                style={[
                  styles.coverageValue,
                  state.comparison.current.coverageQuality !== 'adequate' &&
                    styles.warningText,
                ]}
                testID="trends-overview-coverage">
                {state.comparison.current.coveragePercent}%
              </Text>
            </View>
            <View
              style={styles.coverageTrack}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants">
              <View
                style={[
                  styles.coverageFill,
                  {width: `${state.comparison.current.coveragePercent}%`},
                  state.comparison.current.coverageQuality !== 'adequate' &&
                    styles.warningFill,
                ]}
              />
            </View>
            <View style={[styles.row, rtl && styles.rowReverse]}>
              <Text style={[styles.coverageDetail, rtl && styles.rtlText]}>
                {copy.samples}
              </Text>
              <Text style={[styles.coverageDetail, styles.ltrText]}>
                {state.comparison.current.validSampleCount} /{' '}
                {state.comparison.current.expectedSampleCount}
              </Text>
            </View>
            <Text
              style={[
                styles.coverageMessage,
                state.comparison.current.interpretationQuality !==
                  'representative' && styles.warningText,
                rtl && styles.rtlText,
              ]}>
              {qualityMessage}
            </Text>
          </View>

          {state.comparison.current.ranges ? (
            <View style={styles.cardSpacing}>
              <TrendsRangeCard
                ranges={state.comparison.current.ranges}
                thresholds={thresholds}
                locale={locale}
              />
            </View>
          ) : null}

          {state.comparison.current.meanGlucoseMgDl !== undefined &&
          state.comparison.current.coefficientOfVariationPercent !==
            undefined ? (
            <ProductSection locale={locale} title={copy.metrics}>
              <View testID="trends-overview-metrics">
                <View style={styles.meanCard}>
                  <Text style={[styles.metricLabel, rtl && styles.rtlText]}>
                    {copy.mean}
                  </Text>
                  <Text style={styles.meanValue} testID="trends-overview-mean">
                    {formatTrendValue(state.comparison.current.meanGlucoseMgDl)}{' '}
                    mg/dL
                  </Text>
                  <Text style={[styles.metricNote, rtl && styles.rtlText]}>
                    {copy.basedOnReadings}
                  </Text>
                </View>
                <View style={[styles.metricsRow, rtl && styles.rowReverse]}>
                  {state.comparison.current.gmiPercent !== undefined ? (
                    <View style={styles.metricCard}>
                      <Text
                        style={[styles.metricLabel, rtl && styles.alignRight]}>
                        {copy.gmi}
                      </Text>
                      <Text
                        style={styles.metricValue}
                        testID="trends-overview-gmi">
                        {formatTrendValue(state.comparison.current.gmiPercent)}%
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.metricCard}>
                    <Text
                      style={[styles.metricLabel, rtl && styles.alignRight]}>
                      {copy.cv}
                    </Text>
                    <Text
                      style={styles.metricValue}
                      testID="trends-overview-cv">
                      {formatTrendValue(
                        state.comparison.current.coefficientOfVariationPercent,
                      )}
                      %
                    </Text>
                    <Text style={[styles.metricNote, rtl && styles.rtlText]}>
                      {copy.cvNote}
                    </Text>
                  </View>
                </View>
                {state.recurring ? (
                  <TrendsPatternTiles
                    locale={locale}
                    patterns={state.recurring.patterns}
                  />
                ) : null}
              </View>
              {state.comparison.current.gmiPercent !== undefined ? (
                <Text style={[styles.metricNote, rtl && styles.rtlText]}>
                  {copy.gmiNote}
                </Text>
              ) : null}
            </ProductSection>
          ) : null}

          {state.comparison.current.ranges && state.recurring ? (
            <RecurringPatternsSection
              key={`patterns-${currentPeriod.startMs}-${currentPeriod.endMs}`}
              locale={locale}
              overnight={state.recurring.overnight}
              patterns={state.recurring.patterns}
            />
          ) : null}

          {state.comparison.current.ranges ? (
            <View style={styles.cardSpacing}>
              <TrendsDailyCard
                key={`${currentPeriod.startMs}-${currentPeriod.endMs}`}
                days={state.days}
                locale={locale}
                thresholds={thresholds}
              />
            </View>
          ) : null}

          {current?.ranges &&
          compactGlucoseRanges(current.ranges).lowPercent > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpenHypoInvestigation(currentPeriod)}
              style={({pressed}) => [
                styles.hypoButton,
                pressed && styles.pressed,
              ]}
              testID="trends-open-hypo-investigation">
              <Text style={[styles.hypoButtonText, rtl && styles.rtlText]}>
                {copy.investigateLow}
              </Text>
              <Text style={styles.hypoArrow}>{rtl ? '‹' : '›'}</Text>
            </Pressable>
          ) : null}

          <ProductSection locale={locale} title={copy.comparison}>
            <TrendsComparisonCard
              comparison={state.comparison}
              locale={locale}
            />
          </ProductSection>

          {showGri && state.comparison.current.gri ? (
            <ProductSection locale={locale} title={copy.gri}>
              <View style={styles.griCard} testID="trends-overview-gri">
                <Text
                  style={styles.griScore}
                  testID="trends-overview-gri-score">
                  {state.comparison.current.gri.score}
                </Text>
                <Text style={[styles.stateText, rtl && styles.rtlText]}>
                  {copy.griHypo}:{' '}
                  {state.comparison.current.gri.hypoglycemiaComponent}
                </Text>
                <Text style={[styles.stateText, rtl && styles.rtlText]}>
                  {copy.griHyper}:{' '}
                  {state.comparison.current.gri.hyperglycemiaComponent}
                </Text>
              </View>
            </ProductSection>
          ) : null}

          <ProductSection locale={locale} title={copy.evidence}>
            <TrendsEvidenceMetadataView
              locale={locale}
              metadata={state.evidence}
            />
            {state.comparison.current.excludedSampleCount > 0 ||
            state.comparison.current.duplicateSampleCount > 0 ? (
              <Text style={[styles.metricNote, rtl && styles.rtlText]}>
                {state.comparison.current.excludedSampleCount} {copy.excluded} ·{' '}
                {state.comparison.current.duplicateSampleCount}{' '}
                {copy.duplicates}
              </Text>
            ) : null}
          </ProductSection>
        </>
      )}
    </ProductPage>
  );
};

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  rowReverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  alignRight: {textAlign: 'right'},
  ltrText: {writingDirection: 'ltr'},
  pressed: {opacity: productUiTokens.opacity.pressed},
  periodCard: {marginTop: 22},
  periodDates: {color: '#536C7D', fontSize: 12, marginTop: 12},
  stateText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
  },
  coverageCard: {
    backgroundColor: '#F2F7F5',
    borderColor: '#DFEAE4',
    borderRadius: 18,
    borderWidth: 1,
    marginTop: 16,
    padding: 15,
  },
  coverageTitle: {flex: 1, fontSize: 13, color: '#496859', fontWeight: '700'},
  coverageValue: {
    color: '#426C5D',
    fontSize: 23,
    fontWeight: '800',
    writingDirection: 'ltr',
  },
  coverageTrack: {
    height: 5,
    backgroundColor: '#DAE6DF',
    borderRadius: 3,
    overflow: 'hidden',
    marginVertical: 10,
  },
  coverageFill: {height: '100%', backgroundColor: '#448A78', borderRadius: 3},
  warningFill: {backgroundColor: '#A96B25'},
  coverageDetail: {color: '#647785', fontSize: 11},
  coverageMessage: {
    color: '#426C5D',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
  },
  warningText: {color: '#925615'},
  cardSpacing: {marginTop: 16},
  meanCard: {
    backgroundColor: '#EEF5FC',
    borderColor: '#D8E7F5',
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
  },
  metricLabel: {color: '#536C7D', fontSize: 13, fontWeight: '600'},
  meanValue: {
    color: '#225F8C',
    fontSize: 30,
    fontWeight: '800',
    marginTop: 9,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
    marginTop: 12,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9EE',
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
  },
  metricValue: {
    color: '#344F62',
    fontSize: 27,
    fontWeight: '800',
    marginTop: 8,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
  },
  metricNote: {color: '#647785', fontSize: 12, lineHeight: 18, marginTop: 8},
  griCard: {
    backgroundColor: '#F6F3FA',
    borderColor: '#E2D9F0',
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
  },
  griScore: {
    color: '#685388',
    fontSize: 32,
    fontWeight: '800',
    writingDirection: 'ltr',
  },
  hypoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFF7ED',
    borderColor: '#F4DEC0',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 16,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  hypoButtonText: {
    flex: 1,
    color: '#986227',
    fontWeight: '700',
    fontSize: 13,
    lineHeight: 20,
  },
  hypoArrow: {color: '#986227', fontSize: 24},
});
