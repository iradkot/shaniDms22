import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {
  DailyInsulinComparisonPresentation,
  DailyOverview,
} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {DailyDetailsSheet} from './DailyDetailsSheet';
import {DailyIcon} from './DailyIcon';
import {DailyInsulinDetails} from './DailyInsulinDetails';
import {INSULIN_ACCENT, InsulinSplitGraphic} from './DailyInsulinGraphics';
import {DailyMetrics} from './DailyMetrics';
import {
  dailyColors,
  dailyOverviewCardStyles as card,
} from './dailyOverviewCardStyles';
import {
  formatBasalCoverage,
  formatInsulinUnits,
  recordedInsulinDisplay,
} from './dailyOverviewPresentation';

const dose = (
  id: string,
  label: string,
  amount: number | undefined,
  missingLabel?: string,
  percent?: number,
) => ({
  id,
  label,
  value: amount === undefined ? '—' : formatInsulinUnits(amount),
  missing: amount === undefined ? missingLabel : undefined,
  percent,
  testID: `daily-overview-insulin-${id}`,
});

/** The summary and expanded rows use the same labels, amounts and rounding. */
const insulinRows = (
  display: ReturnType<typeof recordedInsulinDisplay>,
  locale: DestinationLocale,
) => {
  const copy = DAILY_OVERVIEW_COPY[locale];
  const {primary, hasTotal, showEstimatedBasal} = display;
  const main =
    primary && (hasTotal || primary.id === 'recorded-subtotal')
      ? dose(primary.id, copy[primary.label], primary.value)
      : undefined;
  const basal = dose(
    'basal',
    showEstimatedBasal || !display.basalComplete
      ? copy.recordedBasal
      : copy.basal,
    display.basal,
    copy.basalUnknown,
    display.basalPercent,
  );
  const bolus =
    primary?.id === 'recorded-bolus'
      ? dose(primary.id, copy[primary.label], primary.value)
      : dose(
          'bolus',
          copy.bolus,
          display.bolus,
          copy.componentUnknown,
          display.bolusPercent,
        );
  const rows = [
    ...(main ? [main] : []),
    ...(showEstimatedBasal
      ? [dose('estimated-basal', copy.estimatedBasal, display.estimatedBasal)]
      : []),
    basal,
    bolus,
  ];
  // When an estimated total is shown, its two parts must share its basis.
  const highlight = primary?.id === 'recorded-basal' ? 'basal' : primary?.id;
  const summary = rows
    .filter(item => !(hasTotal && showEstimatedBasal && item.id === 'basal'))
    .map(item =>
      item.id === highlight ? {...item, color: INSULIN_ACCENT} : item,
    );
  return {rows, summary};
};

export const DailyInsulinCard = ({
  overview,
  locale,
  comparison,
  compact = false,
}: {
  readonly overview: DailyOverview;
  readonly locale: DestinationLocale;
  readonly comparison?: DailyInsulinComparisonPresentation | undefined;
  readonly compact?: boolean;
}) => {
  const [expanded, setExpanded] = useState(false);
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && card.rtlText;
  const row = [card.row, rtl && card.reverse];
  const insulin = recordedInsulinDisplay(overview.insulinSummary);
  const {primary, hasTotal, split} = insulin;
  if (compact) {
    return (
      <View style={row}>
        {split ? (
          <InsulinSplitGraphic insulin={split} miniature rtl={rtl} />
        ) : null}
        <Text style={[card.compactValue, align]}>
          {!hasTotal && primary?.id !== 'estimated-basal'
            ? copy.totalUnavailable
            : primary
            ? `${copy[primary.label]} · ${formatInsulinUnits(primary.value)}`
            : copy.noData}
        </Text>
      </View>
    );
  }
  const {rows, summary} = insulinRows(insulin, locale);
  const partial = Boolean(primary && !insulin.basalComplete);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={copy.detailsCompare}
        accessibilityState={{expanded}}
        testID="daily-overview-insulin-details"
        style={({pressed}) => [
          card.card,
          styles.body,
          pressed && styles.pressed,
        ]}
        onPress={() => setExpanded(true)}>
        <View style={row}>
          <DailyIcon name="insulin" locale={locale} color={INSULIN_ACCENT} />
          <Text
            accessibilityRole="header"
            style={[card.title, styles.title, align]}>
            {copy.insulin}
          </Text>
          <Text
            style={[card.small, styles.meta, hasTotal && styles.link, align]}>
            {hasTotal ? copy.detailsCompare : copy.totalUnavailable}
          </Text>
          <DailyIcon
            name="forward"
            locale={locale}
            color={dailyColors.muted}
            size={16}
          />
        </View>
        {primary ? (
          <View testID="daily-overview-insulin-metrics">
            <DailyMetrics locale={locale} items={summary} />
          </View>
        ) : (
          <Text style={[card.small, align]}>{copy.insulinUnavailable}</Text>
        )}
        {partial ? (
          <View style={[row, styles.footer]}>
            <View style={[row, styles.hint]}>
              <DailyIcon
                name="info"
                locale={locale}
                color={dailyColors.warning}
                size={15}
              />
              <Text style={[card.small, styles.warning, align]}>
                {insulin.basal === undefined
                  ? copy.basalUnknown
                  : copy.partialBasal}
              </Text>
              {insulin.basalCoveragePercent !== undefined ? (
                <Text style={[card.small, styles.warning, card.ltrText]}>
                  {formatBasalCoverage(insulin.basalCoveragePercent)}
                </Text>
              ) : null}
            </View>
            {!hasTotal ? (
              <Text style={[card.small, styles.link, align]}>
                {copy.detailsCompare}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      <DailyDetailsSheet
        locale={locale}
        title={copy.insulin}
        visible={expanded}
        onClose={() => setExpanded(false)}>
        <DailyInsulinDetails
          locale={locale}
          overview={overview}
          insulin={insulin}
          rows={rows}
          comparison={comparison}
        />
      </DailyDetailsSheet>
    </>
  );
};

const styles = StyleSheet.create({
  body: {paddingVertical: 14},
  pressed: {opacity: 0.82},
  title: {flex: 1},
  meta: {flexShrink: 1},
  link: {fontWeight: '700', color: dailyColors.teal},
  footer: {
    borderTopColor: dailyColors.line,
    borderTopWidth: 1,
    paddingTop: 9,
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  hint: {gap: 5, justifyContent: 'flex-start', flexShrink: 1, flexWrap: 'wrap'},
  warning: {color: dailyColors.warning, flexShrink: 1},
});
