import type {
  TrendsRangeDistribution,
  TrendsRangeThresholds,
} from '../../modules/trends';

export const GLUCOSE_BANDS = [
  'veryLow',
  'low',
  'target',
  'high',
  'veryHigh',
] as const;
export type GlucoseBand = (typeof GLUCOSE_BANDS)[number];
export type GlucosePalette = Readonly<Record<GlucoseBand, string>>;

/** The keys bind the graph, legend and cutoffs to the same five bands. */
export const glucoseBands = (
  ranges: TrendsRangeDistribution,
  palette: GlucosePalette,
) =>
  GLUCOSE_BANDS.map(label => ({
    label,
    color: palette[label],
    percent: ranges[`${label}Percent`],
  }));

export const glucoseRangeLabels = (thresholds: TrendsRangeThresholds) => ({
  veryLow: `<${thresholds.veryLowMaxMgDl}`,
  low: `${thresholds.veryLowMaxMgDl}–<${thresholds.targetMinMgDl}`,
  target: `${thresholds.targetMinMgDl}–${thresholds.targetMaxMgDl}`,
  high: `>${thresholds.targetMaxMgDl}–${thresholds.highMaxMgDl}`,
  veryHigh: `>${thresholds.highMaxMgDl}`,
});
