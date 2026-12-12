import AsyncStorage from '@react-native-async-storage/async-storage';
import {isGlucoseForecastMinutes} from '../../modules/alerts/domain/alertRules';
import {
  GLUCOSE_FORECAST_RULE_ID_PREFIX,
  isGlucoseForecastRuleId,
} from '../../modules/alerts/domain/forecastRuleIdentity';
import {withLocalAccountWrite} from '../../modules/privacy/localAccountCleanup';
import type {NotificationResponse} from '../../types/notifications';
import type {NotificationStoreScope} from './localNotificationsStore';

const partitionTails = new Map<string, Promise<void>>();
const LEGACY_LOW_THRESHOLD_MG_DL = 70;

const partitionKey = (scope: NotificationStoreScope): string => {
  const scopeId = scope.scopeId.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(scopeId)) {
    throw new Error('Glucose forecast alert scope is invalid.');
  }
  const owner = encodeURIComponent(scope.ownerProductUserId ?? '');
  return `notifications:forecast-rules:v1:${owner}:${scopeId}`;
};

const legacyKey = (scope: NotificationStoreScope): string =>
  `notifications:predicted-low:v1:${scope.scopeId}:minutes`;

const isLegacyForecastMinutes = (value: unknown): value is 5 | 10 =>
  value === 5 || value === 10;

async function readLegacyMinutes(
  scope: NotificationStoreScope,
): Promise<5 | 10 | undefined> {
  const raw = await AsyncStorage.getItem(legacyKey(scope));
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (
      stored?.ownerProductUserId === scope.ownerProductUserId &&
      isLegacyForecastMinutes(stored?.value)
    ) {
      return stored.value;
    }
  } catch {
    // Invalid legacy values cannot enable an alert.
  }
  return undefined;
}

const migratedRule = (minutes: 5 | 10): NotificationResponse => ({
  id: `${GLUCOSE_FORECAST_RULE_ID_PREFIX}legacy`,
  name: 'Predicted low glucose',
  enabled: true,
  forecast_minutes: minutes,
  range_start: LEGACY_LOW_THRESHOLD_MG_DL,
  range_end: 1000,
  hour_from_in_minutes: 0,
  hour_to_in_minutes: 1439,
  trend: 'Flat',
  times_called: [],
  time_read: 0,
});

type StoredForecastRule = NotificationResponse & {
  readonly predicted_low_minutes?: unknown;
};

function decodeForecastRule(
  stored: StoredForecastRule | null,
): NotificationResponse | undefined {
  if (typeof stored?.id !== 'string' || !isGlucoseForecastRuleId(stored.id)) {
    return undefined;
  }
  const {predicted_low_minutes: legacyMinutes, forecast_minutes: minutes, ...rule} =
    stored;
  if (minutes !== undefined) {
    return isGlucoseForecastMinutes(minutes)
      ? {...rule, forecast_minutes: minutes}
      : undefined;
  }
  // Before general forecast rules, only a low threshold of 70 was supported.
  if (
    !isLegacyForecastMinutes(legacyMinutes) ||
    Number(rule.range_start) !== LEGACY_LOW_THRESHOLD_MG_DL ||
    Number(rule.range_end) !== 1000
  ) {
    return undefined;
  }
  return {...rule, forecast_minutes: legacyMinutes};
}

function decodeRules(
  raw: string,
  scope: NotificationStoreScope,
): readonly NotificationResponse[] {
  try {
    const stored = JSON.parse(raw);
    if (
      stored?.ownerProductUserId === scope.ownerProductUserId &&
      Array.isArray(stored?.rules)
    ) {
      return (stored.rules as readonly (StoredForecastRule | null)[])
        .map(decodeForecastRule)
        .filter((rule): rule is NotificationResponse => rule !== undefined);
    }
  } catch {
    // Keep the existing partition marker even if its contents are invalid.
  }
  return [];
}

/** Serializes migration, rule edits, and delivered-alert history for a Workspace. */
export async function transactForecastRules<Result>(
  scope: NotificationStoreScope,
  change: (current: readonly NotificationResponse[]) => {
    readonly result: Result;
    readonly next?: readonly NotificationResponse[];
  },
): Promise<Result> {
  const key = partitionKey(scope);
  const previous = partitionTails.get(key) ?? Promise.resolve();
  const pending = previous.then(async () => {
    const stored = await AsyncStorage.getItem(key);
    const legacyMinutes =
      stored === null ? await readLegacyMinutes(scope) : undefined;
    const local = stored === null ? [] : decodeRules(stored, scope);
    const current =
      legacyMinutes === undefined ? local : [migratedRule(legacyMinutes)];
    const {result, next} = change(current);
    if (next !== undefined || stored === null) {
      // Even an empty partition records migration, so deleting its last rule
      // cannot recreate the legacy alert.
      await withLocalAccountWrite(
        AsyncStorage,
        scope.ownerProductUserId,
        async () => {
          await AsyncStorage.setItem(
            key,
            JSON.stringify({
              ownerProductUserId: scope.ownerProductUserId,
              rules: next ?? current,
            }),
          );
          if (legacyMinutes !== undefined) {
            await AsyncStorage.removeItem(legacyKey(scope)).catch(
              () => undefined,
            );
          }
        },
      );
    }
    return result;
  });
  const tail = pending.then(
    () => undefined,
    () => undefined,
  );
  partitionTails.set(key, tail);
  try {
    return await pending;
  } finally {
    if (partitionTails.get(key) === tail) {
      partitionTails.delete(key);
    }
  }
}
