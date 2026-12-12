import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {PredictedLowMinutes} from '../modules/alerts';
import {isNativePredictedLowAlertingAvailable} from '../services/androidGlucoseAlerts';
import {getReleaseSafetyPolicy} from '../modules/releaseSafety/policy';
import {
  readPredictedLowMinutes,
  savePredictedLowMinutes,
} from '../services/notifications/predictedLowPreferences';

export function usePredictedLowPreference(
  scopeId?: string,
  ownerProductUserId?: string,
) {
  const enabled =
    getReleaseSafetyPolicy().experimentalGlucoseForecasts &&
    isNativePredictedLowAlertingAvailable();
  const scope = useMemo(
    () =>
      enabled && scopeId !== undefined
        ? {
            scopeId,
            ...(ownerProductUserId === undefined ? {} : {ownerProductUserId}),
          }
        : undefined,
    [enabled, scopeId, ownerProductUserId],
  );
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [loaded, setLoaded] = useState<{
    scope: typeof scope;
    minutes: PredictedLowMinutes;
  }>();
  const [loadError, setLoadError] = useState<typeof scope>();
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount(count => count + 1), []);

  useEffect(() => {
    if (!scope) {
      return;
    }
    let active = true;
    setLoadError(undefined);
    readPredictedLowMinutes(scope)
      .then(minutes => {
        if (active) {
          setLoaded({scope, minutes});
        }
      })
      .catch(() => {
        if (active) {
          setLoadError(scope);
        }
      });
    return () => {
      active = false;
    };
  }, [retryCount, scope]);

  const setMinutes = useCallback(
    async (minutes: PredictedLowMinutes) => {
      if (scope) {
        await savePredictedLowMinutes(scope, minutes);
        if (currentScope.current === scope) {
          setLoaded({scope, minutes});
        }
      }
    },
    [scope],
  );

  const minutes = loaded && loaded.scope === scope ? loaded.minutes : undefined;
  return useMemo(
    () =>
      scope
        ? {
            minutes,
            loadError: loadError === scope,
            retry,
            setMinutes,
          }
        : undefined,
    [loadError, minutes, retry, scope, setMinutes],
  );
}
