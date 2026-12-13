import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AccessibilityInfo, Animated, Easing, Platform} from 'react-native';
import type {DestinationLocale} from '../destinations';

/** Move only the incoming day. Never retain outgoing values under a new date. */
export function DailyDayTransition({
  dayStartMs,
  locale,
  children,
}: {
  readonly dayStartMs: number;
  readonly locale: DestinationLocale;
  readonly children: React.ReactNode;
}) {
  const previous = useRef(dayStartMs);
  const reduceMotion = useRef(true);
  const [offset] = useState(() => new Animated.Value(0));
  const motion = useMemo(
    () => ({
      transform: [
        {
          translateX: offset.interpolate({
            inputRange: [-1, 1],
            outputRange: [-14, 14],
          }),
        },
      ],
      opacity: offset.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: [0.62, 1, 0.62],
      }),
    }),
    [offset],
  );

  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => {
        pending = false;
        reduceMotion.current = enabled;
        if (enabled) {
          offset.setValue(0);
        }
      },
    );
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (pending) {
          reduceMotion.current = enabled;
        }
      })
      .catch(() => undefined);
    return () => {
      pending = false;
      subscription?.remove();
    };
  }, [offset]);

  useLayoutEffect(() => {
    const direction = Math.sign(dayStartMs - previous.current);
    previous.current = dayStartMs;
    if (direction === 0 || reduceMotion.current) {
      offset.setValue(0);
      return;
    }
    offset.setValue(locale === 'he' ? -direction : direction);
    const animation = Animated.timing(offset, {
      toValue: 0,
      duration: 190,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [dayStartMs, locale, offset]);

  return (
    <Animated.View testID="daily-overview-transition" style={motion}>
      {children}
    </Animated.View>
  );
}
