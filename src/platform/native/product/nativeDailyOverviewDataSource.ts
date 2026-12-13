import AsyncStorage from '@react-native-async-storage/async-storage';
import {createDailySummaryStorage} from '../../../modules/dailyOverview/adapters/dailySummaryStorage';
import {
  assertActiveNightscoutCacheScope,
  createNightscoutCacheScope,
  nightscoutCacheKey,
  withNightscoutCacheWrite,
} from '../../../services/nightscoutCacheScope';
import {
  assertDailyReadActive,
  loadDailyInsulinComparison,
} from '../../../services/insulin/loadDailyInsulinComparison';
import type {
  DailyInsulinComparisonRequest,
  DailyInsulinSourceSummary,
  DailyOverviewDataSource,
} from '../../../modules/dailyOverview';
import {
  buildDailyInsulinComparison,
  createDailySummaryCache,
  getDailyInsulinComparisonWindows,
} from '../../../modules/dailyOverview';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  type TrendsDataSource,
  type TrendsGlucoseSnapshot,
} from '../../../modules/trends';
import {
  DAILY_INSULIN_DISPLAY_OPTIONS,
  recordedInsulinDataSource,
  type RecordedDailyInsulinBundle,
  type RecordedInsulinDataSource,
} from '../../../services/insulin/recordedInsulinDataSource';
import {isE2E} from '../../../utils/e2e';
import {createNativeTrendsDataSource} from './nativeTrendsDataSource';

export interface NativeDailyInsulinSummaryDependencies {
  readonly sourceRevision?: string;
  readonly recordedDataSource?: RecordedInsulinDataSource;
  readonly useE2EFixtures?: boolean;
  readonly includeEstimates?: boolean;
}
export interface NativeDailyInsulinSummaryLoader {
  (
    start: Date,
    end: Date,
    signal?: AbortSignal,
  ): Promise<DailyInsulinSourceSummary>;
  readonly loadComparison?: DailyOverviewDataSource['loadDailyInsulinComparison'];
  readonly loadDailyBundle?: (
    request: DailyInsulinComparisonRequest,
  ) => Promise<RecordedDailyInsulinBundle>;
}
export interface NativeDailyOverviewDataSourceDependencies
  extends NativeDailyInsulinSummaryDependencies {
  readonly summaryOwner?: {
    readonly productUserId: string;
    readonly baseUrl: string;
  };
  readonly glucoseDataSource?: TrendsDataSource;
  readonly loadInsulinSummary?: NativeDailyInsulinSummaryLoader;
  readonly now?: () => number;
}

/** Daily totals retain recorded facts and may add a separately labeled estimate. */
export const createNativeDailyInsulinSummaryLoader = (
  dependencies: NativeDailyInsulinSummaryDependencies = {},
): NativeDailyInsulinSummaryLoader => {
  const source = dependencies.recordedDataSource ?? recordedInsulinDataSource;
  const useFixtures = dependencies.useE2EFixtures ?? isE2E;
  const options = {
    includeEstimates:
      dependencies.includeEstimates ??
      DAILY_INSULIN_DISPLAY_OPTIONS.includeEstimates,
  };
  const load: NativeDailyInsulinSummaryLoader = async (start, end, signal) => {
    if (useFixtures || end.getTime() <= start.getTime()) {
      return {quality: 'unavailable'};
    }
    try {
      return await source.loadWindow(
        {
          startMs: start.getTime(),
          endMs: end.getTime(),
        },
        options,
        signal,
      );
    } catch {
      assertDailyReadActive(signal);
      return {quality: 'unavailable'};
    }
  };
  return Object.assign(load, {
    loadComparison: useFixtures
      ? undefined
      : (request: DailyInsulinComparisonRequest) =>
          source.loadDailyComparison(request, options),
    loadDailyBundle: async (
      request: DailyInsulinComparisonRequest,
    ): Promise<RecordedDailyInsulinBundle> => {
      if (!useFixtures) {
        try {
          return await source.loadDailyBundle(request, options);
        } catch {
          assertDailyReadActive(request.signal);
          /* Preserve independent CGM data. */
        }
      }
      return {
        current: {quality: 'unavailable'},
        comparison: buildDailyInsulinComparison(
          getDailyInsulinComparisonWindows(request),
          [],
        ),
      };
    },
  });
};

export const createNativeDailyOverviewDataSource = (
  dependencies: NativeDailyOverviewDataSourceDependencies = {},
): DailyOverviewDataSource => {
  const glucoseDataSource =
    dependencies.glucoseDataSource ?? createNativeTrendsDataSource();
  const loadInsulinSummary =
    dependencies.loadInsulinSummary ??
    createNativeDailyInsulinSummaryLoader(dependencies);
  const now = dependencies.now ?? Date.now;
  const owner = dependencies.summaryOwner;
  const scope =
    owner?.productUserId && !(dependencies.useE2EFixtures ?? isE2E)
      ? createNightscoutCacheScope(owner.baseUrl, owner.productUserId)
      : null;
  const loadSummary = async (
    startMs: number,
    endMs: number,
    signal?: AbortSignal,
  ): Promise<DailyInsulinSourceSummary> => {
    if (endMs <= startMs) {
      return {quality: 'unavailable'};
    }
    try {
      const start = new Date(startMs);
      const end = new Date(endMs);
      return await (signal
        ? loadInsulinSummary(start, end, signal)
        : loadInsulinSummary(start, end));
    } catch {
      assertDailyReadActive(signal);
      return {quality: 'unavailable'};
    }
  };
  return {
    ...(scope && owner
      ? {
          summaryCache: createDailySummaryCache(
            createDailySummaryStorage({
              storage: AsyncStorage,
              productUserId: owner.productUserId,
              scopeKey: nightscoutCacheKey(scope, 'daily-summary.v1'),
              assertSource: () => assertActiveNightscoutCacheScope(scope),
              withSourceWrite: write => withNightscoutCacheWrite(scope, write),
            }),
          ),
        }
      : {}),
    async loadDailyOverview(period, options) {
      assertDailyReadActive(options?.signal);
      const cutoff = Math.min(period.endMs, options?.asOfMs ?? now());
      const glucosePeriod = {
        startMs: period.startMs - DEFAULT_DAILY_CGM_INTERVAL_MS,
        endMs: cutoff,
      };
      const loadGlucose = async (): Promise<TrendsGlucoseSnapshot> => {
        if (cutoff <= period.startMs) {
          return {samples: [], freshness: {kind: 'unknown'}};
        }
        if (glucoseDataSource.loadGlucoseSnapshot) {
          return glucoseDataSource.loadGlucoseSnapshot(glucosePeriod);
        }
        return {
          samples: await glucoseDataSource.loadGlucoseSamples(glucosePeriod),
          freshness: {kind: 'unknown'},
        };
      };
      const [glucose, insulinSummary] = await Promise.all([
        loadGlucose(),
        loadSummary(period.startMs, cutoff, options?.signal),
      ]);
      assertDailyReadActive(options?.signal);
      return {
        glucoseSamples: glucose.samples,
        glucoseFreshness: glucose.freshness,
        insulinSummary,
      };
    },
    async loadDailyInsulinComparison(request) {
      assertDailyReadActive(request.signal);
      if (loadInsulinSummary.loadComparison) {
        return loadInsulinSummary.loadComparison(request);
      }
      if (loadInsulinSummary.loadDailyBundle) {
        return (await loadInsulinSummary.loadDailyBundle(request)).comparison;
      }
      // Keep explicitly injected callers compatible without changing the production transport.
      const windows = getDailyInsulinComparisonWindows(request);
      return loadDailyInsulinComparison(
        windows,
        period => loadSummary(period.startMs, period.endMs, request.signal),
        request.signal,
      );
    },
  };
};
