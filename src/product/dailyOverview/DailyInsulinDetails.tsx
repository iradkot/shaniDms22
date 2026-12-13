import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {
  DailyInsulinComparisonPresentation,
  DailyOverview,
} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {DailyInsulinComparison} from './DailyInsulinComparison';
import {INSULIN_COLORS, InsulinSplitGraphic} from './DailyInsulinGraphics';
import {DailyPeriodLabel} from './DailyPeriodLabel';
import {
  dailyColors,
  dailyOverviewCardStyles as card,
} from './dailyOverviewCardStyles';
import {
  formatBasalCoverage,
  formatInsulinUnits,
  type recordedInsulinDisplay,
} from './dailyOverviewPresentation';

interface InsulinRow {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly percent: number | undefined;
  readonly missing: string | undefined;
}

export const DailyInsulinDetails = ({
  overview,
  insulin,
  rows,
  comparison,
  locale,
}: {
  readonly overview: DailyOverview;
  readonly insulin: ReturnType<typeof recordedInsulinDisplay>;
  readonly rows: readonly InsulinRow[];
  readonly comparison: DailyInsulinComparisonPresentation | undefined;
  readonly locale: DestinationLocale;
}) => {
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && card.rtlText;
  const row = [card.row, rtl && card.reverse];
  const {primary, hasTotal, split, showEstimatedBasal, basalCoveragePercent} =
    insulin;
  const observedPeriod = overview.observedPeriod ?? overview.period;
  const basalId = showEstimatedBasal ? 'estimated-basal' : 'basal';
  return (
    <View style={styles.content}>
      <DailyPeriodLabel
        period={observedPeriod}
        dayLabel={overview.isPartialDay ? copy.today : copy.comparisonDay}
        locale={locale}
        testID="daily-overview-insulin-period"
      />
      <View>
        {!hasTotal ? (
          <View style={[row, styles.entry]}>
            <Text style={[styles.label, align]}>{copy.totalUnavailable}</Text>
            <Text
              style={styles.amount}
              testID="daily-overview-insulin-unavailable-total">
              —
            </Text>
          </View>
        ) : null}
        {primary ? (
          rows.map(({id, label, value, percent, missing}) => (
            <View key={id} style={[row, styles.entry]}>
              {split && (id === basalId || id === 'bolus') ? (
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor:
                        id === basalId
                          ? INSULIN_COLORS.basal
                          : INSULIN_COLORS.bolus,
                    },
                  ]}
                />
              ) : null}
              <Text style={[styles.label, align]}>{label}</Text>
              {percent !== undefined ? (
                <Text
                  style={[card.small, card.ltrText]}
                  testID={`daily-overview-insulin-${id}-percent`}>
                  {percent}%
                </Text>
              ) : null}
              {missing ? (
                <Text style={[card.small, styles.missing, align]}>
                  {missing}
                </Text>
              ) : (
                <Text
                  testID={`daily-overview-insulin-detail-${id}`}
                  style={[
                    styles.amount,
                    id === 'estimated-basal' && styles.estimated,
                  ]}>
                  {value}
                </Text>
              )}
            </View>
          ))
        ) : (
          <Text style={[styles.note, align]}>{copy.insulinUnavailable}</Text>
        )}
      </View>
      {split ? (
        <View
          accessible
          accessibilityLabel={
            primary?.value === 0
              ? copy.noRatio
              : `${primary && copy[primary.label]}: ${
                  showEstimatedBasal ? copy.estimatedBasal : copy.basal
                } ${formatInsulinUnits(split.basalUnits)}, ${
                  copy.bolus
                } ${formatInsulinUnits(split.bolusUnits)}`
          }>
          <InsulinSplitGraphic insulin={split} rtl={rtl} />
        </View>
      ) : null}
      {primary && !insulin.basalComplete ? (
        <View style={styles.notice}>
          {basalCoveragePercent !== undefined ? (
            <>
              <Text style={[styles.warning, styles.bold, align]}>
                {formatBasalCoverage(basalCoveragePercent)} {copy.basalCoverage}
              </Text>
              <View style={[styles.track, rtl && styles.rtlTrack]}>
                <View
                  style={[styles.fill, {width: `${basalCoveragePercent}%`}]}
                />
              </View>
            </>
          ) : null}
          <Text style={[styles.warning, align]}>
            {showEstimatedBasal ? copy.totalIncomplete : copy.subtotalNote}
          </Text>
        </View>
      ) : null}
      {showEstimatedBasal && insulin.subtotal !== undefined ? (
        <Text
          testID="daily-overview-insulin-estimate-recorded-subtotal"
          style={[styles.note, align]}>
          {copy.recordedSubtotal}: {formatInsulinUnits(insulin.subtotal)}
        </Text>
      ) : null}
      {showEstimatedBasal ? (
        <Text style={[styles.note, align]}>{copy.estimateNote}</Text>
      ) : null}
      {insulin.total === 0 ? (
        <Text style={[styles.note, align]}>{copy.noRatio}</Text>
      ) : null}
      <DailyInsulinComparison
        today={overview.insulinSummary}
        todayDisplay={insulin}
        period={overview.period}
        observedPeriod={observedPeriod}
        comparison={comparison}
        locale={locale}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  content: {gap: 12},
  entry: {
    minHeight: 41,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: dailyColors.line,
  },
  label: {flex: 1, fontSize: 14, color: dailyColors.ink},
  dot: {width: 8, height: 8, borderRadius: 4},
  amount: {
    fontSize: 15,
    fontWeight: '700',
    color: dailyColors.ink,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
  },
  estimated: {fontSize: 17},
  missing: {flexShrink: 1, maxWidth: '55%'},
  notice: {borderRadius: 15, padding: 12, gap: 8, backgroundColor: '#FFF4DF'},
  warning: {fontSize: 13, lineHeight: 19, color: dailyColors.warning},
  bold: {fontWeight: '700'},
  track: {
    height: 6,
    backgroundColor: '#E9DFCC',
    borderRadius: 3,
    overflow: 'hidden',
  },
  rtlTrack: {alignItems: 'flex-end'},
  fill: {backgroundColor: dailyColors.warning, borderRadius: 3, height: '100%'},
  note: {color: dailyColors.muted, fontSize: 13, lineHeight: 19},
});
