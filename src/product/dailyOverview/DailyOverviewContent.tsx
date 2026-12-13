import React from 'react';
import {StyleSheet, View} from 'react-native';
import type {
  DailyInsulinComparisonPresentation,
  DailyOverview,
} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {
  DEFAULT_DAILY_OVERVIEW_PREFERENCES,
  type StoredDailyOverviewPreferences,
} from '../personalization/types';
import {DailyCardPlaceholder} from './DailyCardPlaceholder';
import {dailyCardLayout, DailyOverviewCard} from './DailyOverviewCards';

const StableDailyCard = React.memo(DailyOverviewCard);

/** Both Home and the date browser supply their own already-loaded snapshot. */
export function DailyOverviewContent({
  preferences = DEFAULT_DAILY_OVERVIEW_PREFERENCES,
  locale,
  overview,
  insulinComparison,
  children,
}: {
  readonly preferences?: StoredDailyOverviewPreferences | undefined;
  readonly locale: DestinationLocale;
  readonly overview: DailyOverview | undefined;
  readonly insulinComparison?: DailyInsulinComparisonPresentation | undefined;
  readonly children?: React.ReactNode;
}) {
  return (
    <View
      testID={
        overview ? 'daily-overview-content' : 'daily-overview-placeholders'
      }
      style={styles.cards}
      accessibilityState={{busy: !overview}}>
      {overview ? children : null}
      {dailyCardLayout(preferences.cardOrder).map(id =>
        overview ? (
          <View key={id} testID={`daily-overview-card-${id}`}>
            <StableDailyCard
              id={id}
              overview={overview}
              locale={locale}
              rangeStyle={preferences.rangeStyle}
              insulinComparison={
                id === 'insulin' ? insulinComparison : undefined
              }
            />
          </View>
        ) : (
          <DailyCardPlaceholder
            key={id}
            id={id}
            locale={locale}
            rangeStyle={preferences.rangeStyle}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({cards: {gap: 10}});
