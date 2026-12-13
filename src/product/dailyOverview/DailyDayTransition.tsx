import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AccessibilityInfo, Animated, Easing, Platform} from 'react-native';
import type {DestinationLocale} from '../destinations';

export function useDailyMotionEnabled() {
  const [motionEnabled, setMotionEnabled] = useState(false);
  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => {
        pending = false;
        setMotionEnabled(!enabled);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (pending) {
          setMotionEnabled(!enabled);
        }
      })
      .catch(() => undefined);
    return () => {
      pending = false;
      subscription?.remove();
    };
  }, []);

  return motionEnabled;
}

/** Only the date moves. The navigation controls and card layout stay put. */
export function DailyDayTransition({
  dayStartMs,
  locale,
  enabled,
  children,
}: {
  readonly dayStartMs: number;
  readonly locale: DestinationLocale;
  readonly enabled: boolean;
  readonly children: React.ReactNode;
}) {
  const previous = useRef(dayStartMs);
  const [offset] = useState(() => new Animated.Value(0));
  const motion = useMemo(
    () => ({
      transform: [
        {
          translateX: offset.interpolate({
            inputRange: [-1, 1],
            outputRange: [-32, 32],
          }),
        },
      ],
      opacity: offset.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: [0, 1, 0],
      }),
    }),
    [offset],
  );

  useLayoutEffect(() => {
    const direction = Math.sign(dayStartMs - previous.current);
    previous.current = dayStartMs;
    if (direction === 0 || !enabled) {
      offset.setValue(0);
      return;
    }
    offset.setValue(locale === 'he' ? -direction : direction);
    const animation = Animated.timing(offset, {
      toValue: 0,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [dayStartMs, enabled, locale, offset]);

  return (
    <Animated.View testID="daily-overview-date-transition" style={motion}>
      {children}
    </Animated.View>
  );
}
