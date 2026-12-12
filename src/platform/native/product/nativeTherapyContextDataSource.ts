import {
  fetchTreatmentsForDateRangeWithMetadata,
  type NightscoutRangeResult,
} from '../../../api/apiRequests';
import type {JournalWorkspace} from '../../../modules/journal';
import {
  type TherapyContextDataSource,
  type TrendsDataSource,
  type TrendsRangeThresholds,
} from '../../../modules/trends';
import {buildNightscoutTherapyContext} from '../../nightscout/therapyContextProjection';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NativeTherapyContextDataSourceDependencies {
  readonly glucoseDataSource: TrendsDataSource;
  readonly journal?: JournalWorkspace;
  readonly thresholds?: Pick<
    TrendsRangeThresholds,
    'targetMinMgDl' | 'targetMaxMgDl'
  >;
  readonly loadTreatments?: (
    start: Date,
    end: Date,
  ) => Promise<NightscoutRangeResult<Record<string, unknown>>>;
}

/** Native read adapter. Empty facts stay empty; source failures reject. */
export const createNativeTherapyContextDataSource = (
  dependencies: NativeTherapyContextDataSourceDependencies,
): TherapyContextDataSource => {
  const loadTreatments =
    dependencies.loadTreatments ?? fetchTreatmentsForDateRangeWithMetadata;
  return {
    async loadTherapyContext(period) {
      const [glucose, treatmentRange] = await Promise.all([
        dependencies.glucoseDataSource.loadGlucoseSnapshot
          ? dependencies.glucoseDataSource.loadGlucoseSnapshot(period)
          : dependencies.glucoseDataSource
              .loadGlucoseSamples(period)
              .then(samples => ({
                samples,
                freshness: {kind: 'unknown' as const},
              })),
        loadTreatments(
          new Date(period.startMs - DAY_MS),
          new Date(period.endMs - 1),
        ),
      ]);
      return buildNightscoutTherapyContext({
        period,
        treatmentRange,
        glucoseSamples: glucose.samples,
        sourceReliability:
          glucose.freshness.kind === 'fresh' ? 'reliable' : 'unverified',
        journal: dependencies.journal,
        thresholds: dependencies.thresholds,
      });
    },
  };
};
