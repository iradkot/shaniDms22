import React from 'react';
import Svg, {Circle} from 'react-native-svg';
import type {GlucoseBand} from './glucoseRangeBands';

interface RingProps {
  readonly bands: readonly {
    readonly label: GlucoseBand;
    readonly color: string;
    readonly percent: number;
  }[];
  readonly size: number | '100%';
  readonly separated?: boolean;
}

/** Normalise only the drawn arcs. The legend always shows the source percentages. */
export const GlucoseRangeRing = ({bands, size, separated}: RingProps) => {
  const visible = bands.filter(band => band.percent > 0);
  const total = visible.reduce((sum, band) => sum + band.percent, 0);
  const radius = separated ? 66 : 59;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 150 150"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {!separated && (
        <Circle
          cx={75}
          cy={75}
          r={radius}
          stroke="#E5EFEB"
          strokeWidth={14}
          fill="none"
        />
      )}
      {visible.map(band => {
        const length = (band.percent / total) * circumference;
        // Keep tiny non-zero bands visible, and never put a gap in a full ring.
        const gap =
          separated && visible.length > 1 ? Math.min(4, length / 3) : 0;
        const start = offset + gap / 2;
        offset += length;
        return (
          <Circle
            key={band.label}
            cx={75}
            cy={75}
            r={radius}
            stroke={band.color}
            strokeWidth={14}
            fill="none"
            strokeDasharray={`${length - gap} ${circumference}`}
            strokeDashoffset={-start}
            rotation={-90}
            origin="75, 75"
          />
        );
      })}
    </Svg>
  );
};
