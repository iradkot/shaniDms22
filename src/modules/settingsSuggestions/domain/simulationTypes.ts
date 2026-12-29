import {isRecord} from '../../shared/values';

/**
 * What the app shows as "what could have happened" under the suggested
 * settings. A model of an average day, never a forecast of a real one.
 */
export interface SettingsSimulationPoint {
  /** Local minute of day, 0 to 1435 in steps of five. */
  readonly minute: number;
  /** Median recorded glucose at this time of day, mg/dL. */
  readonly actual: number;
  /** 25th and 75th percentile of recorded glucose, mg/dL. */
  readonly low: number;
  readonly high: number;
  /** Median glucose the model expects with the suggested settings, mg/dL. */
  readonly simulated: number;
}

export type SettingsSimulationMarkerKind =
  | 'basalUp'
  | 'basalDown'
  | 'carbRatio'
  | 'sensitivity'
  | 'lowRisk'
  | 'biggestEffect';

export interface SettingsSimulationMarker {
  readonly minute: number;
  readonly kind: SettingsSimulationMarkerKind;
  /**
   * Percent change of the setting. For `lowRisk` the simulated glucose in
   * mg/dL, and for `biggestEffect` the signed change in mg/dL.
   */
  readonly value?: number;
}

export interface SettingsSimulation {
  /** Days of history behind the median day. */
  readonly days: number;
  readonly targetMin: number;
  readonly targetMax: number;
  /** 288 points, ordered by minute. Fewer when hours lack readings. */
  readonly points: readonly SettingsSimulationPoint[];
  readonly markers: readonly SettingsSimulationMarker[];
  /** Percent of the median day, now and simulated. */
  readonly summary: {
    readonly inRangeNow: number;
    readonly inRangeSimulated: number;
    readonly below70Now: number;
    readonly below70Simulated: number;
  };
}

const KINDS: readonly SettingsSimulationMarkerKind[] = [
  'basalUp',
  'basalDown',
  'carbRatio',
  'sensitivity',
  'lowRisk',
  'biggestEffect',
];
const glucose = (value: unknown): value is number =>
  typeof value === 'number' && value >= 20 && value <= 600;
const percent = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 100;
const minute = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < 1440;

/** Validate a stored simulation field by field. Anything odd drops it. */
export function sanitizeSettingsSimulation(
  value: unknown,
): SettingsSimulation | undefined {
  if (
    !isRecord(value) ||
    !isRecord(value.summary) ||
    !Array.isArray(value.points) ||
    !Array.isArray(value.markers) ||
    value.points.length < 12 ||
    value.points.length > 288 ||
    value.markers.length > 40 ||
    typeof value.days !== 'number' ||
    !Number.isInteger(value.days) ||
    value.days < 1 ||
    value.days > 31 ||
    !glucose(value.targetMin) ||
    !glucose(value.targetMax) ||
    value.targetMin >= value.targetMax
  ) {
    return;
  }
  const points: SettingsSimulationPoint[] = [];
  for (const point of value.points) {
    if (
      !isRecord(point) ||
      !minute(point.minute) ||
      point.minute % 5 !== 0 ||
      (points.length && points[points.length - 1]!.minute >= point.minute) ||
      !glucose(point.actual) ||
      !glucose(point.low) ||
      !glucose(point.high) ||
      !glucose(point.simulated) ||
      point.low > point.high
    ) {
      return;
    }
    points.push({
      minute: point.minute,
      actual: point.actual,
      low: point.low,
      high: point.high,
      simulated: point.simulated,
    });
  }
  const markers: SettingsSimulationMarker[] = [];
  for (const marker of value.markers) {
    if (
      !isRecord(marker) ||
      !minute(marker.minute) ||
      !KINDS.includes(marker.kind as SettingsSimulationMarkerKind) ||
      (marker.value !== undefined &&
        (typeof marker.value !== 'number' || Math.abs(marker.value) > 600))
    ) {
      return;
    }
    markers.push({
      minute: marker.minute,
      kind: marker.kind as SettingsSimulationMarkerKind,
      ...(marker.value === undefined ? {} : {value: marker.value}),
    });
  }
  const {inRangeNow, inRangeSimulated, below70Now, below70Simulated} =
    value.summary;
  if (
    !percent(inRangeNow) ||
    !percent(inRangeSimulated) ||
    !percent(below70Now) ||
    !percent(below70Simulated)
  ) {
    return;
  }
  return {
    days: value.days,
    targetMin: value.targetMin,
    targetMax: value.targetMax,
    points,
    markers,
    summary: {inRangeNow, inRangeSimulated, below70Now, below70Simulated},
  };
}
