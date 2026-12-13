import {
  buildDailyInsulinComparison,
  type DailyInsulinComparisonPresentation,
  type DailyInsulinComparisonWindows,
  type DailyInsulinSourceSummary,
  type DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import {RequestAbortError} from '../../utils/requestAbortScope';

export function assertDailyReadActive(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RequestAbortError('cancelled');
  }
}

// Awaiting a warm cache only runs microtasks. Give queued presses a turn
// before the next synchronous pass over the treatment history.
export async function yieldForNavigation(signal: AbortSignal): Promise<void> {
  assertDailyReadActive(signal);
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  assertDailyReadActive(signal);
}

/** Limit simultaneous reads to two. Keep yesterday first even when it finishes last. */
export async function loadDailyInsulinComparison(
  windows: DailyInsulinComparisonWindows,
  loadSummary: (
    period: DailyOverviewPeriod,
  ) => Promise<DailyInsulinSourceSummary>,
  signal?: AbortSignal,
): Promise<DailyInsulinComparisonPresentation> {
  const previous: DailyInsulinSourceSummary[] = [];
  let next = 0;
  // Stagger starts so two warm workers cannot spend the same turn scanning
  // records. Slow profile requests can still overlap.
  let turn = Promise.resolve();
  const worker = async (): Promise<void> => {
    while (next < windows.previousDays.length) {
      const index = next++;
      const period = windows.previousDays[index];
      if (period) {
        if (signal) {
          turn = turn.then(() => yieldForNavigation(signal));
          await turn;
        }
        previous[index] = await loadSummary(period);
      }
    }
  };
  await Promise.all([worker(), worker()]);
  assertDailyReadActive(signal);
  return buildDailyInsulinComparison(windows, previous);
}
