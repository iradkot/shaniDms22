import {NativeModules, Platform} from 'react-native';

import {
  ALERT_RULE_TRENDS,
  getLegacyPredictedLowMinutes,
  type AlertDeliveryMode,
  type AlertRule,
  type AlertRuleTrend,
} from 'app/modules/alerts';
import {isGlucoseForecastRuleId} from 'app/modules/alerts/domain/forecastRuleIdentity';

/**
 * Android evaluates glucose alert rules natively, so alerts keep working while
 * the app is closed. This file is the JavaScript side of that contract; the
 * native side is GlucoseAlertRules.kt / GlucoseLiveModule.kt.
 */
type GlucoseAlertsNativeModule = {
  evaluateGlucoseForecastRules?: (
    workspaceScopeId: string,
    sourceIdentity: string,
    statusJson: string,
  ) => void;
  configureGlucoseAlerts?: (configurationJson: string | null) => void;
  getGlucoseAlertingStatus?: (
    workspaceScopeId: string | null,
  ) => Promise<{backgroundSyncReady: boolean; alertsActive: boolean}>;
  getPendingGlucoseAlertOccurrences?: () => Promise<string>;
  acknowledgeGlucoseAlertOccurrences?: (ids: readonly string[]) => void;
  getAlarmSound?: () => Promise<NativeAlarmSound>;
  pickAlarmSound?: () => Promise<NativeAlarmSound | null>;
  testAlarm?: () => void;
  stopAlarm?: () => void;
  getBackgroundAlertStatus?: () => Promise<BackgroundAlertStatus>;
  requestIgnoreBatteryOptimizations?: () => Promise<boolean>;
  openExactAlarmSettings?: () => Promise<boolean>;
  openNotificationSettings?: () => Promise<boolean>;
};

export interface NativeAlarmSound {
  /** Null means the phone's default alarm sound. */
  readonly uri: string | null;
  readonly isDefault: boolean;
  readonly title: string | null;
}

export interface BackgroundAlertStatus {
  readonly notificationsEnabled: boolean;
  readonly ignoringBatteryOptimizations: boolean;
  readonly exactAlarmsAllowed: boolean;
}

const nativeModule: GlucoseAlertsNativeModule | undefined =
  Platform.OS === 'android'
    ? (NativeModules.GlucoseLiveModule as GlucoseAlertsNativeModule | undefined)
    : undefined;

/** True when this device checks alert rules in the background natively. */
export const isNativeGlucoseAlertingAvailable = (): boolean =>
  typeof nativeModule?.configureGlucoseAlerts === 'function';

export const isNativeGlucoseForecastAlertingAvailable = (): boolean =>
  typeof nativeModule?.evaluateGlucoseForecastRules === 'function';

export function evaluateNativeGlucoseForecastRules(
  workspaceScopeId: string,
  sourceIdentity: string,
  status: unknown,
): void {
  if (status === null || status === undefined) {
    return;
  }
  try {
    nativeModule?.evaluateGlucoseForecastRules?.(
      workspaceScopeId,
      sourceIdentity,
      JSON.stringify(status),
    );
  } catch (error) {
    console.warn('androidGlucoseAlerts: forecast evaluation failed', error);
  }
}

export interface NativeGlucoseAlertConfigurationInput {
  readonly workspaceScopeId: string;
  readonly sourceIdentity: string;
  readonly locale: 'en' | 'he';
  readonly deliveryMode: AlertDeliveryMode;
  readonly rules: readonly AlertRule[];
}

const serializeAlertRule = (rule: AlertRule) => ({
  id: rule.id,
  name: rule.name,
  enabled: rule.enabled,
  lowerBoundMgDl: rule.lowerBoundMgDl,
  upperBoundMgDl: rule.upperBoundMgDl,
  activeFromMinute: rule.activeFromMinute,
  activeToMinute: rule.activeToMinute,
  trend: rule.trend,
  lastTriggeredAtMs:
    rule.triggeredAtMs.length > 0 ? Math.max(...rule.triggeredAtMs) : null,
});

/** Serialized shape read by parseNativeAlertConfiguration in Kotlin. */
export const buildNativeGlucoseAlertConfiguration = (
  input: NativeGlucoseAlertConfigurationInput,
): string => {
  const rules = [];
  const forecastRules = [];
  for (const rule of input.rules) {
    const serialized = serializeAlertRule(rule);
    if (rule.forecastMinutes !== undefined) {
      const legacyMinutes = getLegacyPredictedLowMinutes(rule);
      forecastRules.push({
        ...serialized,
        // An older native build can evaluate the compatible rules after rollback.
        ...(legacyMinutes === undefined
          ? {forecastMinutes: rule.forecastMinutes}
          : {predictedLowMinutes: legacyMinutes}),
      });
    } else if (!isGlucoseForecastRuleId(rule.id)) {
      rules.push(serialized);
    }
  }
  return JSON.stringify({
    version: 1,
    workspaceScopeId: input.workspaceScopeId,
    sourceIdentity: input.sourceIdentity,
    locale: input.locale,
    deliveryMode: input.deliveryMode,
    rules,
    // Older native builds only read the measured rules array.
    ...(forecastRules.length > 0 ? {forecastRules} : {}),
  });
};

export function configureNativeGlucoseAlerts(
  configurationJson: string | null,
): void {
  try {
    nativeModule?.configureGlucoseAlerts?.(configurationJson);
  } catch (error) {
    console.warn('androidGlucoseAlerts: configure failed', error);
  }
}

/**
 * True only when native code is checking this Workspace's rules right now:
 * background sync can read glucose, and it holds this Workspace's rules for the
 * same Nightscout source. Otherwise the app must keep checking them itself.
 */
export async function isNativeGlucoseAlertingActive(
  workspaceScopeId: string,
): Promise<boolean> {
  if (typeof nativeModule?.getGlucoseAlertingStatus !== 'function') {
    return false;
  }
  try {
    const status = await nativeModule.getGlucoseAlertingStatus(
      workspaceScopeId,
    );
    return status?.alertsActive === true;
  } catch {
    return false;
  }
}

/** An alert that fired natively and still has to reach the Update Center. */
interface NativeAlertOccurrenceIdentity {
  readonly id: string;
  readonly workspaceScopeId: string;
  readonly occurredAtMs: number;
}

export interface NativeGlucoseForecastOccurrence extends NativeAlertOccurrenceIdentity {
  readonly forecast: {readonly title: string; readonly body: string};
  readonly ruleId?: string;
}

export interface NativeGlucoseAlertOccurrence extends NativeAlertOccurrenceIdentity {
  readonly valueMgDl: number;
  readonly observationTrend?: AlertRuleTrend;
  readonly rule: {
    readonly id: string;
    readonly name: string;
    readonly lowerBoundMgDl: number;
    readonly upperBoundMgDl: number;
    readonly activeFromMinute: number;
    readonly activeToMinute: number;
    readonly trend: AlertRuleTrend;
  };
}

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isInteger = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max;

const isTrend = (value: unknown): value is AlertRuleTrend =>
  typeof value === 'string' &&
  (ALERT_RULE_TRENDS as readonly string[]).includes(value);

type NativeAlertOccurrence = NativeGlucoseAlertOccurrence | NativeGlucoseForecastOccurrence;

const decodeOccurrence = (
  value: unknown,
): NativeAlertOccurrence | undefined => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !/^[A-Za-z0-9._:-]{1,240}$/.test(value.id) ||
    typeof value.workspaceScopeId !== 'string' ||
    !isInteger(value.occurredAtMs, 1, Number.MAX_SAFE_INTEGER)
  ) {
    return undefined;
  }
  const identity = {
    id: value.id,
    workspaceScopeId: value.workspaceScopeId,
    occurredAtMs: value.occurredAtMs,
  };
  if (isRecord(value.forecast)) {
    const {title, body} = value.forecast;
    return typeof title === 'string' && typeof body === 'string'
      ? {
          ...identity,
          forecast: {title, body},
          ...(typeof value.ruleId === 'string' && isGlucoseForecastRuleId(value.ruleId)
            ? {ruleId: value.ruleId}
            : {}),
        }
      : undefined;
  }
  const rule = value.rule;
  if (
    !isRecord(rule) ||
    !isInteger(value.valueMgDl, 1, 1000) ||
    typeof rule.id !== 'string' ||
    typeof rule.name !== 'string' ||
    !isInteger(rule.lowerBoundMgDl, 1, 1000) ||
    !isInteger(rule.upperBoundMgDl, 1, 1000) ||
    !isInteger(rule.activeFromMinute, 0, 1439) ||
    !isInteger(rule.activeToMinute, 0, 1439) ||
    !isTrend(rule.trend)
  ) {
    return undefined;
  }
  return {
    ...identity,
    valueMgDl: value.valueMgDl,
    ...(isTrend(value.observationTrend)
      ? {observationTrend: value.observationTrend}
      : {}),
    rule: {
      id: rule.id,
      name: rule.name,
      lowerBoundMgDl: rule.lowerBoundMgDl,
      upperBoundMgDl: rule.upperBoundMgDl,
      activeFromMinute: rule.activeFromMinute,
      activeToMinute: rule.activeToMinute,
      trend: rule.trend,
    },
  };
};

/** Malformed entries are returned as ids to drop, so they cannot block the queue. */
export const decodeNativeGlucoseAlertOccurrences = (
  raw: string,
): {
  readonly occurrences: readonly NativeAlertOccurrence[];
  readonly invalidIds: readonly string[];
} => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {occurrences: [], invalidIds: []};
  }
  if (!Array.isArray(parsed)) {
    return {occurrences: [], invalidIds: []};
  }
  const occurrences: NativeAlertOccurrence[] = [];
  const invalidIds: string[] = [];
  for (const item of parsed) {
    const decoded = decodeOccurrence(item);
    if (decoded) {
      occurrences.push(decoded);
    } else if (isRecord(item) && typeof item.id === 'string') {
      invalidIds.push(item.id);
    }
  }
  return {occurrences, invalidIds};
};

export async function getPendingNativeGlucoseAlertOccurrences(): Promise<string> {
  return (await nativeModule?.getPendingGlucoseAlertOccurrences?.()) ?? '[]';
}

export function acknowledgeNativeGlucoseAlertOccurrences(
  ids: readonly string[],
): void {
  if (ids.length === 0) {
    return;
  }
  try {
    nativeModule?.acknowledgeGlucoseAlertOccurrences?.([...ids]);
  } catch (error) {
    console.warn('androidGlucoseAlerts: acknowledge failed', error);
  }
}

export const nativeAlarmControls = {
  isAvailable: (): boolean =>
    typeof nativeModule?.pickAlarmSound === 'function' &&
    typeof nativeModule?.testAlarm === 'function',
  getSound: async (): Promise<NativeAlarmSound | undefined> =>
    nativeModule?.getAlarmSound?.(),
  pickSound: async (): Promise<NativeAlarmSound | null | undefined> =>
    nativeModule?.pickAlarmSound?.(),
  test: (): void => nativeModule?.testAlarm?.(),
  stop: (): void => nativeModule?.stopAlarm?.(),
};

export const nativeBackgroundAlertStatus = {
  get: async (): Promise<BackgroundAlertStatus | undefined> =>
    nativeModule?.getBackgroundAlertStatus?.(),
  requestIgnoreBatteryOptimizations: async (): Promise<boolean> =>
    (await nativeModule?.requestIgnoreBatteryOptimizations?.()) ?? false,
  openExactAlarmSettings: async (): Promise<boolean> =>
    (await nativeModule?.openExactAlarmSettings?.()) ?? false,
  openNotificationSettings: async (): Promise<boolean> =>
    (await nativeModule?.openNotificationSettings?.()) ?? false,
};
