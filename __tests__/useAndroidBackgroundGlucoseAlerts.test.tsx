import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import renderer, {act} from 'react-test-renderer';

import {createInMemoryAlertRulesRepository} from 'app/modules/alerts';
import type {AlertRule, AlertRulesSnapshot} from 'app/modules/alerts';
import type {NewUpdateCenterItem} from 'app/platform/native/alerts';
import {
  useAndroidBackgroundGlucoseAlerts,
  type AndroidBackgroundGlucoseAlerts,
} from 'app/hooks/useAndroidBackgroundGlucoseAlerts';
import {
  addNotificationRule,
  getNotificationRules,
} from 'app/services/notifications/localNotificationsStore';

const mockConfigure = jest.fn();
const mockGetPending = jest.fn();
const mockAcknowledge = jest.fn();
const mockGetStatus = jest.fn();
const mockGetSound = jest.fn();
const mockRequestBattery = jest.fn();

jest.mock('app/services/androidGlucoseAlerts', () => {
  const actual = jest.requireActual('app/services/androidGlucoseAlerts');
  return {
    ...actual,
    isNativeGlucoseAlertingAvailable: () => true,
    configureNativeGlucoseAlerts: (...args: unknown[]) =>
      mockConfigure(...args),
    getPendingNativeGlucoseAlertOccurrences: () => mockGetPending(),
    acknowledgeNativeGlucoseAlertOccurrences: (...args: unknown[]) =>
      mockAcknowledge(...args),
    nativeAlarmControls: {
      isAvailable: () => true,
      getSound: () => mockGetSound(),
      pickSound: jest.fn(),
      test: jest.fn(),
      stop: jest.fn(),
    },
    nativeBackgroundAlertStatus: {
      get: () => mockGetStatus(),
      requestIgnoreBatteryOptimizations: () => mockRequestBattery(),
      openExactAlarmSettings: jest.fn(),
      openNotificationSettings: jest.fn(),
    },
  };
});

jest.mock('app/services/nightscoutCacheScope', () => ({
  getActiveNightscoutCacheScope: () => ({sourceIdentity: 'b'.repeat(40)}),
}));

const flushPromises = (): Promise<void> =>
  new Promise(resolve => setImmediate(resolve));

const rule: AlertRule = {
  id: 'rule-night',
  name: 'Night low',
  enabled: true,
  lowerBoundMgDl: 65,
  upperBoundMgDl: 1000,
  activeFromMinute: 1320,
  activeToMinute: 420,
  trend: 'any',
  triggeredAtMs: [],
};

const occurrence = (id: string, workspaceScopeId: string) => ({
  id,
  workspaceScopeId,
  occurredAtMs: 1_725_667_200_000,
  valueMgDl: 61,
  observationTrend: 'single-down',
  rule: {
    id: 'rule-night',
    name: 'Night low',
    lowerBoundMgDl: 65,
    upperBoundMgDl: 1000,
    activeFromMinute: 1320,
    activeToMinute: 420,
    trend: 'any',
  },
});

describe('useAndroidBackgroundGlucoseAlerts', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockGetPending.mockResolvedValue('[]');
    mockGetSound.mockResolvedValue({
      uri: null,
      isDefault: true,
      title: 'Helium',
    });
    mockGetStatus.mockResolvedValue({
      notificationsEnabled: true,
      ignoringBatteryOptimizations: false,
      exactAlarmsAllowed: true,
    });
  });

  it('hands the rules to native and records alerts it fired while closed', async () => {
    await addNotificationRule(
      {
        name: 'Night low',
        enabled: true,
        range_start: 65,
        range_end: 1000,
        hour_from_in_minutes: 1320,
        hour_to_in_minutes: 420,
        trend: 'Flat',
      },
      {scopeId: 'workspace_alpha'},
    );
    const storedRuleId = (
      await getNotificationRules({scopeId: 'workspace_alpha'})
    )[0]!.id;
    mockGetPending.mockResolvedValue(
      JSON.stringify([
        {
          ...occurrence('native-alert.one', 'workspace_alpha'),
          rule: {
            ...occurrence('native-alert.one', 'workspace_alpha').rule,
            id: storedRuleId,
          },
        },
        occurrence('native-alert.other-workspace', 'workspace_beta'),
      ]),
    );
    const append = jest.fn(async (input: NewUpdateCenterItem) => ({
      ...input,
      id: 'update-1',
      readState: 'unread' as const,
      deepLink: {kind: 'alert-occurrence' as const, occurrenceId: 'update-1'},
    }));
    const repository = createInMemoryAlertRulesRepository([rule]);
    const updateCenterRepository = {append};
    let latest: AndroidBackgroundGlucoseAlerts | undefined;
    const Harness = () => {
      latest = useAndroidBackgroundGlucoseAlerts({
        workspaceScopeId: 'workspace_alpha',
        rulesRepository: repository,
        updateCenterRepository,
        locale: 'en',
        deliveryMode: 'alarm',
        deliveryModeReady: true,
      });
      return null;
    };

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<Harness />);
      await flushPromises();
      await flushPromises();
    });

    expect(mockConfigure).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockConfigure.mock.calls[0][0])).toEqual(
      expect.objectContaining({
        workspaceScopeId: 'workspace_alpha',
        sourceIdentity: 'b'.repeat(40),
        deliveryMode: 'alarm',
        rules: [expect.objectContaining({id: 'rule-night', enabled: true})],
      }),
    );
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'alert',
        idempotencyKey: 'native-alert.one',
        content: expect.objectContaining({
          kind: 'alert-rule-occurrence',
          observation: {valueMgDl: 61, trend: 'single-down'},
        }),
      }),
    );
    expect(mockAcknowledge).toHaveBeenCalledWith(['native-alert.one']);
    expect(
      (await getNotificationRules({scopeId: 'workspace_alpha'}))[0]!
        .times_called,
    ).toEqual([1_725_667_200_000]);

    expect(latest?.alarm?.soundName).toBe('Helium');
    expect(latest?.backgroundMonitoring?.checks).toEqual({
      notifications: true,
      battery: false,
      'exact-alarms': true,
    });
    await act(async () => {
      await latest!.backgroundMonitoring!.fix('battery');
    });
    expect(mockRequestBattery).toHaveBeenCalledTimes(1);

    await act(async () => {
      await repository.setEnabled('rule-night', false);
      await flushPromises();
    });
    const lastCall =
      mockConfigure.mock.calls[mockConfigure.mock.calls.length - 1];
    expect(JSON.parse(lastCall[0]).rules[0].enabled).toBe(false);
    act(() => tree!.unmount());
  });

  it('keeps an occurrence for retry when it cannot be recorded yet', async () => {
    mockGetPending.mockResolvedValue(
      JSON.stringify([occurrence('native-alert.retry', 'workspace_alpha')]),
    );
    const append = jest.fn(async () => {
      throw new Error('storage full');
    });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rulesRepository = createInMemoryAlertRulesRepository([rule]);
    const updateCenterRepository = {append};
    const Harness = () => {
      useAndroidBackgroundGlucoseAlerts({
        workspaceScopeId: 'workspace_alpha',
        rulesRepository,
        updateCenterRepository,
        locale: 'en',
        deliveryMode: 'sound-and-vibrate',
        deliveryModeReady: false,
      });
      return null;
    };
    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<Harness />);
      await flushPromises();
    });
    expect(append).toHaveBeenCalledTimes(1);
    expect(mockAcknowledge).toHaveBeenCalledWith([]);
    // The rules are not sent before the saved delivery choice has loaded.
    expect(mockConfigure).not.toHaveBeenCalled();
    act(() => tree!.unmount());
    jest.restoreAllMocks();
  });

  it('loads rules that nobody has opened yet, so native gets them', async () => {
    let snapshot: AlertRulesSnapshot = {status: 'loading'};
    const listeners = new Set<() => void>();
    const rulesRepository = {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getSnapshot: () => snapshot,
      refresh: jest.fn(async () => {
        snapshot = {status: 'ready', rules: [rule]};
        listeners.forEach(listener => listener());
      }),
    };
    const Harness = () => {
      useAndroidBackgroundGlucoseAlerts({
        workspaceScopeId: 'workspace_alpha',
        rulesRepository,
        locale: 'he',
        deliveryMode: 'alarm',
        deliveryModeReady: true,
      });
      return null;
    };
    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<Harness />);
      await flushPromises();
    });
    expect(rulesRepository.refresh).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockConfigure.mock.calls[0][0])).toEqual(
      expect.objectContaining({
        locale: 'he',
        rules: [expect.objectContaining({id: 'rule-night'})],
      }),
    );
    act(() => tree!.unmount());
  });
});
