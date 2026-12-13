import React, {memo, useLayoutEffect, useRef} from 'react';
import {rangeArc, RING_RADIUS} from '../ui/glucoseRangeGeometry';
import {RANGE_DURATION_MS, type RangePlotProps} from './dailyRangeMotion';

// Only update the SVG attributes. React does not need to reconcile every frame.
export const DailyRangePlot = memo(function DailyRangePlot({
  edges,
  motion,
  bands,
  variant,
  size,
}: RangePlotProps) {
  const svg = useRef<SVGSVGElement>(null);
  const ring = variant === 'ring';
  useLayoutEffect(() => {
    const shapes = svg.current!.children;
    const draw = (frame: number[]) => {
      motion.current = frame;
      for (let i = 0; i < shapes.length; i++) {
        const shape = shapes[i]!;
        if (ring) {
          const arc = rangeArc(frame, i, true);
          shape.setAttribute('stroke-dasharray', arc.strokeDasharray.join(' '));
          shape.setAttribute('stroke-dashoffset', String(arc.strokeDashoffset));
          shape.setAttribute('stroke-opacity', String(arc.strokeOpacity));
        } else {
          shape.setAttribute('x1', String(frame[i]! * 100));
          shape.setAttribute('x2', String(frame[i + 1]! * 100));
        }
      }
    };
    const from = motion.current;
    if (!from || edges.every((edge, i) => edge === from[i])) {
      draw(edges);
      return;
    }
    draw(from);
    const start = performance.now();
    let id: number;
    const tick = (now: number) => {
      const t = Math.max(0, (now - start) / RANGE_DURATION_MS);
      if (t >= 1) {
        draw(edges);
        return;
      }
      // Match Reanimated's default quadratic ease-in-out.
      const progress = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
      draw(edges.map((end, i) => from[i]! + (end - from[i]!) * progress));
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [edges, motion, ring]);
  return (
    <svg
      ref={svg}
      aria-hidden="true"
      width={ring ? size : '100%'}
      height={ring ? size : '100%'}
      viewBox={ring ? '0 0 150 150' : '0 0 100 15'}
      preserveAspectRatio={ring ? 'xMidYMid meet' : 'none'}>
      {bands.map(band =>
        ring ? (
          <circle
            key={band.label}
            cx={75}
            cy={75}
            r={RING_RADIUS}
            stroke={band.color}
            strokeWidth={14}
            fill="none"
            transform="rotate(-90 75 75)"
          />
        ) : (
          <line
            key={band.label}
            y1={7.5}
            y2={7.5}
            stroke={band.color}
            strokeWidth={15}
          />
        ),
      )}
    </svg>
  );
});
