import AsyncStorage from '@react-native-async-storage/async-storage';
import {isPredictedLowMinutes} from '../../modules/alerts/domain/alertRules';
import {
  isPredictedLowRuleId,
  PREDICTED_LOW_RULE_ID_PREFIX,
} from '../../modules/alerts/domain/predictedLowRuleIdentity';
import {transactForecastRules} from './predictedLowRulesStore';
import {withLocalAccountWrite} from '../../modules/privacy/localAccountCleanup';

import {NotificationRequest, NotificationResponse} from 'app/types/notifications';

const LEGACY_STORAGE_KEY = 'notifications:rules:v1';

export interface NotificationStoreScope {
  /** Opaque product Workspace ID. Never pass a URL, email, or API token. */
  readonly scopeId: string;
  readonly ownerProductUserId?: string;
}

const storageKey = (scope?: NotificationStoreScope): string => {
  if (scope === undefined) {
    return LEGACY_STORAGE_KEY;
  }
  const scopeId = scope.scopeId.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(scopeId)) {
    throw new Error('Notification storage scope is invalid.');
  }
  return `notifications:rules:v2:${scopeId}`;
};

function safeArray(input: unknown): NotificationResponse[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input.filter(Boolean) as NotificationResponse[];
}

function sanitizeRequest(input: NotificationRequest): NotificationRequest {
  return {
    ...input,
    name: String(input.name ?? '').trim(),
    enabled: Boolean(input.enabled),
    range_start: Number(input.range_start),
    range_end: Number(input.range_end),
    hour_from_in_minutes: Number(input.hour_from_in_minutes),
    hour_to_in_minutes: Number(input.hour_to_in_minutes),
  };
}

function createId(prefix: string): string {
  return `${prefix}${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

async function readAll(
  scope?: NotificationStoreScope,
): Promise<NotificationResponse[]> {
  const raw = await AsyncStorage.getItem(storageKey(scope));
  if (!raw) {
    return [];
  }
  try {
    return safeArray(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function writeAll(
  items: NotificationResponse[],
  scope?: NotificationStoreScope,
): Promise<void> {
  await withLocalAccountWrite(AsyncStorage, scope?.ownerProductUserId,
    () => AsyncStorage.setItem(storageKey(scope), JSON.stringify(items.map(item => ({...item,
      ...(scope?.ownerProductUserId === undefined ? {} : {ownerProductUserId: scope.ownerProductUserId}),
    })))));
}

export async function getNotificationRules(
  scope?: NotificationStoreScope,
): Promise<NotificationResponse[]> {
  return readAll(scope);
}

export const getPredictedLowNotificationRules = (
  scope: NotificationStoreScope,
): Promise<readonly NotificationResponse[]> =>
  transactForecastRules(scope, rules => ({result: rules}));

function requireForecastScope(scope: NotificationStoreScope | undefined) {
  if (scope === undefined) {
    throw new Error('Predicted low alerts require a Workspace.');
  }
  return scope;
}

async function changeRules<Result>(
  forecast: boolean,
  scope: NotificationStoreScope | undefined,
  change: (current: readonly NotificationResponse[]) => {
    result: Result;
    next: NotificationResponse[];
  },
): Promise<Result> {
  if (forecast) {
    return transactForecastRules(requireForecastScope(scope), change);
  }
  const {result, next} = change(await readAll(scope));
  await writeAll(next, scope);
  return result;
}

export async function addNotificationRule(
  notification: NotificationRequest,
  scope?: NotificationStoreScope,
): Promise<NotificationResponse> {
  const forecast = notification.predicted_low_minutes !== undefined;
  if (forecast && !isPredictedLowMinutes(notification.predicted_low_minutes)) {
    throw new Error('Predicted low alert horizon is invalid.');
  }
  const created: NotificationResponse = {
    ...sanitizeRequest(notification),
    id: createId(forecast ? PREDICTED_LOW_RULE_ID_PREFIX : 'rule_'),
    related_user: null,
    times_called: [],
    time_read: 0,
  };
  return changeRules(forecast, scope, all => ({
    result: created,
    next: [created, ...all],
  }));
}

export async function updateNotificationRule(
  id: string,
  notification: NotificationRequest,
  scope?: NotificationStoreScope,
): Promise<void> {
  const forecast = isPredictedLowRuleId(id);
  if (forecast !== (notification.predicted_low_minutes !== undefined)) {
    throw new Error('An alert rule cannot change its trigger type.');
  }
  if (forecast && !isPredictedLowMinutes(notification.predicted_low_minutes)) {
    throw new Error('Predicted low alert horizon is invalid.');
  }
  return changeRules(forecast, scope, all => ({
    result: undefined,
    next: all.map(item =>
      item.id === id ? {...item, ...sanitizeRequest(notification)} : item,
    ),
  }));
}

export async function deleteNotificationRule(
  id: string,
  scope?: NotificationStoreScope,
): Promise<void> {
  return changeRules(isPredictedLowRuleId(id), scope, all => ({
    result: undefined,
    next: all.filter(item => item.id !== id),
  }));
}

export async function markNotificationRuleCalled(
  id: string,
  calledAtMs: number,
  scope?: NotificationStoreScope,
): Promise<void> {
  const forecast = isPredictedLowRuleId(id);
  return changeRules(forecast, scope, all => ({
    result: undefined,
    next: all.map(item => {
      if (item.id !== id) {
        return item;
      }
      const times = [...(item.times_called ?? []), calledAtMs];
      const retained = forecast
        ? [...new Set(times)].sort((left, right) => left - right).slice(-50)
        : times.slice(-50);
      return {
        ...item,
        times_called: retained,
        time_read: retained[retained.length - 1] ?? 0,
      };
    }),
  }));
}
