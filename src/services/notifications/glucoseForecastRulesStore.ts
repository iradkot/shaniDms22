import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getLegacyPredictedLowMinutes,
  isGlucoseForecastMinutes,
} from '../../modules/alerts/domain/alertRules';
import {
  GLUCOSE_FORECAST_RULE_ID_PREFIX,
  isGlucoseForecastRuleId,
} from '../../modules/alerts/domain/forecastRuleIdentity';
import {withLocalAccountWrite} from '../../modules/privacy/localAccountCleanup';
import type {NotificationResponse} from '../../types/notifications';
import type {NotificationStoreScope} from './localNotificationsStore';

const partitionTails = new Map<string, Promise<void>>();
const LEGACY_LOW_THRESHOLD_MG_DL = 70;

const partitionKeys = (scope: NotificationStoreScope) => {
  const scopeId = scope.scopeId.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(scopeId)) {
    throw new Error('Glucose forecast alert scope is invalid.');
  }
  const owner = encodeURIComponent(scope.ownerProductUserId ?? '');
  return {
    legacy: `notifications:forecast-rules:v1:${owner}:${scopeId}`,
    general: `notifications:forecast-rules:v2:${owner}:${scopeId}`,
  };
};

const legacySettingKey = (scope: NotificationStoreScope): string =>
  `notifications:predicted-low:v1:${scope.scopeId}:minutes`;

const isLegacyForecastMinutes = (value: unknown): value is 5 | 10 =>
  value === 5 || value === 10;

async function readLegacyMinutes(
  scope: NotificationStoreScope,
): Promise<5 | 10 | undefined> {
  const raw = await AsyncStorage.getItem(legacySettingKey(scope));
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

const legacyMinutesFor = (
  rule: Pick<NotificationResponse, 'range_start' | 'range_end' | 'trend'>,
  minutes: unknown,
): 5 | 10 | undefined =>
  getLegacyPredictedLowMinutes({
    forecastMinutes: minutes,
    lowerBoundMgDl: Number(rule.range_start),
    upperBoundMgDl: Number(rule.range_end),
    trend: rule.trend === 'Flat' ? 'any' : rule.trend,
  });

function decodeForecastRule(
  stored: StoredForecastRule | null,
): NotificationResponse | undefined {
  if (typeof stored?.id !== 'string' || !isGlucoseForecastRuleId(stored.id)) {
    return undefined;
  }
  const {predicted_low_minutes: legacyMinutes, forecast_minutes: minutes, ...rule} =
    stored;
  if (minutes !== undefined) {
    return legacyMinutes === undefined && isGlucoseForecastMinutes(minutes)
      ? {...rule, forecast_minutes: minutes}
      : undefined;
  }
  const compatibleMinutes = legacyMinutesFor(rule, legacyMinutes);
  return compatibleMinutes === undefined
    ? undefined
    : {...rule, forecast_minutes: compatibleMinutes};
}

function decodeRules(
  raw: string | null,
  scope: NotificationStoreScope,
): {rules: NotificationResponse[]; containsCanonicalRows: boolean} {
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (
      stored?.ownerProductUserId === scope.ownerProductUserId &&
      Array.isArray(stored?.rules)
    ) {
      const rows = stored.rules as readonly (StoredForecastRule | null)[];
      return {
        rules: rows
          .map(decodeForecastRule)
          .filter((rule): rule is NotificationResponse => rule !== undefined),
        containsCanonicalRows: rows.some(row => row?.forecast_minutes !== undefined),
      };
    }
  } catch {
    // Keep the existing partition marker even if its contents are invalid.
  }
  return {rules: [], containsCanonicalRows: false};
}

function writePartitions(
  scope: NotificationStoreScope,
  keys: ReturnType<typeof partitionKeys>,
  rules: readonly NotificationResponse[],
): Promise<void> {
  const legacyRules: (Omit<NotificationResponse, 'forecast_minutes'> & {
    predicted_low_minutes: 5 | 10;
  })[] = [];
  const generalRules: NotificationResponse[] = [];
  for (const rule of rules) {
    const {forecast_minutes, ...legacyRule} = rule;
    const minutes = legacyMinutesFor(legacyRule, forecast_minutes);
    if (minutes === undefined) {
      generalRules.push(rule);
    } else {
      legacyRules.push({...legacyRule, predicted_low_minutes: minutes});
    }
  }
  // Moving a rule between formats must remove its previous copy in the same write.
  return AsyncStorage.multiSet([
    [
      keys.legacy,
      JSON.stringify({ownerProductUserId: scope.ownerProductUserId, rules: legacyRules}),
    ],
    [
      keys.general,
      JSON.stringify({ownerProductUserId: scope.ownerProductUserId, rules: generalRules}),
    ],
  ]);
}

/** Serializes migration, rule edits, and delivered-alert history for a Workspace. */
export async function transactForecastRules<Result>(
  scope: NotificationStoreScope,
  change: (current: readonly NotificationResponse[]) => {
    readonly result: Result;
    readonly next?: readonly NotificationResponse[];
  },
): Promise<Result> {
  const keys = partitionKeys(scope);
  const key = keys.general;
  const previous = partitionTails.get(key) ?? Promise.resolve();
  const pending = previous.then(async () => {
    const [legacyStored, generalStored] = await Promise.all([
      AsyncStorage.getItem(keys.legacy),
      AsyncStorage.getItem(keys.general),
    ]);
    const legacyMinutes =
      legacyStored === null && generalStored === null
        ? await readLegacyMinutes(scope)
        : undefined;
    const legacy = decodeRules(legacyStored, scope);
    const general = decodeRules(generalStored, scope);
    const combined = new Map<string, NotificationResponse>();
    for (const rule of [...legacy.rules, ...general.rules]) {
      combined.set(rule.id, rule);
    }
    const current =
      legacyMinutes === undefined
        ? [...combined.values()]
        : [migratedRule(legacyMinutes)];
    const {result, next} = change(current);
    if (
      next !== undefined ||
      legacyStored === null ||
      // The first generalized APK saved its canonical rows in v1.
      legacy.containsCanonicalRows ||
      general.rules.some(rule => legacyMinutesFor(rule, rule.forecast_minutes) !== undefined) ||
      combined.size !== legacy.rules.length + general.rules.length
    ) {
      // Even an empty partition records migration, so deleting its last rule
      // cannot recreate the legacy alert.
      await withLocalAccountWrite(
        AsyncStorage,
        scope.ownerProductUserId,
        async () => {
          await writePartitions(scope, keys, next ?? current);
          if (legacyMinutes !== undefined) {
            await AsyncStorage.removeItem(legacySettingKey(scope)).catch(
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
