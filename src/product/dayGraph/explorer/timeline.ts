import {
  buildBasalDeliveryTimeline,
  type BasalDeliverySegment,
} from '../../../utils/insulin.utils/basalDeliveryTimeline';
import type {DayGraphModel} from '../../../modules/dayGraph';
import type {TrendsRangeThresholds} from '../../../modules/trends';
import {
  buildChartLoadSeries,
  MAX_LOAD_CURSOR_DISTANCE_MS,
  type LoadPoint,
} from '../../../utils/chartLoadSeries.utils';
import {buildDayGraphChartPresentation} from '../DayGraphChartAdapter';

export const hour = 3600000;
export const clamp = (x: number, min: number, max: number) =>
  Math.min(max, Math.max(min, x));
export type WindowState = {end: number; span: number; cursor: number};
export function frame(
  end: number,
  span: number,
  limit: number,
  history: number,
  cursor?: number,
): WindowState {
  const duration = clamp(span, hour, history);
  const right = clamp(end, limit - history + duration, limit);
  return {
    end: right,
    span: duration,
    cursor: clamp(cursor ?? right - duration / 2, right - duration, right),
  };
}
export function scale(x: number, lens: boolean) {
  if (!lens) {
    return x;
  }
  return x < 0.4 ? x * 0.6 : x > 0.6 ? 0.6 * x + 0.4 : 0.24 + (x - 0.4) * 2.6;
}
export function unscale(x: number, lens: boolean) {
  if (!lens) {
    return x;
  }
  return x < 0.24
    ? x / 0.6
    : x > 0.76
    ? (x - 0.4) / 0.6
    : 0.4 + (x - 0.24) / 2.6;
}
export function glucoseColor(v: number, r: TrendsRangeThresholds) {
  if (v < r.targetMinMgDl) {
    return v <= r.veryLowMaxMgDl
      ? '#ff242e'
      : v < (r.targetMinMgDl + r.veryLowMaxMgDl) / 2
      ? '#ff4851'
      : '#ff8396';
  }
  if (v > r.targetMaxMgDl) {
    return v >= r.highMaxMgDl
      ? '#fffe00'
      : v > (r.targetMaxMgDl + r.highMaxMgDl) / 2
      ? '#ffeb28'
      : '#ffc269';
  }
  return '#65dec0';
}
export type Marker = {
  time: number;
  kind: 'carb' | 'bolus';
  value: number;
  label: string;
};
export function timeline(days: DayGraphModel[], limit: number) {
  const basal: BasalDeliverySegment[] = [];
  const markers: Marker[] = [];
  const glucose: LoadPoint[] = [];
  const loads = days.flatMap(day => {
    const data = buildDayGraphChartPresentation(day);
    if (data.availability.basal) {
      const segments = buildBasalDeliveryTimeline({
        basalProfile: data.basalProfileData,
        insulinData: data.insulinData,
        startDate: data.xDomain[0],
        endDate: new Date(Math.min(limit + 1, day.period.dayEndMs)),
      });
      basal.push(
        ...segments.filter(
          segment =>
            segment.source !== 'scheduled' || data.basalProfileData.length > 0,
        ),
      );
    }
    for (const item of data.foodItems) {
      markers.push({
        time: item.timestamp,
        kind: 'carb',
        value: item.carbs,
        label: item.name,
      });
    }
    for (const item of day.insulinEvents) {
      if (item.kind === 'bolus') {
        markers.push({
          time: item.timestampMs,
          kind: 'bolus',
          value: item.units,
          label: '',
        });
      }
    }
    for (const sample of day.glucoseSamples) {
      if (sample.timestampMs <= limit) {
        glucose.push({x: sample.timestampMs, y: sample.valueMgDl});
      }
    }
    return data.loadSamples.map(sample => ({
      ...sample,
      date: sample.timestampMs,
    }));
  });
  return {
    basal: basal.sort((a, b) => a.startMs - b.startMs),
    markers: markers
      .filter(m => m.time <= limit)
      .sort((a, b) => a.time - b.time),
    glucose: glucose.sort((a, b) => a.x - b.x),
    bolusPoints: loads
      .flatMap(sample =>
        sample.date <= limit &&
        typeof sample.iobBolus === 'number' &&
        Number.isFinite(sample.iobBolus)
          ? [{x: sample.date, y: sample.iobBolus, basal: sample.iobBasal}]
          : [],
      )
      .sort((a, b) => a.x - b.x),
    ...buildChartLoadSeries(loads, [
      new Date(limit - 73 * hour),
      new Date(limit),
    ]),
  };
}
export type Series = ReturnType<typeof timeline>;
// Never pull a future reading back across a meal or bolus.
export function at<T extends {x: number}>(series: readonly T[], time: number) {
  let lo = 0,
    hi = series.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (series[mid]!.x <= time) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const p = series[lo - 1];
  return p && time - p.x <= MAX_LOAD_CURSOR_DISTANCE_MS ? p : undefined;
}

// Once the window reaches either boundary the cursor can keep moving.
// This also lets a full-width selection be scrubbed without moving its bounds.
export function scrub(
  view: WindowState,
  delta: number,
  limit: number,
  history: number,
) {
  const cursor = clamp(view.cursor + delta, limit - history, limit);
  return frame(cursor + view.span / 2, view.span, limit, history, cursor);
}
