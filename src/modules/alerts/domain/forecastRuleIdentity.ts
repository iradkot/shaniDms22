export const GLUCOSE_FORECAST_RULE_ID_PREFIX = 'forecast_rule_';

export const isGlucoseForecastRuleId = (id: string): boolean =>
  id.startsWith(GLUCOSE_FORECAST_RULE_ID_PREFIX);
