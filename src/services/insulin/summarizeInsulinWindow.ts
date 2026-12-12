import {
  getLocalDayPeriod,
  type DailyInsulinSourceSummary,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import {buildRecordedInsulinSummary} from './recordedInsulin';
import {
  buildEstimatedBasalUnits,
  type EstimatedBasalProfile,
} from './estimatedBasal';

type ProfileReader = (
  startMs: number,
  endMs: number,
) => Promise<EstimatedBasalProfile | undefined>;

/**
 * One summary for daily cards, historical comparisons and legacy charts.
 * Explicit deliveries keep their quality and coverage. Reconstruction may
 * supply a separate basal estimate even when the bolus component is unknown.
 */
export const summarizeInsulinWindow = async (
  records: readonly Record<string, unknown>[],
  period: DailyOverviewPeriod,
  observedAtMs: number,
  profiles?: ProfileReader | EstimatedBasalProfile,
): Promise<DailyInsulinSourceSummary> => {
  const recorded = buildRecordedInsulinSummary(records, period, observedAtMs);
  if (
    !profiles ||
    recorded.quality !== 'partial' ||
    recorded.basalCoveragePercent === 100 ||
    period.endMs > observedAtMs
  ) {
    return recorded;
  }

  let cursor = period.startMs;
  let estimatedBasalUnits = 0;
  let days = 0;
  while (cursor < period.endMs) {
    // Limit daily requests. Charts already supply the entire verified history,
    // so even a long range needs only one pass through the estimator.
    if (++days > 31) {
      return recorded;
    }
    const endMs =
      typeof profiles === 'function'
        ? Math.min(period.endMs, getLocalDayPeriod(cursor).endMs)
        : period.endMs;
    const profile =
      typeof profiles === 'function' ? await profiles(cursor, endMs) : profiles;
    const units =
      profile &&
      buildEstimatedBasalUnits(
        records,
        {startMs: cursor, endMs},
        observedAtMs,
        profile,
      );
    if (
      units === undefined ||
      units < 0 ||
      !Number.isFinite(estimatedBasalUnits + units)
    ) {
      return recorded;
    }
    estimatedBasalUnits += units;
    cursor = endMs;
  }
  if (recorded.bolusUnits === undefined) {
    return {...recorded, estimatedBasalUnits};
  }
  const estimatedTotalUnits = estimatedBasalUnits + recorded.bolusUnits;
  return Number.isFinite(estimatedTotalUnits)
    ? {...recorded, estimatedBasalUnits, estimatedTotalUnits}
    : recorded;
};
