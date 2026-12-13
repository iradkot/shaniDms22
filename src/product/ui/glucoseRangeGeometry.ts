// Normalize only the drawing. The original percentages remain in the legend.
export function rangeEdges(weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let end = 0;
  return [
    0,
    ...weights.map(weight => {
      end += weight;
      return total > 0 ? end / total : 0;
    }),
  ];
}

export const RING_RADIUS = 66;

export function rangeArc(
  edges: readonly number[],
  index: number,
  separated: boolean,
) {
  'worklet';
  const circumference = 2 * Math.PI * (separated ? RING_RADIUS : 59);
  const start = (edges[index] ?? 0) * circumference;
  const length = Math.max(0, (edges[index + 1] ?? 0) * circumference - start);
  // Taper the separator at both ends so the last gap closes smoothly at 100%.
  const gap = separated
    ? Math.max(0, Math.min(4, length / 3, (circumference - length) / 3))
    : 0;
  return {
    strokeDasharray: [length - gap, circumference],
    strokeDashoffset: -(start + gap / 2),
    strokeOpacity: length > 0 ? 1 : 0,
  };
}
