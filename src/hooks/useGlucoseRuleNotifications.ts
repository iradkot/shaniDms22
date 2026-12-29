import {glucoseDirection} from '../utils/glucose/direction';
import {useEffect, useRef} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import notifee, {AndroidImportance} from '@notifee/react-native';

import {
  getNotificationRules,
  markNotificationRuleCalled,
} from 'app/services/notifications/localNotificationsStore';
import {isRuleSnoozed} from 'app/services/notifications/snoozeStore';
import type {NotificationStoreScope} from 'app/services/notifications/localNotificationsStore';
import {evaluateAlertRule} from 'app/modules/alerts';
import {withLocalAccountWrite} from 'app/modules/privacy/localAccountCleanup';
import {isRecord} from 'app/modules/shared/values';
import type {AlertRule} from 'app/modules/alerts';
import type {AlertDeliveryMode} from 'app/modules/alerts';
import {
  decodeLegacyAlertRule,
  type NativeUpdateCenterRepository,
} from 'app/platform/native/alerts/localNotificationRepositories';

const RULE_COOLDOWN_MS = 20 * 60 * 1000;
const MAX_ALERT_SAMPLE_AGE_MS = 10 * 60 * 1000;
const MAX_ALERT_SAMPLE_FUTURE_SKEW_MS = 2 * 60 * 1000;

type LastAlertValue = {readonly atMs: number; readonly valueMgDl: number};

const lastValuesKey = (scope: NotificationStoreScope): string =>
  `notifications:last-values:v1:${scope.scopeId}`;

/** Glucose at each rule's latest alert, so a deepening low can alert again. */
const readLastAlertValues = async (
  scope: NotificationStoreScope,
): Promise<Record<string, LastAlertValue>> => {
  const values: Record<string, LastAlertValue> = {};
  try {
    const raw = await AsyncStorage.getItem(lastValuesKey(scope));
    const stored: unknown = raw === null ? undefined : JSON.parse(raw);
    if (
      isRecord(stored) &&
      stored.ownerProductUserId === scope.ownerProductUserId &&
      isRecord(stored.values)
    ) {
      for (const [ruleId, value] of Object.entries(stored.values)) {
        if (
          isRecord(value) &&
          typeof value.atMs === 'number' &&
          typeof value.valueMgDl === 'number'
        ) {
          values[ruleId] = {atMs: value.atMs, valueMgDl: value.valueMgDl};
        }
      }
    }
  } catch {
    // Without earlier values the ordinary cooldown applies.
  }
  return values;
};

const saveLastAlertValue = async (
  scope: NotificationStoreScope,
  ruleId: string,
  value: LastAlertValue,
): Promise<void> => {
  const {ownerProductUserId} = scope;
  if (ownerProductUserId === undefined) {
    return; // Account deletion finds this record only by its owner.
  }
  try {
    const recent = Object.entries(await readLastAlertValues(scope)).filter(
      ([, entry]) => value.atMs - entry.atMs < RULE_COOLDOWN_MS,
    );
    const values = {...Object.fromEntries(recent), [ruleId]: value};
    await withLocalAccountWrite(AsyncStorage, ownerProductUserId, () =>
      AsyncStorage.setItem(
        lastValuesKey(scope),
        JSON.stringify({ownerProductUserId, values}),
      ),
    );
  } catch (error) {
    console.warn(
      'useGlucoseRuleNotifications: alert value was not retained',
      error,
    );
  }
};

type GlucoseNotificationSample = {
  readonly sgv: number;
  readonly date: number;
  readonly direction?: string;
};

const extractNotificationSample = (
  snapshot: unknown,
): GlucoseNotificationSample | undefined => {
  if (typeof snapshot !== 'object' || snapshot === null) {
    return undefined;
  }
  const enrichedBg = (snapshot as Record<string, unknown>).enrichedBg;
  if (typeof enrichedBg !== 'object' || enrichedBg === null) {
    return undefined;
  }
  const candidate = enrichedBg as Record<string, unknown>;
  if (
    typeof candidate.sgv !== 'number' ||
    !Number.isFinite(candidate.sgv) ||
    typeof candidate.date !== 'number' ||
    !Number.isFinite(candidate.date)
  ) {
    return undefined;
  }
  return {
    sgv: candidate.sgv,
    date: candidate.date,
    ...(typeof candidate.direction === 'string'
      ? {direction: candidate.direction}
      : {}),
  };
};

const NOTIFICATION_COPY = {
  en: {
    channels: {
      alarm: 'Glucose alerts · sound and vibration',
      'sound-and-vibrate': 'Glucose alerts · sound and vibration',
      'vibrate-only': 'Glucose alerts · vibration only',
      silent: 'Glucose alerts · silent',
    },
    title: 'Glucose alert',
    snooze: (minutes: number) => `Snooze ${minutes}m`,
  },
  he: {
    channels: {
      alarm: 'התראות סוכר · צליל ורטט',
      'sound-and-vibrate': 'התראות סוכר · צליל ורטט',
      'vibrate-only': 'התראות סוכר · רטט בלבד',
      silent: 'התראות סוכר · שקט',
    },
    title: 'התראת סוכר',
    snooze: (minutes: number) => `נודניק ${minutes} דקות`,
  },
} as const;

// Alarm mode rings natively on Android. Anywhere this JavaScript path delivers,
// it falls back to an ordinary sound alert.
const CHANNEL_IDS: Readonly<Record<AlertDeliveryMode, string>> = {
  alarm: 'glucose-rule-alerts-sound-v2',
  'sound-and-vibrate': 'glucose-rule-alerts-sound-v2',
  'vibrate-only': 'glucose-rule-alerts-vibrate-v2',
  silent: 'glucose-rule-alerts-silent-v2',
};

async function ensureChannel(
  locale: 'en' | 'he',
  deliveryMode: AlertDeliveryMode,
) {
  const audible =
    deliveryMode === 'sound-and-vibrate' || deliveryMode === 'alarm';
  const vibrates = deliveryMode !== 'silent';
  await notifee.createChannel({
    id: CHANNEL_IDS[deliveryMode],
    name: NOTIFICATION_COPY[locale].channels[deliveryMode],
    importance: AndroidImportance.HIGH,
    vibration: vibrates,
    ...(vibrates ? {vibrationPattern: [300, 500]} : {}),
    ...(audible ? {sound: 'default'} : {}),
  });
  return CHANNEL_IDS[deliveryMode];
}

export function useGlucoseRuleNotifications(
  latestSnapshot?: unknown,
  workspaceScopeId?: string,
  updateCenterRepository?: Pick<NativeUpdateCenterRepository, 'append'>,
  locale: 'en' | 'he' = 'en',
  deliveryMode: AlertDeliveryMode = 'sound-and-vibrate',
  ownerProductUserId?: string,
  /** False while Android checks the rules natively. */
  checkInApp = true,
) {
  const lastSampleRef = useRef<string | null>(null);
  const deliveryModeRef = useRef(deliveryMode);
  const localeRef = useRef(locale);
  deliveryModeRef.current = deliveryMode;
  localeRef.current = locale;

  useEffect(() => {
    let active = true;
    let claimedSampleIdentity: string | undefined;
    let completed = false;
    const run = async () => {
      if (!checkInApp) {
        // Android checks the rules natively, also while the app is closed.
        return;
      }
      const sample = extractNotificationSample(latestSnapshot);
      if (
        !sample ||
        !Number.isSafeInteger(sample.date) ||
        sample.date <= 0 ||
        workspaceScopeId === undefined
      ) {
        return;
      }
      const nowMs = Date.now();
      const sampleAgeMs = nowMs - sample.date;
      if (
        sampleAgeMs > MAX_ALERT_SAMPLE_AGE_MS ||
        sampleAgeMs < -MAX_ALERT_SAMPLE_FUTURE_SKEW_MS
      ) {
        return;
      }
      const sampleIdentity = `${workspaceScopeId}:${sample.date}`;
      if (lastSampleRef.current === sampleIdentity) {
        return;
      }
      lastSampleRef.current = sampleIdentity;
      claimedSampleIdentity = sampleIdentity;

      const scope: NotificationStoreScope = {scopeId: workspaceScopeId,
        ...(ownerProductUserId === undefined ? {} : {ownerProductUserId})};
      const rules = await getNotificationRules(scope);
      if (!active) {
        return;
      }
      if (!rules.length) {
        completed = true;
        return;
      }

      const lastValues = await readLastAlertValues(scope);
      for (const storedRule of rules) {
        if (!active) {
          return;
        }
        let rule: AlertRule;
        try {
          rule = decodeLegacyAlertRule(storedRule);
        } catch {
          continue;
        }
        const ruleId = rule.id;
        if (await isRuleSnoozed(ruleId, nowMs, scope)) {
          continue;
        }
        if (!active) {
          return;
        }
        const directionInfo = glucoseDirection(sample.direction);
        const observationTrend = directionInfo?.alert;
        const lastValue = lastValues[ruleId];
        const lastValueIsCurrent =
          lastValue !== undefined &&
          lastValue.atMs === rule.triggeredAtMs[rule.triggeredAtMs.length - 1];
        const decision = evaluateAlertRule(
          rule,
          {
            valueMgDl: sample.sgv,
            ...(observationTrend === undefined
              ? {}
              : {trend: observationTrend}),
          },
          nowMs,
          {
            cooldownMs: RULE_COOLDOWN_MS,
            ...(lastValueIsCurrent
              ? {lastTriggeredValueMgDl: lastValue.valueMgDl}
              : {}),
          },
        );
        if (!decision.trigger) {
          continue;
        }
        let occurrenceId = `rule-occurrence:${ruleId}:${nowMs}`;
        if (updateCenterRepository !== undefined) {
          if (!active) {
            return;
          }
          try {
            const occurrence = await updateCenterRepository.append({
              kind: 'alert',
              occurredAtMs: nowMs,
              content: {
                kind: 'alert-rule-occurrence',
                rule: {
                  id: rule.id,
                  name: rule.name,
                  lowerBoundMgDl: rule.lowerBoundMgDl,
                  upperBoundMgDl: rule.upperBoundMgDl,
                  activeFromMinute: rule.activeFromMinute,
                  activeToMinute: rule.activeToMinute,
                  trend: rule.trend,
                },
                observation: {
                  valueMgDl: Math.round(sample.sgv),
                  ...(observationTrend === undefined
                    ? {}
                    : {trend: observationTrend}),
                },
              },
            });
            occurrenceId = occurrence.id;
          } catch (error) {
            // Alert delivery stays available even if local history is full or
            // temporarily unavailable.
            console.warn(
              'useGlucoseRuleNotifications: occurrence was not retained',
              error,
            );
          }
        }
        if (!active) {
          return;
        }

        const activeDeliveryMode = deliveryModeRef.current;
        const audible =
          activeDeliveryMode === 'sound-and-vibrate' ||
          activeDeliveryMode === 'alarm';
        const activeLocale = localeRef.current;
        const channelId = await ensureChannel(activeLocale, activeDeliveryMode);
        if (!active) {
          return;
        }

        const copy = NOTIFICATION_COPY[activeLocale];
        const direction =
          sample.direction === undefined
            ? '—'
            : directionInfo?.symbol ?? sample.direction;
        const body = `${Math.round(sample.sgv)} mg/dL • ${direction} • ${
          rule.name
        }`;
        await notifee.displayNotification({
          title: copy.title,
          body,
          android: {
            channelId,
            smallIcon: 'ic_launcher',
            importance: AndroidImportance.HIGH,
            ...(audible ? {sound: 'default'} : {}),
            pressAction: {id: 'default'},
            actions: [
              {title: copy.snooze(10), pressAction: {id: 'snooze_10'}},
              {title: copy.snooze(20), pressAction: {id: 'snooze_20'}},
              {title: copy.snooze(30), pressAction: {id: 'snooze_30'}},
            ],
          },
          ...(audible ? {ios: {sound: 'default'}} : {}),
          data: {
            source: 'rule_based',
            ruleId,
            occurrenceId,
            workspaceScopeId,
          },
        });

        if (!active) {
          return;
        }
        await markNotificationRuleCalled(ruleId, nowMs, scope);
        await saveLastAlertValue(scope, ruleId, {
          atMs: nowMs,
          valueMgDl: sample.sgv,
        });
      }
      completed = true;
    };

    run().catch(err => {
      console.warn('useGlucoseRuleNotifications: evaluation failed', err);
    });
    return () => {
      active = false;
      if (
        !completed &&
        claimedSampleIdentity !== undefined &&
        lastSampleRef.current === claimedSampleIdentity
      ) {
        lastSampleRef.current = null;
      }
    };
  }, [
    checkInApp,
    latestSnapshot,
    ownerProductUserId,
    updateCenterRepository,
    workspaceScopeId,
  ]);
}
