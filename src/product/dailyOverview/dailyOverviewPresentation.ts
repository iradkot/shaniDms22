import {
  explicitEstimatedTotal,
  finiteSum,
  validUnits,
  type DailyInsulinComparisonPresentation,
  type DailyOverview,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';

export const pendingInsulinComparison = (
  overview: DailyOverview,
): DailyInsulinComparisonPresentation => ({
  status: 'loading',
  weekDays: 0,
  cutoffTimestampMs: overview.observedPeriod?.endMs ?? overview.period.endMs,
  isPartialDay: overview.isPartialDay ?? false,
});

export const formatDailyValue = (value: number): string =>
  Number.isFinite(value) ? String(Number(value.toFixed(2))) : '—';

export const formatInsulinUnits = (value: number) =>
  `${formatDailyValue(value)} U`;
export const formatInsulinChange = (value: number) =>
  `${Math.abs(value) < 0.005 ? '' : value > 0 ? '+' : '−'}${formatInsulinUnits(
    Math.abs(value),
  )}`;

/** Rounding must not imply that partially recorded basal spans the full period. */
export const formatBasalCoverage = (percent: number): string => {
  const rounded = formatDailyValue(percent);
  return percent < 100 && rounded === '100' ? '<100%' : `${rounded}%`;
};

export const formatDailyClock = (timestampMs: number): string => {
  const date = new Date(timestampMs);
  return `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
};

export const dailyAsOfTime = (overview: DailyOverview) =>
  overview.isPartialDay && overview.observedPeriod
    ? formatDailyClock(overview.observedPeriod.endMs)
    : undefined;

export const dailyValueWithUnit = (value: number | undefined, unit = '') =>
  value === undefined ? '—' : formatDailyValue(value) + unit;

export const formatDailyDate = (timestampMs: number): string => {
  const date = new Date(timestampMs);
  return `${date.getDate()}/${date.getMonth() + 1}`;
};

export interface DailyDateRange {
  readonly firstDayMs: number;
  readonly lastDayMs: number;
}

export const formatDailyDateRange = (range: DailyDateRange): string =>
  `${formatDailyDate(range.firstDayMs)}–${formatDailyDate(range.lastDayMs)}`;

/** Calendar windows stay factual at midnight and across daylight-saving changes. */
export const formatDailyWindow = (period: DailyOverviewPeriod): string => {
  const nextDay = new Date(period.startMs);
  nextDay.setHours(0, 0, 0, 0);
  nextDay.setDate(nextDay.getDate() + 1);
  const end =
    period.endMs === nextDay.getTime()
      ? '24:00'
      : formatDailyClock(period.endMs);
  return `${formatDailyClock(period.startMs)}–${end}`;
};

export const formatDailyPeriodLabel = (
  period: DailyOverviewPeriod,
  dayLabel: string,
  dateRange?: DailyDateRange,
): string =>
  `${dayLabel} · ${
    dateRange
      ? formatDailyDateRange(dateRange)
      : formatDailyDate(period.startMs)
  } · ${formatDailyWindow(period)}`;

export interface InsulinDisplaySource {
  readonly quality?: string;
  readonly basalUnits?: number;
  readonly bolusUnits?: number;
  readonly totalUnits?: number;
  readonly basalEstimated?: boolean;
  readonly basalCoveragePercent?: number;
  readonly estimatedBasalUnits?: number;
  readonly estimatedTotalUnits?: number;
}

/** One amount and label for the daily cards, weekly bars and legacy row. */
const selectInsulinAmount = (values: {
  total: number | undefined;
  estimatedTotal: number | undefined;
  subtotal: number | undefined;
  bolus: number | undefined;
  basal: number | undefined;
  basalComplete: boolean;
  estimatedBasal: number | undefined;
}) => {
  const {
    total,
    estimatedTotal,
    subtotal,
    bolus,
    basal,
    basalComplete,
    estimatedBasal,
  } = values;
  if (total !== undefined) {
    return {id: 'total', label: 'recordedTotal', value: total} as const;
  }
  if (estimatedTotal !== undefined) {
    return {
      id: 'estimated-total',
      label: 'estimatedTotal',
      value: estimatedTotal,
    } as const;
  }
  if (subtotal !== undefined) {
    return {
      id: 'recorded-subtotal',
      label: 'recordedSubtotal',
      value: subtotal,
    } as const;
  }
  if (bolus !== undefined) {
    return {
      id: 'recorded-bolus',
      label: 'recordedBolus',
      value: bolus,
    } as const;
  }
  if (!basalComplete && estimatedBasal !== undefined) {
    return {
      id: 'estimated-basal',
      label: 'estimatedBasal',
      value: estimatedBasal,
    } as const;
  }
  if (basal !== undefined) {
    return {
      id: 'recorded-basal',
      label: basalComplete ? 'recordedBasal' : 'recordedSubtotal',
      value: basal,
    } as const;
  }
  return undefined;
};

/** Legacy estimates never become a recorded total. Partial basal remains a subtotal. */
export const recordedInsulinDisplay = (source: InsulinDisplaySource) => {
  const available = source.quality !== 'unavailable';
  const basal =
    available && !source.basalEstimated && validUnits(source.basalUnits)
      ? source.basalUnits
      : undefined;
  const bolus =
    available && validUnits(source.bolusUnits) ? source.bolusUnits : undefined;
  const basalComplete =
    basal !== undefined &&
    (source.basalCoveragePercent ??
      (source.quality === 'available' ? 100 : 0)) === 100;
  const subtotal = finiteSum(basal, bolus);
  const total =
    source.quality === 'available' && basalComplete && bolus !== undefined
      ? subtotal
      : undefined;
  const estimatedBasal =
    available && validUnits(source.estimatedBasalUnits)
      ? source.estimatedBasalUnits
      : undefined;
  const estimatedTotal = available ? explicitEstimatedTotal(source) : undefined;
  const basalPercent =
    total !== undefined && total > 0 && basal !== undefined
      ? Math.round((basal / total) * 100)
      : undefined;
  const amounts = {
    basal,
    bolus,
    total,
    subtotal,
    estimatedBasal,
    estimatedTotal,
    basalComplete,
  };
  const primary = selectInsulinAmount(amounts);
  const hasTotal = primary?.id === 'total' || primary?.id === 'estimated-total';
  const showEstimatedBasal =
    primary?.id === 'estimated-total' || primary?.id === 'estimated-basal';
  const displayedBasal = showEstimatedBasal ? estimatedBasal : basal;
  return {
    ...amounts,
    primary,
    hasTotal,
    showEstimatedBasal,
    displayedBasal,
    split:
      hasTotal && displayedBasal !== undefined && bolus !== undefined
        ? {basalUnits: displayedBasal, bolusUnits: bolus}
        : undefined,
    basalPercent,
    bolusPercent: basalPercent === undefined ? undefined : 100 - basalPercent,
    basalCoveragePercent: source.basalCoveragePercent,
  };
};
