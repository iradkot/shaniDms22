import React from 'react';
import Svg, {Circle, Line, Path, Rect, Text as Label} from 'react-native-svg';
import {historyWidth, horizon, type outlook} from './outlook';
import type {LoadPoint} from '../../../utils/chartLoadSeries.utils';
import type {TrendsRangeThresholds} from '../../../modules/trends';
import {
  at,
  glucoseColor,
  hour,
  scale,
  type Marker,
  type Series,
  type WindowState,
} from './timeline';

export const purple = '#d1a4ff',
  blue = '#56d7ff',
  ghost = '#acbcff',
  muted = '#bfcee4';
export function clock(t: number) {
  const d = new Date(t);
  return [d.getHours(), d.getMinutes()]
    .map(v => String(v).padStart(2, '0'))
    .join(':');
}
export function stamp(t: number) {
  const d = new Date(t);
  return d.getDate() + '/' + (d.getMonth() + 1) + ' ' + clock(t);
}
const fmt = (x: number) => x.toFixed(2);
function trace(
  points: LoadPoint[],
  x: (t: number) => number,
  y: (v: number) => number,
  gap: number,
  color: (v: number) => string,
  dashed = false,
) {
  const paths = new Map<string, string[]>();
  let prev: LoadPoint | undefined;
  for (const p of points) {
    const c = color(p.y),
      list = paths.get(c) ?? [];
    const xy = (a: LoadPoint) => fmt(x(a.x)) + ' ' + fmt(y(a.y));
    const segment = prev && p.x - prev.x <= gap ? prev : p;
    list.push('M' + xy(segment) + 'L' + xy(p) + (segment === p ? 'h0.2' : ''));
    paths.set(c, list);
    prev = p;
  }
  return Array.from(paths, ([stroke, d]) => (
    <Path
      key={stroke}
      d={d.join('')}
      stroke={stroke}
      fill="none"
      strokeLinecap="round"
      opacity={dashed ? 0.72 : 1}
      strokeWidth={dashed ? 1.6 : 2.4}
      {...(dashed ? {strokeDasharray: '4 4'} : {})}
    />
  ));
}
// One path per colour keeps every sensor observation visible without mounting
// hundreds of native views on each drag.
function dots(
  points: LoadPoint[],
  x: (t: number) => number,
  y: (v: number) => number,
  color: (v: number) => string,
  radius: number,
) {
  const groups = new Map<string, string[]>();
  for (const p of points) {
    const c = color(p.y),
      parts = groups.get(c) ?? [];
    parts.push('M' + fmt(x(p.x)) + ' ' + fmt(y(p.y)) + 'h0.01');
    groups.set(c, parts);
  }
  return Array.from(groups, ([c, parts]) => (
    <Path
      key={c}
      d={parts.join('')}
      stroke={c}
      strokeWidth={radius * 2}
      strokeLinecap="round"
      fill="none"
    />
  ));
}
function projection(
  points: LoadPoint[],
  anchor: LoadPoint | undefined,
  x: (t: number) => number,
  y: (v: number) => number,
  c: string,
) {
  if (!points.length) {
    return null;
  }
  const line = anchor ? [anchor, ...points] : points;
  return (
    <>
      <Path
        d={line
          .map((p, i) => (i ? 'L' : 'M') + fmt(x(p.x)) + ' ' + fmt(y(p.y)))
          .join('')}
        fill="none"
        stroke={c}
        strokeWidth={1.6}
        strokeDasharray="3 3"
      />
      {points.map(p => (
        <Circle
          key={p.x}
          cx={x(p.x)}
          cy={y(p.y)}
          r={2.1}
          stroke={c}
          strokeWidth={1.4}
          fill="#132233"
        />
      ))}
    </>
  );
}
interface Props {
  preview: ReturnType<typeof outlook>;
  showFuture: boolean;
  width: number;
  height: number;
  window: WindowState;
  data: Series;
  thresholds: TrendsRangeThresholds;
  gap: number;
  limit: number;
  history: number;
  lens: boolean;
  compare: boolean;
  combined: boolean;
  markers: Marker[];
  related: ReadonlySet<Marker> | undefined;
  selectedMarker: Marker | undefined;
}
export const plotBottom = (combined: boolean) => (combined ? 174 : 124);
export function Plot({
  width,
  height,
  window: {span, end, cursor},
  data,
  thresholds: r,
  gap,
  lens,
  compare,
  combined,
  markers,
  related,
  selectedMarker,
  showFuture,
  preview,
}: Props) {
  const start = end - span,
    bottom = plotBottom(combined);
  const range = historyWidth(showFuture),
    right = 32 + range;
  const x = (a: number) =>
      a > end
        ? right + ((a - end) / horizon) * (336 - right)
        : 32 + range * scale((a - start) / span, lens),
    cx = x(cursor);
  const inside = (p: LoadPoint) => p.x >= start && p.x <= end;
  const bg = data.glucose.filter(inside);
  const prior = compare
    ? data.glucose.map(p => ({...p, x: p.x + 24 * hour})).filter(inside)
    : [];
  const max =
    Math.ceil(
      Math.max(
        200,
        r.targetMaxMgDl + 25,
        ...bg.map(p => p.y),
        ...prior.map(p => p.y),
        ...(showFuture ? preview.glucose.map(p => p.y) : []),
      ) / 25,
    ) * 25;
  const y = (v: number) => bottom - (v / max) * (bottom - 4);
  const ticks: number[] = [start],
    step =
      [0.25, 0.5, 1, 2, 3, 4, 6, 12].find(h => h * hour >= span / 6)! * hour;
  const offset = new Date(start).getTimezoneOffset() * 60000;
  for (
    let t = Math.ceil((start - offset) / step) * step + offset;
    t < end;
    t += step
  ) {
    if (x(t) - x(ticks[ticks.length - 1]!) > 46 && right - x(t) > 46) {
      ticks.push(t);
    }
  }
  ticks.push(end);
  if (showFuture) {
    ticks.push(end + horizon);
  }
  const radius = Math.max(
    1.55,
    Math.min(3.5, ((range * (hour / 12)) / span) * 0.36),
  );
  const cursorGlucose = at(bg, cursor);
  return (
    <Svg
      width={width}
      height={height}
      preserveAspectRatio="none"
      viewBox="0 0 360 334">
      <Rect
        x={32}
        width={304}
        y={y(r.targetMaxMgDl)}
        height={y(r.targetMinMgDl) - y(r.targetMaxMgDl)}
        fill="#234144"
      />
      {showFuture && (
        <Rect
          x={right}
          y={0}
          width={336 - right}
          height={304}
          fill="#c1b2ff"
          opacity={0.095}
        />
      )}
      {lens && (
        <Rect
          x={32 + range * 0.24}
          width={range * 0.52}
          y={0}
          height={304}
          fill={ghost}
          opacity={0.09}
        />
      )}
      {ticks.map(t => (
        <React.Fragment key={t}>
          <Line x1={x(t)} x2={x(t)} y1={5} y2={304} stroke="#354459" />
          <Label
            x={x(t)}
            y={325}
            fill={muted}
            textAnchor="middle"
            fontSize={12}>
            {t > end ? '+30′' : clock(t)}
          </Label>
        </React.Fragment>
      ))}
      {[max, r.targetMaxMgDl, r.targetMinMgDl].map(v => (
        <React.Fragment key={v}>
          <Line
            x1={32}
            x2={336}
            y1={y(v)}
            y2={y(v)}
            stroke="#54667e"
            strokeDasharray="4 4"
          />
          <Label
            x={27}
            y={y(v) + 8}
            fill={muted}
            fontSize={11}
            textAnchor="end">
            {v}
          </Label>
        </React.Fragment>
      ))}
      {compare && trace(prior, x, y, gap, () => ghost, true)}
      {dots(bg, x, y, () => '#132233', radius * 1.12)}
      {dots(bg, x, y, v => glucoseColor(v, r), radius)}
      {showFuture && projection(preview.glucose, at(bg, end), x, y, '#c1b2ff')}
      {markers.map((m, i) => {
        const cy = bottom + (m.kind === 'carb' ? 11 : 27),
          c = m.kind === 'carb' ? blue : purple;
        const highlighted = related?.has(m) ?? selectedMarker === m;
        const alpha = related && !highlighted ? 0.32 : 1;
        const crowded = markers.some(
          n =>
            n !== m &&
            n.kind === m.kind &&
            Math.abs(x(n.time) - x(m.time)) < 16,
        );
        return (
          <React.Fragment key={i}>
            {highlighted && (
              <Circle
                testID={'explorer-highlight-' + i}
                cx={x(m.time)}
                cy={cy}
                r={crowded ? 5.5 : 9.8}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.3}
              />
            )}
            <Circle
              cx={x(m.time)}
              cy={cy}
              r={crowded ? 3.5 : 8}
              fill={c}
              opacity={alpha}
            />
            {!crowded && (
              <Label
                x={x(m.time)}
                y={cy + 4}
                fontSize={11}
                fill="#091427"
                textAnchor="middle">
                {i + 1}
              </Label>
            )}
          </React.Fragment>
        );
      })}
      {[data.iobPoints, data.cobPoints].map((series, i) => {
        const pts = series.filter(inside),
          color = i ? blue : purple;
        const base = combined || i ? 303 : 226,
          laneHeight = combined ? 88 : 64;
        const hi = Math.max(
          i ? 50 : 5,
          Math.ceil(Math.max(...pts.map(p => p.y))),
        );
        const lo = Math.min(0, Math.floor(Math.min(...pts.map(p => p.y))));
        const project = (v: number) =>
          base - ((v - lo) * laneHeight) / (hi - lo);
        const p = at(pts, cursor);
        const bars = pts
          .map(
            a =>
              'M' +
              fmt(x(a.x)) +
              ' ' +
              fmt(project(0)) +
              'V' +
              fmt(project(a.y)),
          )
          .join('');
        return (
          <React.Fragment key={i}>
            <Line
              x1={32}
              x2={336}
              y1={project(0)}
              y2={project(0)}
              stroke="#55657e"
            />
            <Label
              x={29}
              y={base - laneHeight + 10 + (combined ? i * 16 : 0)}
              fontSize={10}
              fill={color}
              textAnchor="end">
              {hi + (i ? ' g' : ' U')}
            </Label>
            {lo < 0 && (
              <Label
                x={29}
                y={base}
                fontSize={10}
                fill={color}
                textAnchor="end">
                {lo}
              </Label>
            )}
            {!!bars && (
              <Path
                d={bars}
                stroke={color}
                strokeWidth={Math.min(5, 190 / pts.length)}
                opacity={0.42}
              />
            )}
            {trace(
              pts,
              x,
              project,
              15 * 60000,
              () => color,
              combined && i === 1,
            )}
            {showFuture &&
              projection(
                preview.loads[i] ?? [],
                at(pts, end),
                x,
                project,
                color,
              )}
            {p && (
              <Circle
                cx={cx}
                cy={project(p.y)}
                r={4}
                stroke="#101b2e"
                strokeWidth={2}
                fill={color}
              />
            )}
          </React.Fragment>
        );
      })}
      <Line x1={cx} x2={cx} y1={2} y2={307} stroke="white" strokeWidth={1.25} />
      {cursorGlucose && (
        <Circle
          cx={cx}
          cy={y(cursorGlucose.y)}
          r={5}
          fill={glucoseColor(cursorGlucose.y, r)}
          stroke="white"
        />
      )}
    </Svg>
  );
}
export function Navigator({
  width,
  window: {end, span},
  limit,
  history,
  data,
  thresholds,
  gap,
}: Props) {
  const start = limit - history,
    x = (t: number) => 9 + (342 * (t - start)) / history;
  const pts = data.glucose.filter(p => p.x >= start),
    max = Math.max(220, ...pts.map(p => p.y));
  const left = x(end - span),
    right = x(end);
  return (
    <Svg width={width} height={(width * 76) / 360} viewBox="0 0 360 76">
      <Rect x={9} y={9} width={342} height={40} rx={5} fill="#0a1423" />
      {trace(
        pts,
        x,
        v => 48 - (38 * v) / max,
        gap,
        v => glucoseColor(v, thresholds),
      )}
      <Rect
        x={9}
        width={Math.max(0, left - 9)}
        y={9}
        height={40}
        fill="#0a1423"
        opacity={0.64}
      />
      <Rect
        x={right}
        width={Math.max(0, 351 - right)}
        y={9}
        height={40}
        fill="#0a1423"
        opacity={0.64}
      />
      <Rect
        x={left}
        width={right - left}
        y={9}
        height={40}
        stroke={ghost}
        fill={ghost}
        fillOpacity={0.14}
      />
      {[left, right].map(v => (
        <Rect
          key={v}
          x={v - 3}
          y={7}
          width={6}
          height={44}
          rx={3}
          fill={ghost}
        />
      ))}
      <Label x={9} y={68} fill={muted} fontSize={12}>
        {stamp(start)}
      </Label>
      <Label x={351} y={68} textAnchor="end" fill={muted} fontSize={12}>
        {stamp(limit)}
      </Label>
    </Svg>
  );
}
