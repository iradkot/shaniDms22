import type {
  AlertRuleCondition,
  GlucoseForecastMinutes,
} from '../../modules/alerts';
import type {DestinationLocale} from '../destinations';

type ThresholdValue = number | string;

const CONDITION_COPY = {
  en: {
    below: (lower: ThresholdValue) => `below ${lower}`,
    above: (_lower: ThresholdValue, upper: ThresholdValue) => `above ${upper}`,
    'outside-range': (lower: ThresholdValue, upper: ThresholdValue) =>
      `below ${lower} or above ${upper}`,
  },
  he: {
    below: (lower: ThresholdValue) => `מתחת ל־${lower}`,
    above: (_lower: ThresholdValue, upper: ThresholdValue) => `מעל ל־${upper}`,
    'outside-range': (lower: ThresholdValue, upper: ThresholdValue) =>
      `מתחת ל־${lower} או מעל ל־${upper}`,
  },
} as const;

export const formatGlucoseForecastCondition = (
  locale: DestinationLocale,
  minutes: GlucoseForecastMinutes,
  condition: AlertRuleCondition,
  lower: ThresholdValue,
  upper: ThresholdValue,
): string => {
  const threshold = CONDITION_COPY[locale][condition](lower, upper);
  return locale === 'he'
    ? `תחזית ${threshold} mg/dL בתוך ${minutes} דקות`
    : `Forecast ${threshold} mg/dL within ${minutes} minutes`;
};
