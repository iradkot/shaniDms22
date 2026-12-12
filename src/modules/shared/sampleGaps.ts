/** Sorted, clipped observations. Both boundary gaps count, even for a single reading. */
export const largestSampleGapMs = (
  samples: readonly {readonly timestampMs: number}[],
  startMs: number,
  endMs: number,
): number | undefined => {
  if (!samples.length) {
    return undefined;
  }
  let largest = 0;
  let previous = startMs;
  for (const {timestampMs} of samples) {
    largest = Math.max(largest, timestampMs - previous);
    previous = timestampMs;
  }
  return Math.max(largest, endMs - previous);
};
