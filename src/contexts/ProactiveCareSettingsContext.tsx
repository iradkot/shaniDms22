import {isRecord} from '../modules/shared/values';
import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import {useAccountSettingsStorage} from './useAccountSettingsStorage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {PreMealAssistanceSettings} from 'app/modules/preMealAssistance';
import {nativeNightscoutVaultAuthSession} from 'app/services/backend/nativeNightscoutVaultSync';
import type {NightscoutVaultAuthSession} from 'app/services/backend/nightscoutVaultSynchronizer';

export type ProactiveCareSettings = {
  enabled: boolean;
  events: {
    hypoNow: boolean;
    hypoRiskSoon: boolean;
    postHypoFollowUp: boolean;
  };
  dailyBrief: {
    enabled: boolean;
    hour: number;
    minute: number;
  };
  preMealAssistance: PreMealAssistanceSettings;
};

type ProactiveCareSettingsContextValue = {
  settings: ProactiveCareSettings;
  isLoaded: boolean;
  setSetting: <K extends keyof ProactiveCareSettings>(
    key: K,
    value: ProactiveCareSettings[K],
  ) => void;
  resetToDefaults: () => void;
};

const STORAGE_KEY = 'proactive.care.settings.v1';

export const DEFAULT_PROACTIVE_CARE_SETTINGS: ProactiveCareSettings = {
  enabled: true,
  events: {
    hypoNow: true,
    hypoRiskSoon: false,
    postHypoFollowUp: true,
  },
  dailyBrief: {
    enabled: true,
    hour: 8,
    minute: 0,
  },
  preMealAssistance: {
    enabled: false,
    notificationsEnabled: false,
  },
};

const booleanOr = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

const integerInRangeOr = (
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= minimum &&
  value <= maximum
    ? value
    : fallback;

/** Strictly decodes stored settings while preserving safe defaults for new fields. */
export const normalizeProactiveCareSettings = (
  raw: unknown,
): ProactiveCareSettings => {
  const value = isRecord(raw) ? raw : {};
  const events = isRecord(value.events) ? value.events : {};
  const dailyBrief = isRecord(value.dailyBrief) ? value.dailyBrief : {};
  const preMealAssistance = isRecord(value.preMealAssistance)
    ? value.preMealAssistance
    : {};
  const legacyHypoNow =
    typeof value.hypoNowEnabled === 'boolean'
      ? value.hypoNowEnabled
      : undefined;

  return {
    enabled: booleanOr(
      value.enabled,
      legacyHypoNow ?? DEFAULT_PROACTIVE_CARE_SETTINGS.enabled,
    ),
    events: {
      hypoNow: booleanOr(
        events.hypoNow,
        legacyHypoNow ?? DEFAULT_PROACTIVE_CARE_SETTINGS.events.hypoNow,
      ),
      hypoRiskSoon: booleanOr(
        events.hypoRiskSoon,
        DEFAULT_PROACTIVE_CARE_SETTINGS.events.hypoRiskSoon,
      ),
      postHypoFollowUp: booleanOr(
        events.postHypoFollowUp,
        DEFAULT_PROACTIVE_CARE_SETTINGS.events.postHypoFollowUp,
      ),
    },
    dailyBrief: {
      enabled: booleanOr(
        dailyBrief.enabled,
        DEFAULT_PROACTIVE_CARE_SETTINGS.dailyBrief.enabled,
      ),
      hour: integerInRangeOr(
        dailyBrief.hour,
        0,
        23,
        DEFAULT_PROACTIVE_CARE_SETTINGS.dailyBrief.hour,
      ),
      minute: integerInRangeOr(
        dailyBrief.minute,
        0,
        59,
        DEFAULT_PROACTIVE_CARE_SETTINGS.dailyBrief.minute,
      ),
    },
    preMealAssistance: {
      enabled: booleanOr(
        preMealAssistance.enabled,
        DEFAULT_PROACTIVE_CARE_SETTINGS.preMealAssistance.enabled,
      ),
      notificationsEnabled: booleanOr(
        preMealAssistance.notificationsEnabled,
        DEFAULT_PROACTIVE_CARE_SETTINGS.preMealAssistance.notificationsEnabled,
      ),
    },
  };
};

/** Current account's stored settings, for services that run outside React. */
export const loadProactiveCareSettings = async (
  authSession: Pick<
    NightscoutVaultAuthSession,
    'getCurrentUserId'
  > = nativeNightscoutVaultAuthSession,
): Promise<ProactiveCareSettings> => {
  try {
    const owner = authSession.getCurrentUserId()?.trim() || 'signed-out';
    const stored = await AsyncStorage.getItem(
      `${STORAGE_KEY}:${encodeURIComponent(owner)}`,
    );
    return stored === null
      ? DEFAULT_PROACTIVE_CARE_SETTINGS
      : normalizeProactiveCareSettings(JSON.parse(stored));
  } catch {
    return DEFAULT_PROACTIVE_CARE_SETTINGS;
  }
};

const ProactiveCareSettingsContext = createContext<ProactiveCareSettingsContextValue>({
  settings: DEFAULT_PROACTIVE_CARE_SETTINGS,
  isLoaded: false,
  setSetting: () => {},
  resetToDefaults: () => {},
});

export const useProactiveCareSettings = () => useContext(ProactiveCareSettingsContext);

export const ProactiveCareSettingsProvider = ({
  children,
  authSession = nativeNightscoutVaultAuthSession,
}: {
  children: React.ReactNode;
  authSession?: NightscoutVaultAuthSession;
}) => {
  const [settings, setSettings] = useState<ProactiveCareSettings>(
    DEFAULT_PROACTIVE_CARE_SETTINGS,
  );
  const resetOwner = useCallback(() => {
    setSettings(DEFAULT_PROACTIVE_CARE_SETTINGS);
  }, []);
  const onLoad = useCallback((stored: string | null) => {
    if (stored) {
      setSettings(normalizeProactiveCareSettings(JSON.parse(stored)));
    }
  }, []);
  const {isLoaded, isCurrent, storageKey} = useAccountSettingsStorage(
    authSession,
    STORAGE_KEY,
    resetOwner,
    onLoad,
    resetOwner,
  );

  const persist = useCallback(async (next: ProactiveCareSettings) => {
    try {
      await AsyncStorage.setItem(storageKey(), JSON.stringify(next));
    } catch {
      // best effort
    }
  }, [storageKey]);

  const setSetting = useCallback(
    <K extends keyof ProactiveCareSettings>(key: K, value: ProactiveCareSettings[K]) => {
      if (!isCurrent()) {
        return;
      }
      setSettings(prev => {
        if (!isCurrent()) {
          return prev;
        }
        const next = {
          ...prev,
          [key]: value,
        } as ProactiveCareSettings;
        persist(next);
        return next;
      });
    },
    [isCurrent, persist],
  );

  const resetToDefaults = useCallback(() => {
    if (!isCurrent()) {
      return;
    }
    setSettings(DEFAULT_PROACTIVE_CARE_SETTINGS);
    persist(DEFAULT_PROACTIVE_CARE_SETTINGS);
  }, [isCurrent, persist]);

  const value = useMemo(
    () => ({
      settings,
      isLoaded,
      setSetting,
      resetToDefaults,
    }),
    [settings, isLoaded, setSetting, resetToDefaults],
  );

  return (
    <ProactiveCareSettingsContext.Provider value={value}>
      {children}
    </ProactiveCareSettingsContext.Provider>
  );
};
