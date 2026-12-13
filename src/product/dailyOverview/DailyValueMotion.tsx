import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  type TextProps,
} from 'react-native';

// The number is always the actual measurement. Animate only its presentation.
function useValueStyle(day: number | undefined, enabled: boolean) {
  const previous = useRef(day);
  const [progress] = useState(() => new Animated.Value(1));
  useLayoutEffect(() => {
    const changed =
      day !== undefined &&
      previous.current !== undefined &&
      previous.current !== day;
    if (day !== undefined) {
      previous.current = day;
    }
    if (!enabled || !changed) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      easing: Easing.out(Easing.cubic),
      duration: 220,
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [day, enabled, progress]);
  return useMemo(
    () =>
      enabled
        ? {
            opacity: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [0.65, 1],
            }),
            transform: [
              {
                translateY: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [4, 0],
                }),
              },
            ],
          }
        : undefined,
    [enabled, progress],
  );
}

const ValueStyle = createContext<ReturnType<typeof useValueStyle>>(undefined);

export function DailyValueMotion({
  day,
  enabled,
  children,
}: {
  readonly day: number | undefined;
  readonly enabled: boolean;
  readonly children: React.ReactNode;
}) {
  const style = useValueStyle(day, enabled);
  return (
    <ValueStyle.Provider value={day === undefined ? undefined : style}>
      {children}
    </ValueStyle.Provider>
  );
}

export function DailyValueText({style, ...props}: TextProps) {
  const motion = useContext(ValueStyle);
  return motion ? (
    <Animated.Text {...props} style={[style, motion]} />
  ) : (
    <Text {...props} style={style} />
  );
}

export function DailyHeroMotion({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const style = useContext(ValueStyle);
  return (
    <Animated.View
      testID="daily-overview-tir-value-motion"
      style={[styles.valueBox, style]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({valueBox: {maxWidth: '100%'}});
