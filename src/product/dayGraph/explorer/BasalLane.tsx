import React from 'react';
import {Circle, Line, Path, Text as Label} from 'react-native-svg';
import type {Series} from './timeline';
export const basalColor = '#86baff';
export function basalAt(segments: Series['basal'], time: number) {
  return segments.find(s => s.startMs <= time && time < s.endMs);
}
export function BasalLane({
  segments,
  start,
  end,
  cursor,
  x,
}: {
  segments: Series['basal'];
  start: number;
  end: number;
  cursor: number;
  x: (time: number) => number;
}) {
  const visible = segments.filter(s => s.startMs <= end && s.endMs > start);
  const max = Math.max(1, ...visible.map(s => s.rate));
  const y = (rate: number) => 358 - (30 * rate) / max;
  const point = basalAt(visible, cursor);
  const path = visible
    .map((s, i) => {
      const left = x(Math.max(start, s.startMs)),
        right = x(Math.min(end, s.endMs));
      return (
        (visible[i - 1]?.endMs === s.startMs
          ? 'V' + y(s.rate)
          : 'M' + left + ' ' + y(s.rate)) +
        'H' +
        right
      );
    })
    .join('');
  return (
    <>
      <Line x1={32} x2={336} y1={358} y2={358} stroke="#55657e" />
      <Label x={29} y={336} textAnchor="end" fill={basalColor} fontSize={10}>
        {visible.length ? Number(max.toFixed(2)) : '—'}
      </Label>
      <Label x={29} y={357} textAnchor="end" fill={basalColor} fontSize={10}>
        U/h
      </Label>
      {!!path && (
        <Path
          testID="explorer-basal-path"
          d={path}
          fill="none"
          stroke={basalColor}
          strokeWidth={2}
        />
      )}
      {point && (
        <Circle
          cx={x(cursor)}
          cy={y(point.rate)}
          r={4}
          fill={basalColor}
          stroke="white"
        />
      )}
    </>
  );
}
