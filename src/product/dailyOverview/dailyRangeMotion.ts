// This stores only the drawn boundaries across a temporary loading placeholder.
export interface RangeMotion {
  current: number[] | undefined;
}
export interface RangePlotProps {
  readonly motion: RangeMotion;
  readonly edges: number[];
  readonly bands: readonly {readonly color: string; readonly label: string}[];
  readonly variant: 'ring' | 'bar';
  readonly size: number | '100%';
}
export const RANGE_DURATION_MS = 420;
