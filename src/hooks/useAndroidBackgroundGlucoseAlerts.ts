import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {AppState} from 'react-native';
import notifee from '@notifee/react-native';

import type {
  AlertDeliveryMode,
  AlertRulesRepository,
  AlertRulesSnapshot,
} from 'app/modules/alerts';
import type {NativeUpdateCenterRepository} from 'app/platform/native/alerts/localNotificationRepositories';
import type {
  AlertAlarmRuntime,
  AlertBackgroundCheckId,
  AlertBackgroundMonitoringRuntime,
} from 'app/product/alerts/runtime';
import {
  acknowledgeNativeGlucoseAlertOccurrences,
  buildNativeGlucoseAlertConfiguration,
  configureNativeGlucoseAlerts,
  decodeNativeGlucoseAlertOccurrences,
  getPendingNativeGlucoseAlertOccurrences,
  isNativeGlucoseAlertingAvailable,
  nativeAlarmControls,
  nativeBackgroundAlertStatus,
  type BackgroundAlertStatus,
} from 'app/services/androidGlucoseAlerts';
import {getActiveNightscoutCacheScope} from 'app/services/nightscoutCacheScope';
import {markNotificationRuleCalled} from 'app/services/notifications/localNotificationsStore';

export interface AndroidBackgroundGlucoseAlertsOptions {
  readonly workspaceScopeId?: string;
  readonly ownerProductUserId?: string;
  readonly rulesRepository?: Pick<
    AlertRulesRepository,
    'subscribe' | 'getSnapshot' | 'refresh'
  >;
  readonly updateCenterRepository?: Pick<
    NativeUpdateCenterRepository,
    'append'
  >;
  readonly locale: 'en' | 'he';
  readonly deliveryMode: AlertDeliveryMode;
  readonly deliveryModeReady: boolean;
  /** Any value that changes when a new glucose reading arrives. */
  readonly refreshKey?: unknown;
}

export interface AndroidBackgroundGlucoseAlerts {
  readonly alarm?: AlertAlarmRuntime;
  readonly backgroundMonitoring?: AlertBackgroundMonitoringRuntime;
}

const LOADING_RULES: AlertRulesSnapshot = {status: 'loading'};
const subscribeToNothing = () => () => undefined;
const getLoadingRules = () => LOADING_RULES;

const toChecks = (
  status: BackgroundAlertStatus,
): Readonly<Record<AlertBackgroundCheckId, boolean>> => ({
  notifications: status.notificationsEnabled,
  battery: status.ignoringBatteryOptimizations,
  'exact-alarms': status.exactAlarmsAllowed,
});

/**
 * Hands the active Workspace's alert rules to Android's background evaluator
 * and copies alerts it fired while the app was closed into the Update Center.
 * Does nothing on platforms without native alerting.
 */
export function useAndroidBackgroundGlucoseAlerts({
  workspaceScopeId,
  ownerProductUserId,
  rulesRepository,
  updateCenterRepository,
  locale,
  deliveryMode,
  deliveryModeReady,
  refreshKey,
}: AndroidBackgroundGlucoseAlertsOptions): AndroidBackgroundGlucoseAlerts {
  const available = isNativeGlucoseAlertingAvailable();
  const rules = useSyncExternalStore(
    rulesRepository?.subscribe ?? subscribeToNothing,
    rulesRepository?.getSnapshot ?? getLoadingRules,
    rulesRepository?.getSnapshot ?? getLoadingRules,
  );

  // 1. Keep the native copy of the rules current. Without cloud sync, the
  // local rules only load when someone opens the Alerts screen, so load them.
  useEffect(() => {
    if (
      available &&
      rulesRepository !== undefined &&
      rulesRepository.getSnapshot().status !== 'ready'
    ) {
      rulesRepository.refresh().catch(() => undefined);
    }
  }, [available, refreshKey, rulesRepository]);

  useEffect(() => {
    if (
      !available ||
      workspaceScopeId === undefined ||
      rules.status !== 'ready' ||
      !deliveryModeReady
    ) {
      return;
    }
    const sourceIdentity = getActiveNightscoutCacheScope()?.sourceIdentity;
    if (sourceIdentity === undefined) {
      // Keep the previous copy: native only applies it to its own source anyway.
      return;
    }
    configureNativeGlucoseAlerts(
      buildNativeGlucoseAlertConfiguration({
        workspaceScopeId,
        sourceIdentity,
        locale,
        deliveryMode,
        rules: rules.rules,
      }),
    );
  }, [
    available,
    deliveryMode,
    deliveryModeReady,
    locale,
    refreshKey,
    rules,
    workspaceScopeId,
  ]);

  // 2. Record alerts that fired natively, then let native forget them.
  const drainingRef = useRef(false);
  const drain = useCallback(async () => {
    if (
      !available ||
      workspaceScopeId === undefined ||
      updateCenterRepository === undefined ||
      drainingRef.current
    ) {
      return;
    }
    drainingRef.current = true;
    try {
      const {occurrences, invalidIds} = decodeNativeGlucoseAlertOccurrences(
        await getPendingNativeGlucoseAlertOccurrences(),
      );
      const recorded = [...invalidIds];
      const scope = {
        scopeId: workspaceScopeId,
        ...(ownerProductUserId === undefined ? {} : {ownerProductUserId}),
      };
      for (const occurrence of occurrences) {
        if (occurrence.workspaceScopeId !== workspaceScopeId) {
          continue; // Recorded when that Workspace is active again.
        }
        try {
          await updateCenterRepository.append({
            kind: 'alert',
            occurredAtMs: occurrence.occurredAtMs,
            idempotencyKey: occurrence.id,
            content: {
              kind: 'alert-rule-occurrence',
              rule: occurrence.rule,
              observation: {
                valueMgDl: occurrence.valueMgDl,
                ...(occurrence.observationTrend === undefined
                  ? {}
                  : {trend: occurrence.observationTrend}),
              },
            },
          });
          await markNotificationRuleCalled(
            occurrence.rule.id,
            occurrence.occurredAtMs,
            scope,
          );
          recorded.push(occurrence.id);
        } catch (error) {
          console.warn(
            'useAndroidBackgroundGlucoseAlerts: occurrence not recorded yet',
            error,
          );
        }
      }
      acknowledgeNativeGlucoseAlertOccurrences(recorded);
    } catch (error) {
      console.warn('useAndroidBackgroundGlucoseAlerts: drain failed', error);
    } finally {
      drainingRef.current = false;
    }
  }, [available, ownerProductUserId, updateCenterRepository, workspaceScopeId]);

  useEffect(() => {
    drain().catch(() => undefined);
  }, [drain, refreshKey]);

  // 3. Alarm sound and phone settings, refreshed when returning from Settings.
  const [soundName, setSoundName] = useState<string | undefined>();
  const [checks, setChecks] = useState<
    Readonly<Record<AlertBackgroundCheckId, boolean>> | undefined
  >();
  const alarmAvailable = available && nativeAlarmControls.isAvailable();

  const refreshDeviceState = useCallback(async () => {
    if (!available) {
      return;
    }
    const [sound, status] = await Promise.all([
      alarmAvailable
        ? nativeAlarmControls.getSound().catch(() => undefined)
        : undefined,
      nativeBackgroundAlertStatus.get().catch(() => undefined),
    ]);
    if (sound) {
      setSoundName(sound.title ?? '');
    }
    if (status) {
      setChecks(toChecks(status));
    }
  }, [alarmAvailable, available]);

  useEffect(() => {
    if (!available) {
      return undefined;
    }
    refreshDeviceState().catch(() => undefined);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshDeviceState().catch(() => undefined);
        drain().catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [available, drain, refreshDeviceState]);

  const alarm = useMemo<AlertAlarmRuntime | undefined>(
    () =>
      alarmAvailable
        ? {
            ...(soundName === undefined ? {} : {soundName}),
            chooseSound: async () => {
              const picked = await nativeAlarmControls.pickSound();
              if (picked) {
                setSoundName(picked.title ?? '');
              }
            },
            testSound: () => nativeAlarmControls.test(),
          }
        : undefined,
    [alarmAvailable, soundName],
  );

  const backgroundMonitoring = useMemo<
    AlertBackgroundMonitoringRuntime | undefined
  >(
    () =>
      available
        ? {
            ...(checks === undefined ? {} : {checks}),
            fix: async check => {
              if (check === 'notifications') {
                await notifee.requestPermission().catch(() => undefined);
                const status = await nativeBackgroundAlertStatus
                  .get()
                  .catch(() => undefined);
                if (status?.notificationsEnabled) {
                  setChecks(toChecks(status));
                  return;
                }
                await nativeBackgroundAlertStatus.openNotificationSettings();
              } else if (check === 'battery') {
                await nativeBackgroundAlertStatus.requestIgnoreBatteryOptimizations();
              } else {
                await nativeBackgroundAlertStatus.openExactAlarmSettings();
              }
            },
          }
        : undefined,
    [available, checks],
  );

  return useMemo(
    () => ({
      ...(alarm === undefined ? {} : {alarm}),
      ...(backgroundMonitoring === undefined ? {} : {backgroundMonitoring}),
    }),
    [alarm, backgroundMonitoring],
  );
}
