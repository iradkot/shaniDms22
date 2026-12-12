import {BgSample} from 'app/types/day_bgs.types';
import {calculateFractionInInclusiveRange} from 'app/utils/glucose/timeInRange';
import {buildRecordedInsulinSummary} from 'app/services/insulin/recordedInsulin';
import {MAX_NIGHTSCOUT_TIMESTAMP_MS} from 'app/utils/nightscoutTimestamp';
import {
  OracleCachedBgEntry,
  OracleCachedDeviceStatus,
  OracleCachedTreatment,
  OracleEventKind,
  OracleInsights,
  OracleMatchTrace,
  OracleSeriesPoint,
  OracleStrategyCard,
} from './oracleTypes';

import {
  ORACLE_ACTION_WINDOW_MIN,
  ORACLE_BG_TOLERANCE_FIXED,
  ORACLE_BG_TOLERANCE_PERCENT,
  ORACLE_COB_TOLERANCE_G,
  ORACLE_CHART_FUTURE_MIN,
  ORACLE_CHART_PAST_MIN,
  ORACLE_INTERPOLATION_MAX_GAP_MIN,
  ORACLE_DISCLAIMER_TEXT,
  ORACLE_IOB_TOLERANCE_U,
  ORACLE_LOAD_MAX_MATCH_DISTANCE_MIN,
  ORACLE_MINUTES_PER_DAY,
  ORACLE_MINUTE_MS,
  ORACLE_SLOPE_POINTS_DEFAULT,
  ORACLE_SLOPE_POINTS_MAX,
  ORACLE_SLOPE_POINTS_MIN,
  ORACLE_SLOPE_TOLERANCE,
  ORACLE_SLOPE_WINDOW_MIN,
  ORACLE_TARGET_BG_IDEAL_2H,
  ORACLE_TARGET_BG_MAX_2H,
  ORACLE_TARGET_BG_MIN_2H,
  ORACLE_TREND_BUCKET_THRESHOLD,
  ORACLE_TIME_WINDOW_MIN,
} from './oracleConstants';

const TRACE_NEAREST_TOLERANCE_MIN = 10;
const SLOPE_DEN_EPSILON = 1e-9;

function minutesFromMidnightLocal(ts: number): number {
  const d = new Date(ts);
  return d.getHours() * 60 + d.getMinutes();
}

function circularMinuteDiff(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, ORACLE_MINUTES_PER_DAY - diff);
}

function lowerBoundByDate(entries: Array<{date: number}>, ts: number): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid]!.date < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lowerBoundByTs(entries: Array<{ts: number}>, ts: number): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid]!.ts < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function isSortedBy<T>(items: T[], getKey: (v: T) => number): boolean {
  for (let i = 1; i < items.length; i++) {
    if (getKey(items[i]!) < getKey(items[i - 1]!)) return false;
  }
  return true;
}

function interpolateSgvAt(
  entries: OracleCachedBgEntry[],
  ts: number,
  maxGapMin = ORACLE_INTERPOLATION_MAX_GAP_MIN,
): number | null {
  if (!entries.length) return null;

  const i = lowerBoundByDate(entries, ts);
  const prev = i > 0 ? entries[i - 1] : null;
  const next = i < entries.length ? entries[i] : null;

  const maxGapMs = maxGapMin * ORACLE_MINUTE_MS;

  if (prev && Math.abs(prev.date - ts) <= maxGapMs && (!next || next.date === prev.date)) {
    return prev.sgv;
  }

  if (next && Math.abs(next.date - ts) <= maxGapMs && !prev) {
    return next.sgv;
  }

  if (!prev || !next) return null;

  const span = next.date - prev.date;
  if (span <= 0) return null;
  if (Math.abs(prev.date - ts) > maxGapMs || Math.abs(next.date - ts) > maxGapMs) return null;

  const t = (ts - prev.date) / span;
  return prev.sgv + t * (next.sgv - prev.sgv);
}

export function slopeAt(entries: OracleCachedBgEntry[], anchorTs: number): number | null {
  return slopeAtLeastSquares(entries, anchorTs);
}

function clampInt(n: unknown, min: number, max: number): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes slope via least-squares regression over N sample points in the last ORACLE_SLOPE_WINDOW_MIN.
 *
 * Why: A two-point slope is extremely sensitive to CGM noise/jumps.
 */
export function slopeAtLeastSquares(
  entries: OracleCachedBgEntry[],
  anchorTs: number,
  opts?: {
    /** Number of sample points ("dots") to use across the window. */
    sampleCount?: number;
  },
): number | null {
  const sampleCount = clampInt(
    opts?.sampleCount ?? ORACLE_SLOPE_POINTS_DEFAULT,
    ORACLE_SLOPE_POINTS_MIN,
    ORACLE_SLOPE_POINTS_MAX,
  );

  // Choose evenly spaced timestamps across [T-15m .. T], inclusive.
  const points: Array<{x: number; y: number}> = [];
  const windowMs = ORACLE_SLOPE_WINDOW_MIN * ORACLE_MINUTE_MS;
  const denom = Math.max(1, sampleCount - 1);

  for (let i = 0; i < sampleCount; i++) {
    const t = anchorTs - ((denom - i) / denom) * windowMs;
    const sgv = interpolateSgvAt(entries, t);
    if (sgv == null) continue;
    const xMin = (t - anchorTs) / ORACLE_MINUTE_MS; // minutes relative to anchor (negative..0)
    points.push({x: xMin, y: sgv});
  }

  if (points.length < 2) return null;

  // Least-squares slope: cov(x,y) / var(x)
  let sumX = 0;
  let sumY = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
  }
  const meanX = sumX / points.length;
  const meanY = sumY / points.length;

  let num = 0;
  let den = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    den += dx * dx;
  }
  if (den <= SLOPE_DEN_EPSILON) return null;
  return num / den;
}

function slopeOptions(sampleCount: number | undefined): {sampleCount?: number} {
  return sampleCount === undefined ? {} : {sampleCount};
}

/**
 * Buckets a slope (mg/dL/min) into a stable event kind.
 *
 * This is intentionally coarse so the event picker doesn't jitter.
 */
export function trendBucket(slope: number): OracleEventKind {
  // Keep stable relatively small so noisy lines don't flip buckets too easily.
  if (slope > ORACLE_TREND_BUCKET_THRESHOLD) return 'rising';
  if (slope < -ORACLE_TREND_BUCKET_THRESHOLD) return 'falling';
  return 'stable';
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function buildTrace(
  entries: OracleCachedBgEntry[],
  anchorTs: number,
  anchorSgv: number,
  slope: number,
  deviceStatus?: OracleCachedDeviceStatus[],
): OracleMatchTrace {
  const points: OracleSeriesPoint[] = [];

  for (let tMin = -ORACLE_CHART_PAST_MIN; tMin <= ORACLE_CHART_FUTURE_MIN; tMin += 1) {
    const ts = anchorTs + tMin * ORACLE_MINUTE_MS;
    const sgv = interpolateSgvAt(entries, ts);
    if (sgv === null) continue;
    points.push({tMin, sgv});
  }

  const loadPoints = deviceStatus?.length ? buildLoadPoints(deviceStatus, anchorTs) : undefined;
  return {
    anchorTs,
    anchorSgv,
    points,
    slope,
    ...(loadPoints?.length ? {loadPoints} : null),
  };
}

function getSgvAtMinute(points: OracleSeriesPoint[], tMin: number): number | null {
  let exact = points.find(p => p.tMin === tMin);
  if (exact) return exact.sgv;

  // Best-effort: pick nearest within a few minutes.
  let best: OracleSeriesPoint | null = null;
  for (const p of points) {
    const d = Math.abs(p.tMin - tMin);
    if (d > TRACE_NEAREST_TOLERANCE_MIN) continue;
    if (!best || d < Math.abs(best.tMin - tMin)) best = p;
  }
  return best ? best.sgv : null;
}

/**
 * Best-effort load (IOB/COB) lookup at a timestamp.
 *
 * Picks the nearest device-status point within a small time window.
 */
function findDeviceStatusAtTs(
  deviceStatus: OracleCachedDeviceStatus[],
  ts: number,
): {
  iob: number | null;
  iobBolus: number | null;
  iobBasal: number | null;
  cob: number | null;
} {
  if (!deviceStatus.length) return {iob: null, iobBolus: null, iobBasal: null, cob: null};
  const i = lowerBoundByTs(deviceStatus, ts);
  const prev = i > 0 ? deviceStatus[i - 1] : null;
  const next = i < deviceStatus.length ? deviceStatus[i] : null;

  const maxGapMs = ORACLE_LOAD_MAX_MATCH_DISTANCE_MIN * ORACLE_MINUTE_MS;
  const prevDist = prev ? Math.abs(ts - prev.ts) : Number.POSITIVE_INFINITY;
  const nextDist = next ? Math.abs(ts - next.ts) : Number.POSITIVE_INFINITY;
  const best = prevDist <= nextDist ? prev : next;
  const bestDist = Math.min(prevDist, nextDist);
  if (!best || bestDist > maxGapMs) {
    return {iob: null, iobBolus: null, iobBasal: null, cob: null};
  }

  return {
    iob: typeof best.iob === 'number' ? best.iob : null,
    iobBolus: typeof best.iobBolus === 'number' ? best.iobBolus : null,
    iobBasal: typeof best.iobBasal === 'number' ? best.iobBasal : null,
    cob: typeof best.cob === 'number' ? best.cob : null,
  };
}

export function findLoadAtTs(
  deviceStatus: OracleCachedDeviceStatus[],
  ts: number,
): {iob: number | null; cob: number | null} {
  const best = findDeviceStatusAtTs(deviceStatus, ts);
  return {iob: best.iob, cob: best.cob};
}

const ORACLE_LOAD_SERIES_STEP_MIN = 5;

function buildLoadPoints(
  deviceStatus: OracleCachedDeviceStatus[],
  anchorTs: number,
): NonNullable<OracleMatchTrace['loadPoints']> {
  const loadPoints: NonNullable<OracleMatchTrace['loadPoints']> = [];

  for (
    let tMin = -ORACLE_CHART_PAST_MIN;
    tMin <= ORACLE_CHART_FUTURE_MIN;
    tMin += ORACLE_LOAD_SERIES_STEP_MIN
  ) {
    const ts = anchorTs + tMin * ORACLE_MINUTE_MS;
    const best = findDeviceStatusAtTs(deviceStatus, ts);
    const hasAny =
      typeof best.iob === 'number' ||
      typeof best.iobBolus === 'number' ||
      typeof best.iobBasal === 'number' ||
      typeof best.cob === 'number';
    if (!hasAny) continue;
    loadPoints.push({
      tMin,
      iob: best.iob,
      iobBolus: best.iobBolus,
      iobBasal: best.iobBasal,
      cob: best.cob,
    });
  }

  return loadPoints;
}

/**
 * Computes time-in-range across a minute window.
 *
 * Uses resampled trace points (1-minute resolution where available).
 */
function computeTir(
  points: OracleSeriesPoint[],
  tMinStart: number,
  tMinEnd: number,
): number | null {
  const window = points.filter(p => p.tMin >= tMinStart && p.tMin <= tMinEnd);
  return calculateFractionInInclusiveRange(
    window.map(p => p.sgv),
    ORACLE_TARGET_BG_MIN_2H,
    ORACLE_TARGET_BG_MAX_2H,
  );
}

function summarizeRecordedActions(
  relevant: OracleCachedTreatment[],
  startMs: number,
) {
  const endMs = startMs + ORACLE_ACTION_WINDOW_MIN * ORACLE_MINUTE_MS + 1;
  const records = relevant.map(t => ({
    _id: t.sourceRecordId,
    created_at: t.ts,
    endDate: t.endTs ?? t.ts,
    deleted: t.deleted,
    eventType: t.insulinBasis === 'none' ? '' : 'Bolus',
    ...(t.insulinBasis === 'recorded-bolus' ? {deliveredUnits: t.insulin} : {}),
  }));
  // Cache normalization already established completion at its observation time.
  const summary = buildRecordedInsulinSummary(
    records,
    {startMs, endMs},
    MAX_NIGHTSCOUT_TIMESTAMP_MS,
  );
  const bolusUnits =
    summary.quality === 'unavailable' ? undefined : summary.bolusUnits;
  let carbs = 0;
  let bolusCount = 0;
  let carbsCount = 0;
  const markers: Array<{tMin: number; kind: 'insulin' | 'carbs'}> = [];
  for (const t of relevant) {
    const tMin = Math.max(0, Math.round((t.ts - startMs) / ORACLE_MINUTE_MS));
    if (
      t.insulinBasis === 'recorded-bolus' &&
      typeof t.insulin === 'number' &&
      t.insulin > 0 &&
      !t.deleted
    ) {
      bolusCount += 1;
      markers.push({tMin, kind: 'insulin'});
    }
    if (
      !t.deleted &&
      t.ts >= startMs &&
      typeof t.carbs === 'number' &&
      Number.isFinite(t.carbs) &&
      t.carbs > 0
    ) {
      carbs += t.carbs;
      carbsCount += 1;
      markers.push({tMin, kind: 'carbs'});
    }
  }
  return {
    actions30m: {
      insulin: bolusUnits === undefined ? null : Number(bolusUnits.toFixed(2)),
      carbs: Number(carbs.toFixed(2)),
    },
    actionCounts30m: {
      boluses: bolusUnits === undefined ? null : bolusCount,
      carbs: carbsCount,
    },
    ...(markers.length ? {actionMarkers: markers} : {}),
  };
}

function summarizeActions(actions: {insulin: number | null; carbs: number}): {
  key: string;
  title: string;
  actionSummary: string;
} {
  const insulin = actions.insulin;
  const carbs = actions.carbs;

  if (insulin === null) {
    return {
      key: 'insulin.unknown',
      title: 'Recorded bolus unavailable',
      actionSummary:
        'Delivered bolus amounts could not be verified in the first 30m',
    };
  }

  if (insulin > 0) {
    if (insulin < 1) {
      return {
        key: 'insulin.tiny',
        title: 'Small bolus (recorded)',
        actionSummary: `Bolus recorded in first 30m: ${insulin.toFixed(1)}U`,
      };
    }
    if (insulin >= 1 && insulin <= 2) {
      return {
        key: 'insulin.small',
        title: 'Moderate bolus (recorded)',
        actionSummary: `Bolus recorded in first 30m: ${insulin.toFixed(1)}U`,
      };
    }
    if (insulin > 3) {
      return {
        key: 'insulin.large',
        title: 'Higher bolus (recorded)',
        actionSummary: `Bolus recorded in first 30m: ${insulin.toFixed(1)}U`,
      };
    }
    return {
      key: 'insulin.other',
      title: 'Bolus (recorded)',
      actionSummary: `Bolus recorded in first 30m: ${insulin.toFixed(1)}U`,
    };
  }

  if (carbs > 0) {
    return {
      key: 'carbs',
      title: 'Carbs (recorded)',
      actionSummary: `Total carbs recorded in first 30m: ${carbs.toFixed(0)}g`,
    };
  }

  return {
    key: 'none',
    title: 'No recorded carbs/bolus',
    actionSummary: 'No carbs/bolus recorded in first 30m',
  };
}

function buildStrategies(matches: OracleMatchTrace[]): OracleStrategyCard[] {
  const groups = new Map<
    string,
    {title: string; actionSummary: string; traces: OracleMatchTrace[]}
  >();

  for (const m of matches) {
    const actions = m.actions30m ?? {insulin: null, carbs: 0};
    const meta = summarizeActions(actions);
    const existing = groups.get(meta.key);
    if (existing) existing.traces.push(m);
    else groups.set(meta.key, {title: meta.title, actionSummary: meta.actionSummary, traces: [m]});
  }

  const cards: OracleStrategyCard[] = [];
  for (const [key, g] of groups.entries()) {
    const bg2h: number[] = [];
    for (const m of g.traces) {
      const v = getSgvAtMinute(m.points, 120);
      if (typeof v === 'number') bg2h.push(v);
    }

    const avgBg2h = bg2h.length ? bg2h.reduce((a, b) => a + b, 0) / bg2h.length : null;
    const successRate = bg2h.length
      ? bg2h.filter(v => v >= ORACLE_TARGET_BG_MIN_2H && v <= ORACLE_TARGET_BG_MAX_2H).length /
        bg2h.length
      : null;

    cards.push({
      key,
      title: g.title,
      actionSummary: g.actionSummary,
      count: g.traces.length,
      avgBg2h: avgBg2h == null ? null : Math.round(avgBg2h),
      successRate: successRate == null ? null : Number(successRate.toFixed(2)),
    });
  }

  cards.sort((a, b) => b.count - a.count);
  const top = cards.slice(0, 3);

  // Mark best by success rate, then closeness to ideal.
  let bestIdx = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < top.length; i++) {
    const c = top[i];
    if (!c) continue;
    const sr = c.successRate ?? -1;
    const avg = c.avgBg2h;
    const closeness =
      typeof avg === 'number' ? -Math.abs(avg - ORACLE_TARGET_BG_IDEAL_2H) : -9999;
    const score = sr * 1000 + closeness;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const best = bestIdx >= 0 ? top[bestIdx] : undefined;
  if (best) top[bestIdx] = {...best, isBest: true};

  return top;
}

type OracleInsightsInput = {
  anchor: BgSample;
  recentBg: BgSample[];
  history: OracleCachedBgEntry[];
  treatments: OracleCachedTreatment[];
  deviceStatus: OracleCachedDeviceStatus[];
  /** When true, also require similar IOB/COB at the anchor (when available). */
  includeLoadInMatching?: boolean;
  /** Number of sample points ("dots") for slope regression. */
  slopePointCount?: number;
};

function validReading(entry: OracleCachedBgEntry): boolean {
  return Number.isFinite(entry?.date) && Number.isFinite(entry?.sgv);
}

function prepareOracleScan(params: OracleInsightsInput) {
  const {anchor, recentBg, history, treatments, deviceStatus} = params;
  const includeLoadInMatching = params.includeLoadInMatching !== false;
  const regression = slopeOptions(params.slopePointCount);

  // Caches may contain null or partial items after an upgrade.
  const historyClean = Array.isArray(history) ? history.filter(validReading) : [];
  const treatmentsClean = Array.isArray(treatments)
    ? treatments.filter(t => Number.isFinite(t?.ts))
    : [];
  const deviceStatusClean = Array.isArray(deviceStatus)
    ? deviceStatus.filter(d => Number.isFinite(d?.ts))
    : [];

  const sortedHistory = isSortedBy(historyClean, e => e.date)
    ? historyClean
    : [...historyClean].sort((a, b) => a.date - b.date);
  const sortedTreatments = isSortedBy(treatmentsClean, t => t.ts)
    ? treatmentsClean
    : [...treatmentsClean].sort((a, b) => a.ts - b.ts);
  const intervalTreatments = sortedTreatments.filter(
    t => typeof t.endTs === 'number' && t.endTs > t.ts,
  );
  const sortedDeviceStatus = isSortedBy(deviceStatusClean, d => d.ts)
    ? deviceStatusClean
    : [...deviceStatusClean].sort((a, b) => a.ts - b.ts);

  const nowTs = anchor.date;
  const nowSgv = anchor.sgv;

  // Current slope from recent BG window (fallback to history if recent is empty).
  const recentSlim: OracleCachedBgEntry[] = (Array.isArray(recentBg) ? recentBg : [])
    .filter(validReading)
    .map(e => ({date: e.date, sgv: e.sgv}))
    .sort((a, b) => a.date - b.date);

  const slopeSource = recentSlim.length ? recentSlim : sortedHistory;
  const currentSlope =
    slopeAtLeastSquares(slopeSource, nowTs, regression) ?? 0;
  const currentBucket = trendBucket(currentSlope);

  const nowMinutes = minutesFromMidnightLocal(nowTs);
  const bgTol = Math.max(ORACLE_BG_TOLERANCE_FIXED, nowSgv * ORACLE_BG_TOLERANCE_PERCENT);

  // Last reading per minute wins, with the anchor always overriding minute zero.
  const currentWindow = recentSlim.length ? recentSlim : historyClean;
  const byMinute = new Map<number, number>();
  for (const e of currentWindow) {
    const tMin = Math.round((e.date - nowTs) / ORACLE_MINUTE_MS);
    if (tMin >= -ORACLE_CHART_PAST_MIN && tMin <= 0) byMinute.set(tMin, e.sgv);
  }
  byMinute.set(0, nowSgv);
  const currentSeries = Array.from(byMinute, ([tMin, sgv]) => ({tMin, sgv}))
    .sort((a, b) => a.tMin - b.tMin);

  return {
    sortedHistory,
    sortedTreatments,
    intervalTreatments,
    sortedDeviceStatus,
    // Only events before the anchor are candidates. Later readings still support traces.
    total: lowerBoundByDate(sortedHistory, nowTs),
    anchorLoad: findLoadAtTs(sortedDeviceStatus, nowTs),
    currentSeries,
    currentBucket,
    currentSlope,
    regression,
    nowMinutes,
    nowSgv,
    bgTol,
    includeLoadInMatching,
  };
}

type OracleScan = ReturnType<typeof prepareOracleScan>;

function matchOracleEntry(scan: OracleScan, entry: OracleCachedBgEntry): OracleMatchTrace | null {
  const {
    sortedHistory, sortedTreatments, intervalTreatments, sortedDeviceStatus,
    currentSlope, currentBucket, regression, nowMinutes, nowSgv, bgTol,
    anchorLoad, includeLoadInMatching,
  } = scan;
  const t0 = entry.date;

  // Must be able to compute slope for the past entry.
  const pastSlope = slopeAtLeastSquares(sortedHistory, t0, regression);
  if (pastSlope === null) return null;

  // Filter A: Time of day.
  const pastMinutes = minutesFromMidnightLocal(t0);
  if (circularMinuteDiff(nowMinutes, pastMinutes) > ORACLE_TIME_WINDOW_MIN) return null;

  // Filter B: Glucose proximity.
  if (Math.abs(nowSgv - entry.sgv) > bgTol) return null;

  // Filter C: Trend alignment.
  const pastBucket = trendBucket(pastSlope);
  if (pastBucket !== currentBucket) return null;
  if (Math.abs(currentSlope - pastSlope) > ORACLE_SLOPE_TOLERANCE) return null;

  // Ensure we can draw a future trace (at least some points past +4h).
  const endNeedTs = t0 + ORACLE_CHART_FUTURE_MIN * ORACLE_MINUTE_MS;
  const endIdx = lowerBoundByDate(sortedHistory, endNeedTs);
  if (endIdx >= sortedHistory.length) return null;

  const matchLoad = findLoadAtTs(sortedDeviceStatus, t0);
  if (includeLoadInMatching) {
    if (
      typeof anchorLoad.iob === 'number' &&
      typeof matchLoad.iob === 'number' &&
      Math.abs(anchorLoad.iob - matchLoad.iob) > ORACLE_IOB_TOLERANCE_U
    ) {
      return null;
    }

    if (
      typeof anchorLoad.cob === 'number' &&
      typeof matchLoad.cob === 'number' &&
      Math.abs(anchorLoad.cob - matchLoad.cob) > ORACLE_COB_TOLERANCE_G
    ) {
      return null;
    }
  }

  const trace = buildTrace(sortedHistory, t0, entry.sgv, pastSlope, sortedDeviceStatus);

  // Require at least a minimal amount of future data to avoid misleading one-point "matches".
  let futurePoints = 0;
  for (const p of trace.points) {
    if (p.tMin > 0) futurePoints += 1;
    if (futurePoints >= 10) break;
  }
  if (futurePoints < 10) return null;

  const tir2h = computeTir(trace.points, 0, 120);

  // Attach treatment markers and 30m action summary.
  const actionEndTs = t0 + ORACLE_ACTION_WINDOW_MIN * ORACLE_MINUTE_MS;
  const startIdx = lowerBoundByTs(sortedTreatments, t0);
  const endIdx2 = lowerBoundByTs(sortedTreatments, actionEndTs + 1);
  const relevant = [
    ...intervalTreatments.filter(t => t.ts < t0 && t.endTs! > t0),
    ...sortedTreatments.slice(startIdx, endIdx2),
  ];
  const recordedActions = summarizeRecordedActions(relevant, t0);

  return {
    ...trace,
    iob: typeof matchLoad.iob === 'number' ? matchLoad.iob : null,
    cob: typeof matchLoad.cob === 'number' ? matchLoad.cob : null,
    ...(relevant.length ? {treatments30m: relevant} : {}),
    ...recordedActions,
    tir2h,
  };
}

function buildMedianSeries(matches: OracleMatchTrace[]): OracleSeriesPoint[] {
  // Median series for [0..+4h]
  const medianSeries: OracleSeriesPoint[] = [];
  for (let tMin = 0; tMin <= ORACLE_CHART_FUTURE_MIN; tMin += 1) {
    const values: number[] = [];
    for (const m of matches) {
      const p = m.points.find(pp => pp.tMin === tMin);
      if (p) values.push(p.sgv);
    }
    if (values.length === 0) continue;
    medianSeries.push({tMin, sgv: median(values)});
  }

  return medianSeries;
}

function oracleInsights(
  scan: OracleScan,
  matches: OracleMatchTrace[],
  stage: 'partial' | 'final',
): OracleInsights {
  const partial = stage === 'partial';
  const {anchorLoad} = scan;
  return {
    matchCount: matches.length,
    matches: partial ? [...matches] : matches,
    anchorIob: typeof anchorLoad.iob === 'number' ? anchorLoad.iob : null,
    anchorCob: typeof anchorLoad.cob === 'number' ? anchorLoad.cob : null,
    usedLoadInMatching: scan.includeLoadInMatching,
    currentSeries: scan.currentSeries,
    medianSeries: partial ? [] : buildMedianSeries(matches),
    strategies: partial ? [] : buildStrategies(matches),
    disclaimerText: ORACLE_DISCLAIMER_TEXT,
  };
}

/** Pure synchronous computation for callers that do not need progress updates. */
export function computeOracleInsights(params: OracleInsightsInput): OracleInsights {
  const scan = prepareOracleScan(params);
  const matches: OracleMatchTrace[] = [];
  for (let idx = scan.total - 1; idx >= 0; idx--) {
    const match = matchOracleEntry(scan, scan.sortedHistory[idx]!);
    if (match) matches.push(match);
  }
  return oracleInsights(scan, matches, 'final');
}

export type OracleComputeProgress = {
  stage: 'scanning' | 'finalizing';
  scanned: number;
  total: number;
  matchCount: number;
  percent: number;
};

function clampPercent01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Progressive version of `computeOracleInsights`.
 *
 * Why: scanning 90 days of CGM history can take long enough that the UI feels frozen.
 * This yields to the JS event loop, emits progress, and can emit partial insights
 * so the UI can present incremental matches.
 */
export async function computeOracleInsightsProgressive(
  params: OracleInsightsInput,
  opts?: {
    chunkSize?: number;
    /** Max frequency for `onPartialInsights` updates (ms). */
    partialThrottleMs?: number;
    /** Called as scanning progresses. */
    onProgress?: (p: OracleComputeProgress) => void;
    /** Called with partial insights as matches accumulate. */
    onPartialInsights?: (insights: OracleInsights) => void;
    /** Return true to cancel this run. */
    shouldAbort?: () => boolean;
  },
): Promise<OracleInsights> {
  const chunkSize = Math.max(50, Math.round(opts?.chunkSize ?? 600));
  const partialThrottleMs = Math.max(50, Math.round(opts?.partialThrottleMs ?? 300));

  const scan = prepareOracleScan(params);
  const {total} = scan;
  const matches: OracleMatchTrace[] = [];

  let lastPartialEmitMs = 0;
  let scanned = 0;

  const emitProgress = (stage: OracleComputeProgress['stage']) => {
    const percent = total > 0 ? clampPercent01(scanned / total) : 1;
    opts?.onProgress?.({stage, scanned, total, matchCount: matches.length, percent});
  };

  const emitPartialInsights = () => {
    const now = Date.now();
    if (now - lastPartialEmitMs < partialThrottleMs) return;
    lastPartialEmitMs = now;
    opts?.onPartialInsights?.(oracleInsights(scan, matches, 'partial'));
  };

  emitProgress('scanning');
  emitPartialInsights();

  // Show recent matches first. Count rejections too so sparse scans still yield.
  for (let idx = total - 1; idx >= 0; idx--) {
    if (opts?.shouldAbort?.()) break;

    const match = matchOracleEntry(scan, scan.sortedHistory[idx]!);
    if (match) matches.push(match);
    scanned += 1;

    if (scanned % chunkSize === 0) {
      emitProgress('scanning');
      emitPartialInsights();
      // Yield back to the event loop so the UI can update.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  // Final emit for scanning.
  emitProgress('finalizing');
  emitPartialInsights();

  const result = oracleInsights(scan, matches, 'final');
  opts?.onPartialInsights?.(result);
  emitProgress('finalizing');
  return result;
}
