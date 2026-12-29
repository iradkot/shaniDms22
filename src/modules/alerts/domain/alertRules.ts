import {isGlucoseForecastRuleId} from './forecastRuleIdentity';

export const ALERT_RULE_TRENDS = [
  'any',
  'double-down',
  'single-down',
  'forty-five-down',
  'forty-five-up',
  'single-up',
  'double-up',
] as const;

export type AlertRuleTrend = (typeof ALERT_RULE_TRENDS)[number];

/** Signed steepness: negative falls, positive rises. */
const TREND_STEEPNESS: Readonly<Record<Exclude<AlertRuleTrend, 'any'>, number>> = {
  'double-down': -3,
  'single-down': -2,
  'forty-five-down': -1,
  'forty-five-up': 1,
  'single-up': 2,
  'double-up': 3,
};

/** A directional rule means "at least this steep in that direction". */
export const alertRuleTrendMatches = (
  ruleTrend: AlertRuleTrend,
  observed: AlertRuleTrend | undefined,
): boolean => {
  if (ruleTrend === 'any') {
    return true;
  }
  if (observed === undefined || observed === 'any') {
    return false;
  }
  const required = TREND_STEEPNESS[ruleTrend];
  const actual = TREND_STEEPNESS[observed];
  return required < 0 ? actual <= required : actual >= required;
};

/** Below this, glucose is urgently low and may break through a cooldown once. */
export const URGENT_LOW_MG_DL = 54;

export const GLUCOSE_FORECAST_MINUTES = [5, 10, 15] as const;
export type GlucoseForecastMinutes = (typeof GLUCOSE_FORECAST_MINUTES)[number];

export const isGlucoseForecastMinutes = (
  value: unknown,
): value is GlucoseForecastMinutes =>
  GLUCOSE_FORECAST_MINUTES.some(minutes => minutes === value);

/** The only forecast rule the earlier Android build understands. */
export const getLegacyPredictedLowMinutes = ({
  forecastMinutes,
  lowerBoundMgDl,
  upperBoundMgDl,
  trend,
}: {
  readonly forecastMinutes?: unknown;
  readonly lowerBoundMgDl: number;
  readonly upperBoundMgDl: number;
  readonly trend: unknown;
}): 5 | 10 | undefined =>
  (forecastMinutes === 5 || forecastMinutes === 10) &&
  lowerBoundMgDl === 70 &&
  upperBoundMgDl === 1000 &&
  trend === 'any'
    ? forecastMinutes
    : undefined;

export const ALERT_RULE_CONDITIONS = [
  'below',
  'above',
  'outside-range',
] as const;

export type AlertRuleCondition = (typeof ALERT_RULE_CONDITIONS)[number];

export interface AlertRuleBounds {
  readonly lowerBoundMgDl: number;
  readonly upperBoundMgDl: number;
}

/**
 * Encodes a one-sided condition without changing the persisted v1 rule shape.
 * The domain limits (1 and 1000 mg/dL) act as inactive sentinels.
 */
export const encodeAlertRuleConditionBounds = (
  condition: AlertRuleCondition,
  bounds: AlertRuleBounds,
): AlertRuleBounds => {
  switch (condition) {
    case 'below':
      return {lowerBoundMgDl: bounds.lowerBoundMgDl, upperBoundMgDl: 1000};
    case 'above':
      return {lowerBoundMgDl: 1, upperBoundMgDl: bounds.upperBoundMgDl};
    case 'outside-range':
      return {...bounds};
  }
};

/** Infers the display condition used to encode a persisted v1 rule. */
export const inferAlertRuleCondition = (
  bounds: AlertRuleBounds,
): AlertRuleCondition => {
  if (bounds.upperBoundMgDl === 1000 && bounds.lowerBoundMgDl > 1) {
    return 'below';
  }
  if (bounds.lowerBoundMgDl === 1 && bounds.upperBoundMgDl < 1000) {
    return 'above';
  }
  return 'outside-range';
};

export interface AlertRuleInput {
  readonly name: string;
  readonly enabled: boolean;
  readonly lowerBoundMgDl: number;
  readonly upperBoundMgDl: number;
  /** Local wall-clock minute, inclusive, from 0 through 1439. */
  readonly activeFromMinute: number;
  /** Local wall-clock minute, inclusive, from 0 through 1439. */
  readonly activeToMinute: number;
  readonly trend: AlertRuleTrend;
  /** A device-local forecast window. Omission means a measured glucose rule. */
  readonly forecastMinutes?: GlucoseForecastMinutes;
}

export interface AlertRule extends AlertRuleInput {
  readonly id: string;
  /** Factual trigger timestamps retained by the source, newest last. */
  readonly triggeredAtMs: readonly number[];
}

export interface AlertRuleObservation {
  readonly valueMgDl: number;
  readonly trend?: AlertRuleTrend;
}

export type AlertRuleEvaluation =
  | {readonly trigger: true; readonly reason: 'outside-range'}
  | {
      readonly trigger: false;
      readonly reason:
        | 'forecast-required'
        | 'disabled'
        | 'invalid-observation'
        | 'inactive-window'
        | 'inside-range'
        | 'trend-mismatch'
        | 'cooldown';
    };

const localMinuteOfDay = (timestampMs: number): number => {
  const date = new Date(timestampMs);
  return date.getHours() * 60 + date.getMinutes();
};

const isMinuteInWindow = (minute: number, from: number, to: number): boolean =>
  from <= to ? minute >= from && minute <= to : minute >= from || minute <= to;

/**
 * Pure, deterministic alert decision. Glucose limits are strict: a value
 * exactly on either configured boundary remains inside the range.
 */
export const evaluateAlertRule = (
  rule: AlertRule,
  observation: AlertRuleObservation,
  evaluatedAtMs: number,
  options: {
    readonly cooldownMs?: number;
    /** Glucose at the rule's latest trigger, when it is known. */
    readonly lastTriggeredValueMgDl?: number;
  } = {},
): AlertRuleEvaluation => {
  if (rule.forecastMinutes !== undefined || isGlucoseForecastRuleId(rule.id)) {
    return {trigger: false, reason: 'forecast-required'};
  }
  if (!rule.enabled) {
    return {trigger: false, reason: 'disabled'};
  }
  if (
    !Number.isFinite(observation.valueMgDl) ||
    observation.valueMgDl < 1 ||
    observation.valueMgDl > 1000 ||
    !Number.isSafeInteger(evaluatedAtMs) ||
    evaluatedAtMs <= 0
  ) {
    return {trigger: false, reason: 'invalid-observation'};
  }
  if (
    !isMinuteInWindow(
      localMinuteOfDay(evaluatedAtMs),
      rule.activeFromMinute,
      rule.activeToMinute,
    )
  ) {
    return {trigger: false, reason: 'inactive-window'};
  }
  const condition = inferAlertRuleCondition(rule);
  const thresholdCrossed =
    condition === 'below'
      ? observation.valueMgDl < rule.lowerBoundMgDl
      : condition === 'above'
      ? observation.valueMgDl > rule.upperBoundMgDl
      : observation.valueMgDl < rule.lowerBoundMgDl ||
        observation.valueMgDl > rule.upperBoundMgDl;
  if (!thresholdCrossed) {
    return {trigger: false, reason: 'inside-range'};
  }
  if (!alertRuleTrendMatches(rule.trend, observation.trend)) {
    return {trigger: false, reason: 'trend-mismatch'};
  }
  const cooldownMs = options.cooldownMs ?? 0;
  const lastTriggeredAtMs = rule.triggeredAtMs[rule.triggeredAtMs.length - 1];
  const lastValue = options.lastTriggeredValueMgDl;
  // Firing again records a value below 54, so this happens once per cooldown.
  const becameUrgentLow =
    condition !== 'above' &&
    observation.valueMgDl < rule.lowerBoundMgDl &&
    observation.valueMgDl < URGENT_LOW_MG_DL &&
    lastValue !== undefined &&
    lastValue >= URGENT_LOW_MG_DL;
  if (
    !becameUrgentLow &&
    cooldownMs > 0 &&
    lastTriggeredAtMs !== undefined &&
    Number.isFinite(lastTriggeredAtMs) &&
    evaluatedAtMs - lastTriggeredAtMs < cooldownMs
  ) {
    return {trigger: false, reason: 'cooldown'};
  }
  return {trigger: true, reason: 'outside-range'};
};

export type AlertRuleValidationCode =
  | 'name-required'
  | 'name-too-long'
  | 'glucose-not-integer'
  | 'glucose-out-of-bounds'
  | 'glucose-range-order'
  | 'time-not-integer'
  | 'time-out-of-bounds'
  | 'time-window-empty'
  | 'invalid-glucose-forecast-rule'
  | 'unreachable-glucose-forecast-bounds';

export interface AlertRuleValidationIssue {
  readonly code: AlertRuleValidationCode;
  readonly field:
    | 'name'
    | 'lowerBoundMgDl'
    | 'upperBoundMgDl'
    | 'activeFromMinute'
    | 'activeToMinute'
    | 'forecastMinutes';
}

export type AlertRuleValidationResult =
  | {readonly ok: true; readonly value: AlertRuleInput}
  | {
      readonly ok: false;
      readonly issues: readonly AlertRuleValidationIssue[];
    };

const isIntegerInRange = (value: number, minimum: number, maximum: number) =>
  Number.isSafeInteger(value) && value >= minimum && value <= maximum;

/**
 * Validates the complete persisted rule before it reaches a repository.
 * A start later than the end is intentionally valid and means overnight.
 */
export const validateAlertRuleInput = (
  input: AlertRuleInput,
): AlertRuleValidationResult => {
  const issues: AlertRuleValidationIssue[] = [];
  const name = input.name.trim();

  if (name.length === 0) {
    issues.push({code: 'name-required', field: 'name'});
  } else if (name.length > 80) {
    issues.push({code: 'name-too-long', field: 'name'});
  }

  for (const [field, value] of [
    ['lowerBoundMgDl', input.lowerBoundMgDl],
    ['upperBoundMgDl', input.upperBoundMgDl],
  ] as const) {
    if (!Number.isSafeInteger(value)) {
      issues.push({code: 'glucose-not-integer', field});
    } else if (!isIntegerInRange(value, 1, 1000)) {
      issues.push({code: 'glucose-out-of-bounds', field});
    }
  }

  const boundsInRange =
    isIntegerInRange(input.lowerBoundMgDl, 1, 1000) &&
    isIntegerInRange(input.upperBoundMgDl, 1, 1000);
  if (boundsInRange && input.lowerBoundMgDl >= input.upperBoundMgDl) {
    issues.push({code: 'glucose-range-order', field: 'upperBoundMgDl'});
  }

  for (const [field, value] of [
    ['activeFromMinute', input.activeFromMinute],
    ['activeToMinute', input.activeToMinute],
  ] as const) {
    if (!Number.isSafeInteger(value)) {
      issues.push({code: 'time-not-integer', field});
    } else if (!isIntegerInRange(value, 0, 1439)) {
      issues.push({code: 'time-out-of-bounds', field});
    }
  }

  if (
    isIntegerInRange(input.activeFromMinute, 0, 1439) &&
    input.activeFromMinute === input.activeToMinute
  ) {
    issues.push({code: 'time-window-empty', field: 'activeToMinute'});
  }

  if (
    input.forecastMinutes !== undefined &&
    (!isGlucoseForecastMinutes(input.forecastMinutes) ||
      input.trend !== 'any')
  ) {
    issues.push({code: 'invalid-glucose-forecast-rule', field: 'forecastMinutes'});
  }
  // The Loop parser accepts predictions from 10 through 1000 mg/dL.
  if (
    input.forecastMinutes !== undefined &&
    boundsInRange &&
    input.lowerBoundMgDl <= 10 &&
    input.upperBoundMgDl >= 1000
  ) {
    issues.push({
      code: 'unreachable-glucose-forecast-bounds',
      field: 'lowerBoundMgDl',
    });
  }

  if (issues.length > 0) {
    return {ok: false, issues};
  }

  return {
    ok: true,
    value: {
      ...input,
      name,
    },
  };
};

/** Strict `HH:mm` parser for local wall-clock form input. */
export const parseClockTime = (value: string): number | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return undefined;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return isIntegerInRange(hour, 0, 23) && isIntegerInRange(minute, 0, 59)
    ? hour * 60 + minute
    : undefined;
};

export const formatClockTime = (minuteOfDay: number): string => {
  if (!isIntegerInRange(minuteOfDay, 0, 1439)) {
    throw new Error('Clock minute must be an integer from 0 through 1439.');
  }
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(
    minuteOfDay % 60,
  ).padStart(2, '0')}`;
};
