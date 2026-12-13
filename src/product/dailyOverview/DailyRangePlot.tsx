import React, {memo, useLayoutEffect} from 'react';
import Animated, {
  cancelAnimation,
  useAnimatedProps,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {Circle, Line} from 'react-native-svg';
import {rangeArc, RING_RADIUS} from '../ui/glucoseRangeGeometry';
import {RANGE_DURATION_MS, type RangePlotProps} from './dailyRangeMotion';

const Arc = Animated.createAnimatedComponent(Circle);
const Segment = Animated.createAnimatedComponent(Line);
interface PartProps {
  readonly frame: SharedValue<number[]>;
  readonly index: number;
  readonly color: string;
}

const RingArc = memo(function RingArc({frame, index, color}: PartProps) {
  const animatedProps = useAnimatedProps(() =>
    rangeArc(frame.value, index, true),
  );
  return (
    <Arc
      cx={75}
      cy={75}
      r={RING_RADIUS}
      stroke={color}
      strokeWidth={14}
      fill="none"
      rotation={-90}
      origin="75, 75"
      animatedProps={animatedProps}
    />
  );
});

const BarSegment = memo(function BarSegment({frame, index, color}: PartProps) {
  const animatedProps = useAnimatedProps(() => ({
    x1: (frame.value[index] ?? 0) * 100,
    x2: (frame.value[index + 1] ?? 0) * 100,
  }));
  return (
    <Segment
      y1={7.5}
      y2={7.5}
      stroke={color}
      strokeWidth={15}
      animatedProps={animatedProps}
    />
  );
});

// One UI-thread clock drives all three segments. Keep zero-length segments
// mounted so entering or leaving a 0% band never rebuilds the SVG mid-flight.
export const DailyRangePlot = memo(function DailyRangePlot({
  edges,
  motion,
  bands,
  variant,
  size,
}: RangePlotProps) {
  const frame = useSharedValue(motion.current ?? edges);
  useLayoutEffect(() => {
    if (!motion.current) {
      frame.value = edges;
    } else {
      cancelAnimation(frame);
      frame.value = withTiming(edges, {duration: RANGE_DURATION_MS});
    }
    motion.current = edges;
  }, [edges, frame, motion]);
  useLayoutEffect(
    () => () => {
      // Snapshot once on removal, never round-trip through React for each frame.
      motion.current = frame.value;
    },
    [frame, motion],
  );
  const ring = variant === 'ring';
  const Part = ring ? RingArc : BarSegment;
  return (
    <Svg
      width={ring ? size : '100%'}
      height={ring ? size : '100%'}
      viewBox={ring ? '0 0 150 150' : '0 0 100 15'}
      preserveAspectRatio={ring ? 'xMidYMid meet' : 'none'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {bands.map((band, index) => (
        <Part key={band.label} color={band.color} index={index} frame={frame} />
      ))}
    </Svg>
  );
});
