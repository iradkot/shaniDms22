import {
  buildDailyInsulinComparison,
  type DailyInsulinComparisonPresentation,
  type DailyInsulinComparisonWindows,
  type DailyInsulinSourceSummary,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';

/** Limit simultaneous reads to two. Keep yesterday first even when it finishes last. */
export async function loadDailyInsulinComparison(
  windows: DailyInsulinComparisonWindows,
  loadSummary: (
    period: DailyOverviewPeriod,
  ) => Promise<DailyInsulinSourceSummary>,
): Promise<DailyInsulinComparisonPresentation> {
  const previous: DailyInsulinSourceSummary[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < windows.previousDays.length) {
      const index = next++;
      const period = windows.previousDays[index];
      if (period) {
        previous[index] = await loadSummary(period);
      }
    }
  };
  await Promise.all([worker(), worker()]);
  return buildDailyInsulinComparison(windows, previous);
}
