import React from 'react';
import Svg, {Circle} from 'react-native-svg';
import {rangeArc, rangeEdges, RING_RADIUS} from './glucoseRangeGeometry';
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
  const edges = rangeEdges(visible.map(band => band.percent));
  const radius = separated ? RING_RADIUS : 59;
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
      {visible.map((band, index) => {
        const {strokeDasharray, strokeDashoffset} = rangeArc(
          edges,
          index,
          !!separated,
        );
        return (
          <Circle
            key={band.label}
            cx={75}
            cy={75}
            r={radius}
            stroke={band.color}
            strokeWidth={14}
            fill="none"
            strokeDasharray={strokeDasharray.join(' ')}
            strokeDashoffset={strokeDashoffset}
            rotation={-90}
            origin="75, 75"
          />
        );
      })}
    </Svg>
  );
};
