import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {
  MatchedPeriodComparison,
  TrendsOverview,
} from '../../modules/trends';
import {
  RANGE_DAYS,
  useMatchedPeriods,
  type MatchedPeriodOptions,
} from './useMatchedPeriods';
import type {DestinationLocale} from '../destinations';
import {ProductPage, ProductSection, productUiTokens} from '../ui';
import {TrendsEvidenceMetadataView} from './TrendsEvidenceMetadataView';
import {formatReportRange} from './trendsTime';
import {DayRangeSelector} from './DayRangeSelector';
import {TrendsLoadState} from './TrendsLoadState';

const COPY = {
  en: {
    title: 'Compare periods',
    subtitle:
      'Two adjacent equal periods with the same thresholds and data-quality rules.',
    period: 'Period',
    days: 'days',
    loading: 'Loading both equal periods…',
    failed: 'The period data could not be loaded.',
    retry: 'Try again',
    selected: 'Selected period',
    previous: 'Previous period',
    coverage: 'coverage',
    readings: 'readings',
    durationSufficient: 'Duration sufficient (14+ days)',
    durationShort: 'Duration below 14 days',
    coverageSufficient: 'Coverage sufficient (70%+)',
    coverageLow: 'Coverage below 70%',
    noData: 'No valid readings',
    mean: 'Mean',
    gmi: 'GMI',
    veryLow: 'Very low',
    low: 'Low',
    target: 'In range',
    high: 'High',
    veryHigh: 'Very high',
    cv: 'CV',
    targetRange: 'Target range',
    differences: 'Signed differences',
    differenceBasis: 'Selected period minus previous period',
    meanDifference: 'Mean',
    targetDifference: 'In range',
    cvDifference: 'CV',
    unavailable:
      'Signed differences are hidden until both periods have at least 14 days and 70% coverage.',
    evidence: 'Evidence details',
  },
  he: {
    title: 'השוואת תקופות',
    subtitle: 'שתי תקופות סמוכות ושוות, עם אותם ספים וכללי איכות נתונים.',
    period: 'תקופה',
    days: 'ימים',
    loading: 'טוען את שתי התקופות השוות…',
    failed: 'לא הצלחנו לטעון את נתוני התקופות.',
    retry: 'ניסיון נוסף',
    selected: 'התקופה שנבחרה',
    previous: 'התקופה הקודמת',
    coverage: 'כיסוי',
    readings: 'קריאות',
    durationSufficient: 'משך מספיק (14 ימים ומעלה)',
    durationShort: 'משך קצר מ־14 ימים',
    coverageSufficient: 'כיסוי מספיק (70% ומעלה)',
    coverageLow: 'כיסוי נמוך מ־70%',
    noData: 'אין קריאות תקינות',
    mean: 'ממוצע',
    gmi: 'GMI',
    veryLow: 'נמוך מאוד',
    low: 'נמוך',
    target: 'בטווח',
    high: 'גבוה',
    veryHigh: 'גבוה מאוד',
    cv: 'CV',
    targetRange: 'טווח יעד',
    differences: 'הפרשים עם סימן',
    differenceBasis: 'התקופה שנבחרה פחות התקופה הקודמת',
    meanDifference: 'ממוצע',
    targetDifference: 'זמן בטווח',
    cvDifference: 'CV',
    unavailable:
      'ההפרשים מוסתרים עד שלשתי התקופות יהיו לפחות 14 ימים וכיסוי של 70%.',
    evidence: 'פרטי הראיות',
  },
} as const;

export interface ComparePeriodsModuleViewProps extends MatchedPeriodOptions {
  readonly locale: DestinationLocale;
}

const signed = (value: number, suffix: string): string =>
  `${value > 0 ? '+' : ''}${value}${suffix}`;

const PeriodCard = ({
  label,
  locale,
  overview,
}: {
  readonly label: string;
  readonly locale: DestinationLocale;
  readonly overview: TrendsOverview;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const dateRange = formatReportRange(
    overview.period,
    locale,
    overview.timeZoneOffsetMinutes,
  );
  return (
    <View style={styles.periodCard} testID={`compare-periods-${label}`}>
      <Text style={[styles.periodTitle, rtl && styles.rtlText]}>{label}</Text>
      <Text style={[styles.dateText, rtl && styles.rtlText]}>{dateRange}</Text>
      <Text style={[styles.coverageValue, rtl && styles.rtlText]}>
        {overview.coveragePercent}% {copy.coverage}
      </Text>
      <Text style={[styles.detailText, rtl && styles.rtlText]}>
        {overview.validSampleCount} / {overview.expectedSampleCount}{' '}
        {copy.readings}
      </Text>
      <Text style={[styles.qualityText, rtl && styles.rtlText]}>
        {overview.durationQuality === 'representative'
          ? copy.durationSufficient
          : copy.durationShort}
      </Text>
      <Text style={[styles.detailText, rtl && styles.rtlText]}>
        {overview.coverageQuality === 'adequate'
          ? copy.coverageSufficient
          : overview.coverageQuality === 'no-data'
          ? copy.noData
          : copy.coverageLow}
      </Text>
      <View style={styles.divider} />
      <Text style={[styles.metricText, rtl && styles.rtlText]}>
        {copy.mean}:{' '}
        {overview.meanGlucoseMgDl === undefined
          ? '—'
          : `${overview.meanGlucoseMgDl} mg/dL`}
      </Text>
      <Text style={[styles.metricText, rtl && styles.rtlText]}>
        {copy.gmi}:{' '}
        {overview.gmiPercent === undefined ? '—' : `${overview.gmiPercent}%`}
      </Text>
      <Text style={[styles.metricText, rtl && styles.rtlText]}>
        {copy.target}:{' '}
        {overview.ranges === undefined
          ? '—'
          : `${overview.ranges.targetPercent}%`}
      </Text>
      <Text style={[styles.metricText, rtl && styles.rtlText]}>
        {copy.cv}:{' '}
        {overview.coefficientOfVariationPercent === undefined
          ? '—'
          : `${overview.coefficientOfVariationPercent}%`}
      </Text>
    </View>
  );
};

const ComparisonDeltaRows = ({
  comparison,
  locale,
}: {
  readonly comparison: MatchedPeriodComparison;
  readonly locale: DestinationLocale;
}) => {
  const deltas = comparison.deltas;
  if (!deltas) {
    return null;
  }
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const rows = [
    {
      label: copy.meanDifference,
      testID: 'compare-periods-mean-delta',
      value: signed(deltas.meanGlucoseMgDl, ' mg/dL'),
    },
    {
      label: copy.gmi,
      testID: 'compare-periods-gmi-delta',
      value: signed(deltas.gmiPercentagePoints, ' pp'),
    },
    {
      label: copy.cvDifference,
      testID: 'compare-periods-cv-delta',
      value: signed(deltas.coefficientOfVariationPercentagePoints, ' pp'),
    },
    {
      label: copy.veryLow,
      testID: 'compare-periods-very-low-delta',
      value: signed(deltas.veryLowRangePercentagePoints, ' pp'),
    },
    {
      label: copy.low,
      testID: 'compare-periods-low-delta',
      value: signed(deltas.lowRangePercentagePoints, ' pp'),
    },
    {
      label: copy.targetDifference,
      testID: 'compare-periods-target-delta',
      value: signed(deltas.targetRangePercentagePoints, ' pp'),
    },
    {
      label: copy.high,
      testID: 'compare-periods-high-delta',
      value: signed(deltas.highRangePercentagePoints, ' pp'),
    },
    {
      label: copy.veryHigh,
      testID: 'compare-periods-very-high-delta',
      value: signed(deltas.veryHighRangePercentagePoints, ' pp'),
    },
  ] as const;

  return (
    <>
      {rows.map(row => (
        <View
          key={row.testID}
          style={[styles.deltaRow, rtl && styles.rowReverse]}>
          <Text style={[styles.deltaLabel, rtl && styles.rtlText]}>
            {row.label}
          </Text>
          <Text style={styles.deltaValue} testID={row.testID}>
            {row.value}
          </Text>
        </View>
      ))}
    </>
  );
};

export const ComparePeriodsModuleView = (
  props: ComparePeriodsModuleViewProps,
) => {
  const {locale, thresholds} = props;
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {rangeDays, setRangeDays, retry, state} = useMatchedPeriods({
    ...props,
    errorMessage: copy.failed,
  });

  return (
    <ProductPage
      locale={locale}
      subtitle={copy.subtitle}
      testID="compare-periods-view"
      title={copy.title}>
      <ProductSection locale={locale} title={copy.period}>
        <DayRangeSelector
          options={RANGE_DAYS}
          selected={rangeDays}
          onSelect={setRangeDays}
          daysLabel={copy.days}
          rtl={rtl}
          testIDPrefix="compare-periods-range"
        />
      </ProductSection>

      {state.kind !== 'ready' ? (
        <TrendsLoadState
          state={state}
          copy={copy}
          rtl={rtl}
          testIDPrefix="compare-periods"
          onRetry={retry}
        />
      ) : (
        <>
          <ProductSection locale={locale} title={copy.evidence}>
            <TrendsEvidenceMetadataView
              locale={locale}
              metadata={state.evidence}
            />
          </ProductSection>
          <Text style={[styles.thresholdText, rtl && styles.rtlText]}>
            {copy.targetRange}: {thresholds.targetMinMgDl}–
            {thresholds.targetMaxMgDl} mg/dL
          </Text>
          <View
            style={[styles.periodPair, rtl && styles.rowReverse]}
            testID="compare-periods-pair">
            <PeriodCard
              label={copy.selected}
              locale={locale}
              overview={state.comparison.current}
            />
            <PeriodCard
              label={copy.previous}
              locale={locale}
              overview={state.comparison.previous}
            />
          </View>

          <ProductSection locale={locale} title={copy.differences}>
            <View style={styles.deltaCard} testID="compare-periods-deltas">
              <Text style={[styles.basisText, rtl && styles.rtlText]}>
                {copy.differenceBasis}
              </Text>
              {state.comparison.deltas ? (
                <ComparisonDeltaRows
                  comparison={state.comparison}
                  locale={locale}
                />
              ) : (
                <Text
                  style={[styles.stateText, rtl && styles.rtlText]}
                  testID="compare-periods-deltas-unavailable">
                  {copy.unavailable}
                </Text>
              )}
            </View>
          </ProductSection>
        </>
      )}
    </ProductPage>
  );
};

const styles = StyleSheet.create({
  rowReverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  stateText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: productUiTokens.spacing.sm,
  },
  thresholdText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 13,
    marginTop: productUiTokens.spacing.md,
  },
  periodPair: {
    flexDirection: 'row',
    gap: productUiTokens.spacing.sm,
    marginTop: productUiTokens.spacing.sm,
  },
  periodCard: {
    backgroundColor: productUiTokens.colors.surface,
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.card,
    borderWidth: 1,
    flex: 1,
    minWidth: 0,
    padding: productUiTokens.spacing.md,
  },
  periodTitle: {color: productUiTokens.colors.text, fontWeight: '800'},
  dateText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: productUiTokens.spacing.xs,
  },
  coverageValue: {
    color: productUiTokens.colors.text,
    fontSize: 17,
    fontWeight: '800',
    marginTop: productUiTokens.spacing.md,
  },
  detailText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: productUiTokens.spacing.xs,
  },
  qualityText: {
    color: productUiTokens.colors.text,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
    marginTop: productUiTokens.spacing.sm,
  },
  divider: {
    backgroundColor: productUiTokens.colors.border,
    height: StyleSheet.hairlineWidth,
    marginVertical: productUiTokens.spacing.sm,
  },
  metricText: {
    color: productUiTokens.colors.text,
    fontSize: 12,
    lineHeight: 19,
  },
  deltaCard: {
    backgroundColor: productUiTokens.colors.surfaceInfo,
    borderRadius: productUiTokens.radii.card,
    padding: productUiTokens.spacing.lg,
  },
  basisText: {color: productUiTokens.colors.textMuted, fontSize: 12},
  deltaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: productUiTokens.spacing.md,
  },
  deltaLabel: {color: productUiTokens.colors.text, flex: 1},
  deltaValue: {
    color: productUiTokens.colors.text,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
  },
});
