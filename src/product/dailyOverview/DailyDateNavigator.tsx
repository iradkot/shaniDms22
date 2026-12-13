import React, {
  createContext,
  memo,
  startTransition,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {localDayStart, moveLocalDay} from '../../modules/dailyOverview';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {DailyDayTransition} from './DailyDayTransition';
import {DailyIcon} from './DailyIcon';
import {dailyColors} from './dailyOverviewCardStyles';

export const DAY_SETTLE_MS = 120;

interface Cursor {
  readonly day: number;
  readonly move: (delta: -1 | 0 | 1) => void;
}

export const DailyDateContext = createContext<Cursor | null>(null);

// The picker observes every tap. Only a settled selection may start a read,
// even when taps reverse direction or React batches them.
export function useDailyDateNavigation(
  focusedDay: number | undefined,
  now: () => number,
) {
  const [selection, setSelection] = useState(() => ({
    day: focusedDay ?? localDayStart(now()),
    pending: false,
  }));
  useLayoutEffect(() => {
    if (focusedDay !== undefined) {
      setSelection(current =>
        current.day === focusedDay && !current.pending
          ? current
          : {day: focusedDay, pending: false},
      );
    }
  }, [focusedDay]);

  useEffect(() => {
    if (!selection.pending) {
      return;
    }
    const timer = setTimeout(() => {
      startTransition(() => {
        setSelection(current =>
          current === selection ? {...current, pending: false} : current,
        );
      });
    }, DAY_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [selection]);

  const cursor = useMemo<Cursor>(
    () => ({
      day: selection.day,
      move(delta) {
        const today = localDayStart(now());
        setSelection(current => {
          const day =
            delta === 0
              ? today
              : Math.min(moveLocalDay(current.day, delta), today);
          return day === current.day ? current : {day, pending: true};
        });
      },
    }),
    [selection.day, now],
  );

  return {cursor, browsing: selection.pending};
}

export const DailyDateNavigator = memo(function DailyDateNavigator({
  locale,
  todayStartMs,
  motionEnabled,
}: {
  readonly locale: DestinationLocale;
  readonly todayStartMs: number;
  readonly motionEnabled: boolean;
}) {
  const cursor = useContext(DailyDateContext);
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const direction = rtl && styles.rowReverse;
  const {width, fontScale} = useWindowDimensions();
  const compactDate = width / fontScale < 370;
  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-US', {
        weekday: 'long',
        year: 'numeric',
        month: compactDate ? 'numeric' : 'long',
        day: 'numeric',
      }),
    [locale, compactDate],
  );
  if (!cursor) {
    return null;
  }
  const {day: selectedDayStartMs, move} = cursor;
  const formattedDay = formatter.format(selectedDayStartMs);
  const isToday = selectedDayStartMs >= todayStartMs;
  return (
    <View
      style={[styles.dayControls, direction]}
      testID="daily-overview-day-controls">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.previous}
        onPress={() => move(-1)}
        style={({pressed}) => [styles.dayButton, pressed && styles.pressed]}
        testID="daily-overview-previous">
        <DailyIcon
          name="back"
          color={dailyColors.ink}
          locale={locale}
          size={22}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${formattedDay}, ${
          isToday ? copy.today : copy.returnToday
        }`}
        accessibilityState={{selected: isToday}}
        onPress={() => move(0)}
        style={({pressed}) => [
          styles.todayButton,
          direction,
          pressed && styles.pressed,
        ]}
        testID="daily-overview-today">
        <View style={styles.todaySlot}>
          <Text
            numberOfLines={1}
            testID="daily-overview-today-label"
            style={[styles.dayButtonText, isToday && styles.todaySelected]}>
            {isToday ? copy.today : copy.returnToday}
          </Text>
        </View>
        <View style={styles.dateViewport}>
          <DailyDayTransition
            dayStartMs={selectedDayStartMs}
            locale={locale}
            enabled={motionEnabled}>
            <Text
              numberOfLines={2}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.dayTitle, rtl && styles.dateRtl]}
              testID="daily-overview-selected-day">
              {formattedDay}
            </Text>
          </DailyDayTransition>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.next}
        accessibilityState={{disabled: isToday}}
        disabled={isToday}
        onPress={() => move(1)}
        style={({pressed}) => [
          styles.dayButton,
          isToday && styles.disabled,
          pressed && styles.pressed,
        ]}
        testID="daily-overview-next">
        <DailyIcon
          name="forward"
          color={dailyColors.ink}
          locale={locale}
          size={22}
        />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  rowReverse: {flexDirection: 'row-reverse'},
  pressed: {opacity: 0.72},
  disabled: {opacity: 0.45},
  dayControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: dailyColors.surface,
    borderRadius: 15,
    marginVertical: 10,
    minHeight: 46,
  },
  dayButton: {
    width: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayButtonText: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: '700',
    color: dailyColors.teal,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 16,
    overflow: 'hidden',
  },
  todayButton: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 5,
  },
  todaySlot: {minWidth: 82, alignItems: 'center'},
  dateViewport: {flex: 1, overflow: 'hidden', justifyContent: 'center'},
  dateRtl: {writingDirection: 'rtl'},
  todaySelected: {backgroundColor: dailyColors.subtle},
  dayTitle: {
    fontSize: 13,
    lineHeight: 17,
    includeFontPadding: false,
    fontWeight: '600',
    flexShrink: 1,
    color: dailyColors.ink,
    textAlign: 'center',
  },
});
