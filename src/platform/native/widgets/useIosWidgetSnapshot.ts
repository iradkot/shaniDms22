import {useEffect, useRef, useSyncExternalStore} from 'react';
import {AppState, NativeModules, Platform} from 'react-native';
import {
  getNightscoutBaseUrl,
  getNightscoutConfigurationRevision,
  getNightscoutOwnerUserId,
  subscribeNightscoutConfiguration,
} from '../../../api/shaniNightscoutInstances';
import {
  localDayStart,
  type DailyOverviewDataSource,
} from '../../../modules/dailyOverview';
import type {ForecastReading} from '../../../modules/glucoseForecast';
import type {JournalWorkspace} from '../../../modules/journal';
import {privacySessionRevision} from '../../../modules/privacy';
import {isRecord} from '../../../modules/shared/values';
import type {
  TrendsDataSource,
  TrendsRangeThresholds,
} from '../../../modules/trends';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from '../../../modules/workspaces';
import {HOME_TODAY_REFRESH_MS} from '../../../product/home/homeData';
import type {LatestNightscoutSnapshotState} from '../product/LatestNightscoutSnapshotStateContext';
import {
  buildIosWidgetSnapshot,
  widgetHistory,
  WIDGET_HISTORY_MS,
  type WidgetDay,
} from './iosWidgetSnapshot';

interface WidgetBridge {
  hasWidgets(): Promise<boolean>;
  publishSnapshot(json: string, revision: number): void;
}

interface WidgetInput {
  readonly owner: string | undefined;
  readonly baseUrl: string | undefined;
  readonly ready: boolean;
  readonly locale: 'en' | 'he';
  readonly state: LatestNightscoutSnapshotState;
  readonly thresholds: TrendsRangeThresholds;
  readonly daily: DailyOverviewDataSource;
  readonly trends: TrendsDataSource;
  readonly journal: JournalWorkspace | undefined;
}

const inactive = () => 0;
const ignore = () => () => undefined;

/** Reuse the authenticated host's current observations, source adapters and journal. */
export const useIosWidgetSnapshot = (input: WidgetInput) => {
  const bridge: WidgetBridge | undefined =
    Platform.OS === 'ios' ? NativeModules.ShaniWidgets : undefined;
  const revision = useSyncExternalStore(
    bridge ? subscribeNightscoutConfiguration : ignore,
    bridge ? getNightscoutConfigurationRevision : inactive,
  );
  const {
    owner,
    baseUrl,
    ready,
    daily,
    trends,
    state,
    locale,
    thresholds,
    journal,
  } = input;
  const latest = useRef({state, locale, thresholds, journal});
  const refresh = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    latest.current = {state, locale, thresholds, journal};
    refresh.current?.();
  }, [state, locale, thresholds, journal]);

  useEffect(
    () => bridge && journal?.meals.subscribe(() => refresh.current?.()),
    [bridge, journal],
  );

  useEffect(() => {
    if (!bridge || !owner || !baseUrl || !ready) {
      return;
    }
    const identity = deriveWorkspaceIdentity(
      {
        firebaseUserId: owner,
        nightscoutBaseUrl: baseUrl,
      },
      sha1WorkspaceIdentityDigest,
    );
    const session = privacySessionRevision();
    const controller = new AbortController();
    const current = () =>
      !controller.signal.aborted &&
      session === privacySessionRevision() &&
      revision === getNightscoutConfigurationRevision() &&
      owner === getNightscoutOwnerUserId() &&
      baseUrl === getNightscoutBaseUrl();
    let installed = false;
    let history: readonly ForecastReading[] = [];
    let today: WidgetDay | undefined;
    let lastContent: string | undefined;
    let lastRequest = 0;
    let checking = 0;
    let requestId = 0;

    function publish() {
      if (!installed || !current()) {
        return;
      }
      const live = latest.current;
      const snapshot = live.state.snapshot;
      const matched =
        isRecord(snapshot) &&
        snapshot.configurationRevision === revision &&
        snapshot.sourceBaseUrl === baseUrl;
      const journalMatches =
        identity.ok &&
        live.journal?.scope.workspaceId === identity.value.scope.workspaceId;
      const value = buildIosWidgetSnapshot({
        now: Date.now(),
        locale: live.locale,
        thresholds: live.thresholds,
        latest: matched ? snapshot : undefined,
        readFailed: live.state.error != null,
        history,
        today,
        meals:
          journalMatches && live.journal
            ? live.journal.meals.getListSnapshot({limit: 20}).items
            : undefined,
      });
      history = value.history;
      // Re-renders and loading transitions should not spend WidgetKit reload budget.
      const content = JSON.stringify({...value, generatedAtMs: undefined});
      if (
        content === lastContent ||
        (!matched && !today && !history.length && value.meals === undefined)
      ) {
        return;
      }
      try {
        bridge?.publishSnapshot(JSON.stringify(value), revision);
        lastContent = content;
      } catch {
        // A missing extension must not interfere with the product host.
      }
    }

    function update() {
      if (!installed || !current()) {
        return;
      }
      publish();
      const now = Date.now();
      const startMs = localDayStart(now);
      if (
        lastRequest >= startMs &&
        lastRequest <= now &&
        now - lastRequest < HOME_TODAY_REFRESH_MS
      ) {
        return;
      }
      lastRequest = now;
      const request = ++requestId;
      // Reuse today's glucose read. Fetch only the missing pre-midnight interval.
      if (now - WIDGET_HISTORY_MS < startMs) {
        trends
          .loadGlucoseSamples({
            startMs: now - WIDGET_HISTORY_MS,
            endMs: startMs,
          })
          .then(samples => {
            if (current() && request === requestId) {
              history = widgetHistory(history, samples, Date.now());
              publish();
            }
          })
          .catch(() => undefined);
      }
      daily
        .loadDailyOverview(
          {startMs, endMs: now},
          {asOfMs: now, signal: controller.signal},
        )
        .then(source => {
          if (!current() || request !== requestId) {
            return;
          }
          history = widgetHistory(history, source.glucoseSamples, Date.now());
          today = {source, asOfMs: now};
          publish();
        })
        .catch(() => {
          // Independent current observations and journal changes still publish.
        });
    }

    const checkInstalled = async () => {
      const check = ++checking;
      installed = false;
      try {
        const result = await bridge.hasWidgets();
        if (!current() || check !== checking) {
          return;
        }
        installed = result;
        if (installed) {
          update();
        } else {
          requestId++;
          lastContent = undefined;
          lastRequest = 0;
        }
      } catch {
        // Retry on the next foreground transition.
      }
    };
    refresh.current = update;
    checkInstalled();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') {
        checkInstalled();
      } else if (next === 'background') {
        checking++;
        installed = false;
      }
    });
    return () => {
      controller.abort();
      subscription.remove();
      refresh.current = undefined;
    };
  }, [bridge, owner, baseUrl, daily, trends, ready, revision]);
};
