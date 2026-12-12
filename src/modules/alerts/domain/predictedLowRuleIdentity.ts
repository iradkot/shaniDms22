export const PREDICTED_LOW_RULE_ID_PREFIX = 'forecast_rule_';

export const isPredictedLowRuleId = (id: string): boolean =>
  id.startsWith(PREDICTED_LOW_RULE_ID_PREFIX);
