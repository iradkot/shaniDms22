import AsyncStorage from '@react-native-async-storage/async-storage';
import type {PredictedLowMinutes} from '../../modules/alerts';
import {withLocalAccountWrite} from '../../modules/privacy/localAccountCleanup';
import type {NotificationStoreScope} from './localNotificationsStore';

const keyFor = (scope: NotificationStoreScope) => {
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(scope.scopeId)) {
    throw new Error('Predicted low alert scope is invalid.');
  }
  const prefix = `notifications:predicted-low:v1:${scope.scopeId}`;
  return `${prefix}:minutes`;
};

export async function readPredictedLowMinutes(
  scope: NotificationStoreScope,
): Promise<PredictedLowMinutes> {
  const raw = await AsyncStorage.getItem(keyFor(scope));
  try {
    const stored = JSON.parse(raw ?? 'null');
    return stored?.ownerProductUserId === scope.ownerProductUserId &&
      (stored?.value === 5 || stored?.value === 10)
      ? stored.value
      : 0;
  } catch {
    return 0;
  }
}

export function savePredictedLowMinutes(
  scope: NotificationStoreScope,
  minutes: PredictedLowMinutes,
) {
  return withLocalAccountWrite(AsyncStorage, scope.ownerProductUserId, () =>
    AsyncStorage.setItem(
      keyFor(scope),
      JSON.stringify({
        value: minutes,
        ownerProductUserId: scope.ownerProductUserId,
      }),
    ),
  );
}
