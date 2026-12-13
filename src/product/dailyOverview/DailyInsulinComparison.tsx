import React, {useState} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  getDailyInsulinComparisonWindows,
  selectDailyInsulinHistory,
  selectRecordedInsulinComparison,
  type DailyInsulinComparisonPresentation,
  type DailyInsulinSummary,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {
  dailyColors,
  dailyOverviewCardStyles as card,
} from './dailyOverviewCardStyles';
import {DailyPeriodLabel} from './DailyPeriodLabel';
import {InsulinSplitGraphic} from './DailyInsulinGraphics';
import {
  formatBasalCoverage,
  formatInsulinChange,
  formatInsulinUnits,
  recordedInsulinDisplay,
} from './dailyOverviewPresentation';
export {
  InsulinSplitGraphic,
  INSULIN_COLORS,
  insulinGraphicTotal,
} from './DailyInsulinGraphics';

export const DailyInsulinComparison = ({
  today,
  todayDisplay,
  period,
  observedPeriod,
  comparison,
  locale,
}: {
  readonly today: DailyInsulinSummary;
  readonly todayDisplay: ReturnType<typeof recordedInsulinDisplay>;
  readonly period: DailyOverviewPeriod;
  readonly observedPeriod: DailyOverviewPeriod;
  readonly comparison?: DailyInsulinComparisonPresentation | undefined;
  readonly locale: DestinationLocale;
}) => {
  const [mode, setMode] = useState<'yesterday' | 'week'>('yesterday');
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && card.rtlText;
  const row = [card.row, rtl && card.reverse];
  const history = selectDailyInsulinHistory(comparison, observedPeriod);
  const windows = getDailyInsulinComparisonWindows({
    period,
    asOfMs: observedPeriod.endMs,
  });
  const previousDay = windows.previousDays[0]!;
  const previousDayLabel = windows.isPartialDay
    ? copy.yesterday
    : copy.previousDay;
  const baseline =
    mode === 'yesterday' ? history?.yesterday : history?.weekAverage;
  const selected = selectRecordedInsulinComparison(today, baseline);
  const delta = selected?.deltaUnits;
  const deltaText = delta === undefined ? '—' : formatInsulinChange(delta);
  const baselineDisplay = baseline
    ? recordedInsulinDisplay(baseline)
    : undefined;
  const chartParts = (current: boolean) => {
    const display = current ? todayDisplay : baselineDisplay;
    if (!selected || !display || display.bolus === undefined) {
      return undefined;
    }
    if (selected.metric === 'bolus') {
      return {basalUnits: 0, bolusUnits: display.bolus};
    }
    if (selected.metric === 'recordedSubtotal' && display.basal !== undefined) {
      return {basalUnits: display.basal, bolusUnits: display.bolus};
    }
    return display.split;
  };
  return (
    <View style={styles.panel} testID="daily-overview-insulin-comparison">
      <Text style={[styles.heading, align]}>{copy.insulinCompare}</Text>
      <View style={[row, styles.tabs]}>
        {(['yesterday', 'week'] as const).map(option => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{selected: mode === option}}
            accessibilityLabel={
              option === 'yesterday' ? previousDayLabel : copy.weekAverage
            }
            onPress={() => setMode(option)}
            testID={`daily-overview-compare-${option}`}
            style={({pressed}) => [
              styles.tab,
              mode === option && styles.selectedTab,
              pressed && styles.pressed,
            ]}>
            <Text
              style={[
                styles.tabText,
                mode === option && styles.selectedTabText,
                align,
              ]}>
              {option === 'yesterday' ? previousDayLabel : copy.weekAverage}
            </Text>
          </Pressable>
        ))}
      </View>
      {history?.status === 'loading' ? (
        <View
          style={[row, styles.messageRow]}
          testID="daily-overview-comparison-loading">
          <ActivityIndicator color={dailyColors.teal} size="small" />
          <Text
            style={[styles.message, align]}
            accessibilityLiveRegion="polite">
            {copy.comparisonLoading}
          </Text>
        </View>
      ) : selected ? (
        <View testID={`daily-overview-comparison-${mode}`}>
          <Text style={[styles.metric, align]}>
            {selected.metric === 'total'
              ? copy.recordedTotal
              : selected.metric === 'estimatedTotal'
              ? copy.estimatedTotal
              : selected.metric === 'recordedSubtotal'
              ? copy.subtotalComparison
              : copy.bolusComparisonOnly}
          </Text>
          <View style={[row, styles.deltaRow]}>
            <Text style={[styles.message, styles.flex, align]}>
              {copy.comparisonChange}
            </Text>
            <Text
              style={styles.delta}
              testID="daily-overview-insulin-delta"
              accessibilityLiveRegion="polite">
              {deltaText}
            </Text>
          </View>
          {[true, false].map(current => {
            const parts = chartParts(current);
            const display = current ? todayDisplay : baselineDisplay;
            return (
              <View key={String(current)} style={styles.comparisonRow}>
                {current ? (
                  <DailyPeriodLabel
                    period={windows.current}
                    dayLabel={
                      windows.isPartialDay ? copy.today : copy.comparisonDay
                    }
                    locale={locale}
                    testID="daily-overview-comparison-current-period"
                  />
                ) : mode === 'yesterday' ? (
                  <DailyPeriodLabel
                    period={previousDay}
                    dayLabel={previousDayLabel}
                    locale={locale}
                    testID="daily-overview-comparison-baseline-period"
                  />
                ) : (
                  <DailyPeriodLabel
                    period={previousDay}
                    dayLabel={copy.weekAverage}
                    dateRange={{
                      firstDayMs: windows.previousDays[6]!.startMs,
                      lastDayMs: previousDay.startMs,
                    }}
                    locale={locale}
                    testID="daily-overview-comparison-baseline-period"
                  />
                )}
                <View style={row}>
                  <View style={styles.flex}>
                    {parts ? (
                      <InsulinSplitGraphic
                        insulin={parts}
                        maximum={Math.max(
                          selected.currentUnits,
                          selected.baselineUnits,
                        )}
                        rtl={rtl}
                      />
                    ) : null}
                  </View>
                  <Text style={styles.barValue}>
                    {formatInsulinUnits(
                      current ? selected.currentUnits : selected.baselineUnits,
                    )}
                  </Text>
                </View>
                {(selected.metric === 'recordedSubtotal' ||
                  selected.metric === 'estimatedTotal') &&
                display?.basalCoveragePercent !== undefined ? (
                  <Text style={[styles.caption, align]}>
                    {formatBasalCoverage(display.basalCoveragePercent)}{' '}
                    {copy.basalCoverage}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {selected.metric === 'estimatedTotal' ? (
            <Text style={[styles.caption, align]}>{copy.estimateNote}</Text>
          ) : null}
          {mode === 'week' ? (
            <Text style={[styles.caption, align]}>{copy.weekComplete}</Text>
          ) : null}
        </View>
      ) : (
        <Text
          style={[styles.message, styles.messageRow, align]}
          testID="daily-overview-comparison-unavailable">
          {copy.comparisonUnavailable}
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: {flex: 1},
  panel: {
    marginTop: 4,
  },
  heading: {
    color: dailyColors.ink,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 9,
  },
  tabs: {
    gap: 4,
    padding: 4,
    backgroundColor: dailyColors.background,
    borderRadius: 13,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 10,
  },
  selectedTab: {backgroundColor: dailyColors.teal},
  tabText: {
    fontSize: 12,
    color: dailyColors.muted,
    fontWeight: '600',
    textAlign: 'center',
  },
  selectedTabText: {color: dailyColors.surface},
  pressed: {opacity: 0.7},
  metric: {
    fontSize: 14,
    fontWeight: '700',
    color: dailyColors.ink,
    marginTop: 14,
  },
  deltaRow: {marginTop: 8},
  delta: {
    fontSize: 25,
    fontWeight: '800',
    color: dailyColors.ink,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
  },
  message: {
    flexShrink: 1,
    fontSize: 13,
    color: dailyColors.muted,
    lineHeight: 18,
  },
  messageRow: {marginTop: 14},
  comparisonRow: {gap: 8, marginTop: 15},
  barValue: {
    fontSize: 14,
    color: dailyColors.ink,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  caption: {
    fontSize: 12,
    color: dailyColors.muted,
    lineHeight: 17,
    marginTop: 4,
  },
});
