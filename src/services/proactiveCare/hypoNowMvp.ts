import AsyncStorage from '@react-native-async-storage/async-storage';
import notifee, {
  AndroidImportance,
  TriggerType,
} from '@notifee/react-native';

import {BgSample} from 'app/types/day_bgs.types';
import {sha1} from 'js-sha1';
import {cgmRange} from 'app/constants/PLAN_CONFIG';
import {getStoredAppLanguage, type AppLanguage} from 'app/contexts/AppLanguageContext';
import {loadProactiveCareSettings} from 'app/contexts/ProactiveCareSettingsContext';
import {glucoseDirection} from 'app/utils/glucose/direction';

const STORAGE_KEYS = {
  lastTriggeredAtMs: 'proactiveCare:hypoNow:lastTriggeredAtMs',
  lastBgTimestampMs: 'proactiveCare:hypoNow:lastBgTimestampMs',
} as const;

const DEFAULTS = {
  cooldownMs: 25 * 60 * 1000,
  followUpDelayMs: 15 * 60 * 1000,
  staleSnapshotMs: 10 * 60 * 1000,
  // Same clock-skew bound as the alert rules.
  futureSkewMs: 2 * 60 * 1000,
  analysisWindowMs: 6 * 60 * 60 * 1000,
} as const;

const CHANNEL_ID = 'hypo-alerts';
const PRESS_ACTION_ID = 'open_hypo_investigation';

export type HypoNowEvaluationInput = {
  scopeId: string;
  latestBgSample: BgSample | null | undefined;
  nowMs?: number;
};

const scopedStorageKey = (key: string, scopeId: string): string => {
  if (!/^[A-Za-z0-9._-]{1,160}$/.test(scopeId)) {
    throw new Error('Hypo notification Workspace scope is invalid.');
  }
  return `${key}:${scopeId}`;
};

const notificationIds = (scopeId: string) => {
  const token = sha1(scopeId);
  return {
    current: `hypo-now-${token}`,
    followUp: `hypo-follow-up-${token}`,
  };
};

export type HypoNowEvaluationResult = {
  shouldNotify: boolean;
  reason:
    | 'missing_bg'
    | 'stale_bg'
    | 'not_hypo'
    | 'cooldown_active'
    | 'duplicate_bg'
    | 'notify_hypo_now';
  debug?: Record<string, unknown>;
};

function getSampleTimestampMs(sample: BgSample): number | null {
  if (typeof sample?.date === 'number' && Number.isFinite(sample.date)) {
    return sample.date;
  }

  if (typeof (sample as any)?.dateString === 'string') {
    const parsed = Date.parse((sample as any).dateString);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function getSampleGlucose(sample: BgSample): number | null {
  const sgv = (sample as any)?.sgv;
  return typeof sgv === 'number' && Number.isFinite(sgv) ? sgv : null;
}

// Advisory only: these say what was measured, never what to eat or dose.
const COPY = {
  en: {
    channel: 'Low glucose alerts',
    title: 'Low glucose reading',
    body: (value: number, trend: string, threshold: number) =>
      `${value} mg/dL • ${trend} • below your low limit of ${threshold} mg/dL.`,
    followUpTitle: 'Low glucose follow-up',
    followUpBody:
      '15 minutes have passed since the low glucose alert. Open the app to see the latest reading.',
  },
  he: {
    channel: 'התראות סוכר נמוך',
    title: 'נמדד סוכר נמוך',
    body: (value: number, trend: string, threshold: number) =>
      `${value} mg/dL • ${trend} • מתחת לגבול הנמוך שהגדרת, ${threshold} mg/dL.`,
    followUpTitle: 'מעקב אחרי סוכר נמוך',
    followUpBody:
      'עברו 15 דקות מהתראת הסוכר הנמוך. אפשר לפתוח את האפליקציה ולראות את הקריאה האחרונה.',
  },
} as const;

async function ensureNotificationChannel(language: AppLanguage): Promise<string> {
  return notifee.createChannel({
    id: CHANNEL_ID,
    name: COPY[language].channel,
    importance: AndroidImportance.HIGH,
  });
}

async function scheduleFollowUpNotification(params: {
  scopeId: string;
  baseTimestampMs: number;
  language: AppLanguage;
}) {
  const {baseTimestampMs, language, scopeId} = params;

  const trigger = {
    type: TriggerType.TIMESTAMP,
    timestamp: baseTimestampMs + DEFAULTS.followUpDelayMs,
    alarmManager: false,
  } as const;

  await notifee.createTriggerNotification(
    {
      id: notificationIds(scopeId).followUp,
      title: COPY[language].followUpTitle,
      body: COPY[language].followUpBody,
      android: {
        channelId: CHANNEL_ID,
        smallIcon: 'ic_launcher',
        pressAction: {
          id: PRESS_ACTION_ID,
        },
      },
      data: {
        route: 'HypoInvestigationScreen',
        source: 'hypo_follow_up',
        workspaceScopeId: scopeId,
      },
    },
    trigger,
  );
}

export async function evaluateHypoNowAndNotify(input: HypoNowEvaluationInput): Promise<HypoNowEvaluationResult> {
  const nowMs = input.nowMs ?? Date.now();
  const sample = input.latestBgSample;

  if (!sample) {
    return {shouldNotify: false, reason: 'missing_bg'};
  }

  const sampleTimestampMs = getSampleTimestampMs(sample);
  if (
    sampleTimestampMs == null ||
    nowMs - sampleTimestampMs > DEFAULTS.staleSnapshotMs ||
    sampleTimestampMs - nowMs > DEFAULTS.futureSkewMs
  ) {
    return {
      shouldNotify: false,
      reason: 'stale_bg',
      debug: {sampleTimestampMs, nowMs},
    };
  }

  const sgv = getSampleGlucose(sample);
  if (sgv == null) {
    return {shouldNotify: false, reason: 'not_hypo', debug: {sgv}};
  }
  // GlucoseSettingsContext keeps this at the person's own low limit.
  const lowThresholdMgDl = cgmRange.TARGET.min;

  const [lastTriggeredRaw, lastBgTimestampRaw] = await Promise.all([
    AsyncStorage.getItem(
      scopedStorageKey(STORAGE_KEYS.lastTriggeredAtMs, input.scopeId),
    ),
    AsyncStorage.getItem(
      scopedStorageKey(STORAGE_KEYS.lastBgTimestampMs, input.scopeId),
    ),
  ]);

  const lastTriggeredAtMs = lastTriggeredRaw ? Number(lastTriggeredRaw) : null;
  const lastBgTimestampMs = lastBgTimestampRaw ? Number(lastBgTimestampRaw) : null;

  if (sgv >= lowThresholdMgDl) {
    // An older cached reading is not evidence of recovery.
    if (lastBgTimestampMs != null && sampleTimestampMs > lastBgTimestampMs) {
      await notifee.cancelNotification(notificationIds(input.scopeId).followUp);
    }
    return {
      shouldNotify: false,
      reason: 'not_hypo',
      debug: {sgv},
    };
  }

  const {postHypoFollowUp} = (await loadProactiveCareSettings()).events;
  if (!postHypoFollowUp) {
    await notifee.cancelNotification(notificationIds(input.scopeId).followUp);
  }

  if (lastBgTimestampMs != null && lastBgTimestampMs === sampleTimestampMs) {
    return {
      shouldNotify: false,
      reason: 'duplicate_bg',
      debug: {sampleTimestampMs},
    };
  }

  if (lastTriggeredAtMs != null && nowMs - lastTriggeredAtMs < DEFAULTS.cooldownMs) {
    if (
      postHypoFollowUp &&
      nowMs < lastTriggeredAtMs + DEFAULTS.followUpDelayMs
    ) {
      // Glucose may have recovered, cancelling the follow-up, and dropped again.
      // The same ID and time make this a no-op when it is still scheduled.
      await scheduleFollowUpNotification({
        scopeId: input.scopeId,
        baseTimestampMs: lastTriggeredAtMs,
        language: await getStoredAppLanguage(),
      });
    }
    return {
      shouldNotify: false,
      reason: 'cooldown_active',
      debug: {lastTriggeredAtMs, cooldownMs: DEFAULTS.cooldownMs},
    };
  }

  const language = await getStoredAppLanguage();
  await ensureNotificationChannel(language);

  const copy = COPY[language];
  const trend = glucoseDirection(sample.direction)?.symbol ?? '—';
  const endMs = nowMs;
  const startMs = nowMs - DEFAULTS.analysisWindowMs;

  await notifee.displayNotification({
    id: notificationIds(input.scopeId).current,
    title: copy.title,
    body: copy.body(Math.floor(sgv), trend, lowThresholdMgDl),
    android: {
      channelId: CHANNEL_ID,
      smallIcon: 'ic_launcher',
      importance: AndroidImportance.HIGH,
      pressAction: {
        id: PRESS_ACTION_ID,
      },
    },
    data: {
      route: 'HypoInvestigationScreen',
      startMs: String(startMs),
      endMs: String(endMs),
      lowThreshold: String(lowThresholdMgDl),
      source: 'hypo_now_mvp',
      workspaceScopeId: input.scopeId,
    },
  });

  if (postHypoFollowUp) {
    await scheduleFollowUpNotification({
      scopeId: input.scopeId,
      baseTimestampMs: nowMs,
      language,
    });
  }

  await Promise.all([
    AsyncStorage.setItem(
      scopedStorageKey(STORAGE_KEYS.lastTriggeredAtMs, input.scopeId),
      String(nowMs),
    ),
    AsyncStorage.setItem(
      scopedStorageKey(STORAGE_KEYS.lastBgTimestampMs, input.scopeId),
      String(sampleTimestampMs),
    ),
  ]);

  return {
    shouldNotify: true,
    reason: 'notify_hypo_now',
    debug: {sgv, sampleTimestampMs, lowThreshold: lowThresholdMgDl},
  };
}

/** Cancels only notifications belonging to the Workspace being left. */
export async function clearHypoNowNotifications(scopeId: string): Promise<void> {
  const ids = notificationIds(scopeId);
  await Promise.all([
    notifee.cancelNotification(ids.current),
    notifee.cancelNotification(ids.followUp),
  ]);
}
