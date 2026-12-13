import React from 'react';
import {Text, View} from 'react-native';
import type {
  DailyInsulinComparisonPresentation,
  DailyOverview,
} from '../../modules/dailyOverview';
import {DailyIcon} from './DailyIcon';
import {DailyMetrics} from './DailyMetrics';
import {DailyCoverageCard} from './DailyCoverageCard';
import type {DestinationLocale} from '../destinations';
import type {
  DailyOverviewCardId,
  StoredDailyOverviewPreferences,
} from '../personalization/types';
import {DAILY_OVERVIEW_COPY} from './copy';
import {RangeGraphic} from './DailyRangeGraphic';
import {DailyRangeCard} from './DailyRangeCard';
import {DailyInsulinCard} from './DailyInsulinCard';
import {dailyValueWithUnit} from './dailyOverviewPresentation';
import {
  dailyColors,
  dailyOverviewCardStyles as styles,
} from './dailyOverviewCardStyles';

export const dailyCardLabel = (
  id: DailyOverviewCardId,
  locale: DestinationLocale,
): string => {
  const copy = DAILY_OVERVIEW_COPY[locale];
  return {
    ranges: copy.ranges,
    mean: copy.mean,
    glucose: copy.metrics,
    insulin: copy.insulin,
    coverage: copy.coverage,
  }[id];
};

type DailyCard = DailyOverviewCardId | 'glucoseWithMean';

// The stored order still has five independently movable items. Only combine
// adjacent mean → glucose cards, never move a user's saved cards on upgrade.
export const dailyCardLayout = (
  ids: readonly DailyOverviewCardId[],
): DailyCard[] =>
  ids.flatMap<DailyCard>((id, index) => {
    if (id === 'mean' && ids[index + 1] === 'glucose') {
      return ['glucoseWithMean'];
    }
    return id === 'glucose' && ids[index - 1] === 'mean' ? [] : [id];
  });

export const DailyOverviewCard = ({
  id,
  overview,
  locale,
  rangeStyle,
  compact = false,
  insulinComparison,
}: {
  readonly id: DailyCard;
  readonly overview: DailyOverview;
  readonly locale: DestinationLocale;
  readonly rangeStyle: StoredDailyOverviewPreferences['rangeStyle'];
  readonly compact?: boolean;
  readonly insulinComparison?: DailyInsulinComparisonPresentation | undefined;
}) => {
  if (id === 'insulin') {
    return (
      <DailyInsulinCard
        overview={overview}
        locale={locale}
        comparison={insulinComparison}
        compact={compact}
      />
    );
  }
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && styles.rtlText;
  const row = [styles.row, rtl && styles.reverse];
  if (compact && id !== 'glucoseWithMean') {
    const summary = {
      ranges: overview.ranges
        ? `${dailyValueWithUnit(overview.ranges.targetPercent)}%`
        : '—',
      mean: dailyValueWithUnit(overview.meanGlucoseMgDl, ' mg/dL'),
      glucose: `${dailyValueWithUnit(
        overview.minimumGlucoseMgDl,
      )} – ${dailyValueWithUnit(overview.maximumGlucoseMgDl)} mg/dL`,
      coverage: dailyValueWithUnit(overview.coveragePercent, '%'),
    }[id];
    return (
      <View style={[row, styles.compact]}>
        {id === 'ranges' && overview.ranges ? (
          <RangeGraphic
            ranges={overview.ranges}
            variant={rangeStyle}
            miniature
          />
        ) : null}
        <Text style={[styles.compactValue, id === 'ranges' && styles.green]}>
          {summary}
        </Text>
      </View>
    );
  }

  if (id === 'ranges') {
    return (
      <DailyRangeCard
        overview={overview}
        locale={locale}
        rangeStyle={rangeStyle}
      />
    );
  }
  if (id === 'coverage') {
    return <DailyCoverageCard overview={overview} locale={locale} />;
  }
  const mean = {
    label: copy.mean,
    value: dailyValueWithUnit(overview.meanGlucoseMgDl),
    color: dailyColors.teal,
    unit: 'mg/dL',
    testID: 'daily-overview-mean',
  };
  const metrics = [
    {
      label: copy.minimum,
      value: dailyValueWithUnit(overview.minimumGlucoseMgDl),
      unit: 'mg/dL',
      testID: 'daily-overview-minimum',
    },
    {
      label: copy.maximum,
      value: dailyValueWithUnit(overview.maximumGlucoseMgDl),
      unit: 'mg/dL',
      testID: 'daily-overview-maximum',
    },
    {
      label: copy.cv,
      value: dailyValueWithUnit(overview.coefficientOfVariationPercent, '%'),
      testID: 'daily-overview-cv',
    },
  ];
  return (
    <View
      style={styles.card}
      testID={
        id === 'mean'
          ? 'daily-overview-mean-card'
          : 'daily-overview-glucose-metrics'
      }>
      <View style={row}>
        <View style={row}>
          <DailyIcon name="activity" color={dailyColors.teal} locale={locale} />
          <Text accessibilityRole="header" style={[styles.title, align]}>
            {copy.metrics}
          </Text>
        </View>
        <Text style={[styles.small, styles.ltrText]}>mg/dL</Text>
      </View>
      <DailyMetrics
        locale={locale}
        items={
          id === 'mean'
            ? [mean]
            : id === 'glucose'
            ? metrics
            : [mean, ...metrics]
        }
      />
    </View>
  );
};
