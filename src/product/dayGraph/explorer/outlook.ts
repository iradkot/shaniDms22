import type {GlucoseForecastSnapshot} from '../../../modules/glucoseForecast';
import type {LoadPoint} from '../../../utils/chartLoadSeries.utils';
import {at, hour, type Marker, type Series} from './timeline';

const minute = 60000;
export const horizon = hour / 2;
export const futureWidth = 62;
export const historyWidth = (show: boolean) => 304 - (show ? futureWidth : 0);

// Display-only trend. Require a fresh, uninterrupted falling segment after
// the last relevant input. Never mix projections into the observed series.
export function fallingTrend(
  points: LoadPoint[],
  markers: Marker[],
  kind: Marker['kind'],
  now: number,
): LoadPoint[] {
  const last = at(points, now);
  if (!last || last.y <= 0) {
    return [];
  }
  const recent = markers.filter(m => m.kind === kind && m.time <= now);
  const after = Math.max(
    recent[recent.length - 1]?.time ?? -Infinity,
    now - 25 * minute,
  );
  const samples = points.filter(p => p.x >= after && p.x <= now);
  const first = samples[0];
  if (
    !first ||
    samples.length < 3 ||
    last.x - first.x < 10 * minute ||
    first.y <= last.y
  ) {
    return [];
  }
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!,
      b = samples[i]!;
    if (b.x <= a.x || b.x - a.x > 10 * minute || b.y > a.y) {
      return [];
    }
  }
  const rate = (first.y - last.y) / (last.x - first.x);
  return Array.from({length: 6}, (_, i) => {
    const x = now + (i + 1) * 5 * minute;
    return {x, y: Math.max(0, last.y - rate * (x - last.x))};
  });
}
export function outlook(
  data: Series,
  forecast: GlucoseForecastSnapshot | undefined,
  now: number,
  loadsReady: boolean,
) {
  const loop = forecast?.series.find(s => s.id === 'loop');
  const glucose =
    loop?.points
      .filter(
        p => p.ts > now && p.ts <= now + horizon && Number.isFinite(p.sgv),
      )
      .map(p => ({x: p.ts, y: p.sgv})) ?? [];
  return {
    glucose,
    loads: loadsReady
      ? [
          fallingTrend(data.iobPoints, data.markers, 'bolus', now),
          fallingTrend(data.cobPoints, data.markers, 'carb', now),
        ]
      : [[], []],
  };
}

// Snap to a supplied reading, including "now" at the left boundary.
export function forecastAt(points: LoadPoint[], limit: number, time: number) {
  return points.reduce<LoadPoint | undefined>(
    (best, p) =>
      Math.abs(p.x - time) < Math.abs((best?.x ?? limit) - time) ? p : best,
    undefined,
  );
}
