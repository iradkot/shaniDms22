import {MINIMUM_ADEQUATE_COVERAGE_PERCENT} from '../../modules/trends';
import type {AgpComparisonEvidence} from './types';

type DataQuality = AgpComparisonEvidence['dataQuality'];

export function hasEnoughCoverage(quality: DataQuality) {
  return (
    quality.currentCoveragePct >= MINIMUM_ADEQUATE_COVERAGE_PERCENT &&
    quality.previousCoveragePct >= MINIMUM_ADEQUATE_COVERAGE_PERCENT
  );
}

export function hasCompleteBolusEvidenceInBothPeriods(quality: DataQuality) {
  return (
    quality.currentBolusEvidenceComplete &&
    quality.previousBolusEvidenceComplete
  );
}

export function diffNullable(
  current: number | null | undefined,
  previous: number | null | undefined,
) {
  return current == null || previous == null ? null : current - previous;
}
