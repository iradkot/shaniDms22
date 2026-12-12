import {useCallback, useEffect, useRef, useState} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {NightscoutVaultAuthSession} from 'app/services/backend/nightscoutVaultSynchronizer';

/** Only ownerless settings may migrate to the signed-out scope. */
export function useAccountSettingsStorage(
  authSession: NightscoutVaultAuthSession,
  baseKey: string,
  onOwnerChange: () => void,
  onLoad: (stored: string | null) => void,
  onLoadError: () => void,
) {
  const [scope, setScope] = useState(() => ({
    owner: authSession.getCurrentUserId()?.trim() || null,
  }));
  // A new identity for every switch invalidates stale editors even after A → B → A.
  const current = useRef(scope);
  const isCurrent = useCallback(() => current.current === scope, [scope]);
  const storageKey = useCallback(
    () => `${baseKey}:${encodeURIComponent(scope.owner ?? 'signed-out')}`,
    [baseKey, scope],
  );
  const [isLoaded, setIsLoaded] = useState(false);
  const loadedRef = useRef(false);

  useEffect(
    () =>
      authSession.subscribe(userId => {
        const owner = userId?.trim() || null;
        if (owner === current.current.owner) {
          return;
        }
        current.current = {owner};
        loadedRef.current = false;
        onOwnerChange();
        setIsLoaded(false);
        setScope(current.current);
      }),
    [authSession, onOwnerChange],
  );

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const key = storageKey();
        let stored = await AsyncStorage.getItem(key);
        if (stored === null && scope.owner === null) {
          stored = await AsyncStorage.getItem(baseKey);
          if (stored !== null) {
            await AsyncStorage.setItem(key, stored);
            await AsyncStorage.removeItem(baseKey);
          }
        }
        if (mounted && isCurrent()) {
          onLoad(stored);
        }
      } catch {
        if (mounted && isCurrent()) {
          onLoadError();
        }
      } finally {
        if (mounted && isCurrent()) {
          loadedRef.current = true;
          setIsLoaded(true);
        }
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [baseKey, isCurrent, onLoad, onLoadError, scope, storageKey]);

  return {isLoaded, loadedRef, isCurrent, storageKey};
}
