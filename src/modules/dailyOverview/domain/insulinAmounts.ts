export const validUnits = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

export const finiteSum = (
  basal: number | undefined,
  bolus: number | undefined,
) => {
  if (!validUnits(basal) || !validUnits(bolus)) {
    return undefined;
  }
  const total = basal + bolus;
  return Number.isFinite(total) ? total : undefined;
};

// All displays and comparisons require an explicitly supplied, consistent
// estimate. A partial recorded subtotal is never a substitute.
export const explicitEstimatedTotal = (value: {
  readonly estimatedBasalUnits?: number;
  readonly bolusUnits?: number;
  readonly estimatedTotalUnits?: number;
}) => {
  const total = finiteSum(value.estimatedBasalUnits, value.bolusUnits);
  return total !== undefined &&
    validUnits(value.estimatedTotalUnits) &&
    Math.abs(total - value.estimatedTotalUnits) <=
      Math.max(1e-6, value.estimatedTotalUnits * 1e-9)
    ? total
    : undefined;
};
