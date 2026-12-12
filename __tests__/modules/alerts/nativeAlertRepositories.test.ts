import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createNativeAlertRulesRepository,
  createNativeUpdateCenterRepository,
} from 'app/platform/native/alerts/localNotificationRepositories';
import {belongsToAccount} from 'app/modules/privacy/localAccountCleanup';
import {
  getNotificationRules,
  markNotificationRuleCalled,
} from 'app/services/notifications/localNotificationsStore';

const measuredInput = {
  name: 'Low glucose',
  enabled: true,
  lowerBoundMgDl: 70,
  upperBoundMgDl: 1000,
  activeFromMinute: 0,
  activeToMinute: 1439,
  trend: 'any',
} as const;
const predictedRule = {
  ...measuredInput,
  name: 'Predicted low',
  predictedLowMinutes: 5,
} as const;

describe('native local alert repositories', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('round-trips rule management through the existing local notification store', async () => {
    const repository = createNativeAlertRulesRepository();
    await repository.refresh();
    const created = await repository.add({
      name: 'Night range',
      enabled: true,
      lowerBoundMgDl: 70,
      upperBoundMgDl: 180,
      activeFromMinute: 22 * 60,
      activeToMinute: 6 * 60,
      trend: 'single-down',
    });

    expect(created.id).toMatch(/^rule_/);
    expect(repository.getSnapshot()).toEqual({
      status: 'ready',
      rules: [
        expect.objectContaining({
          name: 'Night range',
          activeFromMinute: 1320,
          activeToMinute: 360,
          trend: 'single-down',
        }),
      ],
    });

    await repository.setEnabled(created.id, false);
    expect(repository.getSnapshot()).toEqual({
      status: 'ready',
      rules: [expect.objectContaining({enabled: false})],
    });
  });

  it('stores independent forecast rules outside the measured and sync projection', async () => {
    const scope = {scopeId: 'workspace_alpha', ownerProductUserId: 'owner_alpha'};
    const options = {...scope, supportsPredictedLow: true};
    const repository = createNativeAlertRulesRepository(options);
    const five = await repository.add({...predictedRule, name: 'Five'});
    const ten = await repository.add({...predictedRule, name: 'Ten', predictedLowMinutes: 10});
    const measured = await repository.add({...measuredInput, name: 'Measured'});
    expect(five.id).toMatch(/^forecast_rule_/);
    expect(ten.id).not.toBe(five.id);

    await repository.update(five.id, {...predictedRule, name: 'Renamed five'});
    await repository.setEnabled(ten.id, false);
    await markNotificationRuleCalled(five.id, 4_000, scope);
    await repository.replaceFromSync([measured, five, ten]);

    const reloaded = createNativeAlertRulesRepository(options);
    await reloaded.refresh();
    expect(reloaded.getSnapshot()).toEqual({
      status: 'ready',
      rules: expect.arrayContaining([
        expect.objectContaining({id: measured.id, name: 'Measured'}),
        expect.objectContaining({id: five.id, name: 'Renamed five', predictedLowMinutes: 5, triggeredAtMs: [4_000]}),
        expect.objectContaining({id: ten.id, predictedLowMinutes: 10, enabled: false}),
      ]),
    });
    expect((await getNotificationRules(scope)).map(rule => rule.id)).toEqual([measured.id]);

    const disabled = createNativeAlertRulesRepository(scope);
    await disabled.refresh();
    expect(disabled.getSnapshot()).toEqual({status: 'ready', rules: [measured]});
    await expect(disabled.add(predictedRule)).rejects.toThrow('unavailable');
    await expect(repository.update(five.id, measuredInput)).rejects.toThrow('trigger type');
    await expect(repository.update(measured.id, predictedRule)).rejects.toThrow('trigger type');

    const anotherOwner = createNativeAlertRulesRepository({
      ...options,
      ownerProductUserId: 'owner_other',
    });
    await anotherOwner.refresh();
    expect(anotherOwner.getSnapshot()).toMatchObject({status: 'ready'});
    const otherSnapshot = anotherOwner.getSnapshot();
    if (otherSnapshot.status === 'ready') {
      expect(otherSnapshot.rules.every(rule => rule.predictedLowMinutes === undefined)).toBe(true);
    }
    const partitionKey = (await AsyncStorage.getAllKeys()).find(
      key => key.startsWith('notifications:forecast-rules:v1:owner_alpha:'),
    );
    expect(partitionKey).toBeDefined();
    expect(belongsToAccount(partitionKey!, await AsyncStorage.getItem(partitionKey!), 'owner_alpha')).toBe(true);
  });

  it('migrates the legacy preference once, and does not resurrect a deleted rule', async () => {
    const scopeId = 'workspace_alpha';
    const ownerProductUserId = 'owner_alpha';
    const legacyKey = `notifications:predicted-low:v1:${scopeId}:minutes`;
    const legacyValue = JSON.stringify({ownerProductUserId, value: 10});
    await AsyncStorage.setItem(legacyKey, legacyValue);

    const options = {scopeId, ownerProductUserId, supportsPredictedLow: true};
    const first = createNativeAlertRulesRepository(options);
    const second = createNativeAlertRulesRepository(options);
    const other = createNativeAlertRulesRepository({...options, ownerProductUserId: 'owner_other'});
    await other.refresh();
    expect(other.getSnapshot()).toEqual({status: 'ready', rules: []});
    expect(await AsyncStorage.getItem(legacyKey)).toBe(legacyValue);
    await Promise.all([first.refresh(), second.refresh()]);
    for (const repository of [first, second]) {
      expect(repository.getSnapshot()).toEqual({
        status: 'ready',
        rules: [expect.objectContaining({
          id: 'forecast_rule_legacy',
          predictedLowMinutes: 10,
          enabled: true,
          activeFromMinute: 0,
          activeToMinute: 1439,
        })],
      });
    }
    expect(await AsyncStorage.getItem(legacyKey)).toBeNull();

    await first.delete('forecast_rule_legacy');
    // A leftover legacy setting cannot win over the committed migration marker.
    await AsyncStorage.setItem(legacyKey, legacyValue);
    await second.refresh();
    expect(second.getSnapshot()).toEqual({status: 'ready', rules: []});
  });

  it('retains measured rules while forecast migration storage is temporarily unavailable', async () => {
    const scope = {scopeId: 'workspace_alpha', ownerProductUserId: 'owner_alpha'};
    const measured = await createNativeAlertRulesRepository(scope).add(measuredInput);
    await AsyncStorage.setItem(
      `notifications:predicted-low:v1:${scope.scopeId}:minutes`,
      JSON.stringify({ownerProductUserId: scope.ownerProductUserId, value: 5}),
    );
    const repository = createNativeAlertRulesRepository({
      ...scope,
      supportsPredictedLow: true,
    });
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Storage unavailable'));
      await repository.refresh();
      expect(repository.getSnapshot()).toEqual({status: 'ready', rules: [measured]});
      expect(warning).toHaveBeenCalledTimes(1);
    } finally {
      warning.mockRestore();
    }
    await repository.refresh();
    expect(repository.getSnapshot()).toEqual({
      status: 'ready',
      rules: [measured, expect.objectContaining({id: 'forecast_rule_legacy'})],
    });
  });

  it('labels only newly observed legacy triggers unread and persists an explicit read action', async () => {
    const rules = createNativeAlertRulesRepository();
    const updates = createNativeUpdateCenterRepository({
      createId: () => 'update-1',
    });
    await rules.refresh();
    const rule = await rules.add({
      name: 'Low glucose',
      enabled: true,
      lowerBoundMgDl: 70,
      upperBoundMgDl: 180,
      activeFromMinute: 0,
      activeToMinute: 1439,
      trend: 'any',
    });
    await updates.refresh();

    await markNotificationRuleCalled(rule.id, 2_000);
    await updates.refresh();
    const ready = updates.getSnapshot();
    expect(ready.status).toBe('ready');
    if (ready.status !== 'ready') {
      throw new Error('Expected ready updates');
    }
    expect(ready.items[0]).toEqual(
      expect.objectContaining({
        occurredAtMs: 2_000,
        readState: 'unread',
        content: {kind: 'alert-rule-trigger', ruleName: 'Low glucose'},
      }),
    );

    await updates.markRead(ready.items[0]!.id);
    const reloaded = createNativeUpdateCenterRepository();
    await reloaded.refresh();
    expect(reloaded.getSnapshot()).toEqual({
      status: 'ready',
      items: [expect.objectContaining({readState: 'read'})],
    });
  });

  it('stores first-class app reminders locally with typed links', async () => {
    const updates = createNativeUpdateCenterRepository({
      createId: () => 'reminder-1',
    });
    await updates.refresh();
    const created = await updates.append({
      kind: 'reminder',
      occurredAtMs: 3_000,
      content: {
        kind: 'message',
        title: 'Review yesterday',
        body: 'Your previous-day summary is ready.',
      },
      deepLink: {kind: 'day', dayStartMs: 1_000},
    });

    expect(created).toEqual(
      expect.objectContaining({id: 'reminder-1', readState: 'unread'}),
    );
    const reloaded = createNativeUpdateCenterRepository();
    await reloaded.refresh();
    expect(reloaded.getSnapshot()).toEqual({
      status: 'ready',
      items: [
        expect.objectContaining({
          id: 'reminder-1',
          deepLink: {kind: 'day', dayStartMs: 1_000},
        }),
      ],
    });
  });

  it('retains an immutable rule and observation snapshot for each alert occurrence', async () => {
    const updates = createNativeUpdateCenterRepository({
      createId: () => 'occurrence-1',
      scopeId: 'workspace_alpha',
    });
    const created = await updates.append({
      kind: 'alert',
      occurredAtMs: 4_000,
      content: {
        kind: 'alert-rule-occurrence',
        rule: {
          id: 'rule-1',
          name: 'Night low',
          lowerBoundMgDl: 70,
          upperBoundMgDl: 180,
          activeFromMinute: 1_320,
          activeToMinute: 360,
          trend: 'single-down',
        },
        observation: {valueMgDl: 64, trend: 'single-down'},
      },
    });

    expect(created).toEqual(
      expect.objectContaining({
        id: 'occurrence-1',
        deepLink: {
          kind: 'alert-occurrence',
          occurrenceId: 'occurrence-1',
        },
      }),
    );

    const reloaded = createNativeUpdateCenterRepository({
      scopeId: 'workspace_alpha',
    });
    await reloaded.refresh();
    expect(reloaded.getSnapshot()).toEqual({
      status: 'ready',
      items: [
        expect.objectContaining({
          id: 'occurrence-1',
          content: expect.objectContaining({
            kind: 'alert-rule-occurrence',
            observation: {valueMgDl: 64, trend: 'single-down'},
          }),
        }),
      ],
    });
  });

  it('keeps rules and update history isolated by opaque Workspace scope', async () => {
    const alphaRules = createNativeAlertRulesRepository({
      scopeId: 'workspace_alpha',
    });
    const betaRules = createNativeAlertRulesRepository({
      scopeId: 'workspace_beta',
    });
    const alphaUpdates = createNativeUpdateCenterRepository({
      scopeId: 'workspace_alpha',
      createId: () => 'alpha-reminder',
    });
    const betaUpdates = createNativeUpdateCenterRepository({
      scopeId: 'workspace_beta',
    });

    await alphaRules.add({
      name: 'Alpha only',
      enabled: true,
      lowerBoundMgDl: 70,
      upperBoundMgDl: 180,
      activeFromMinute: 0,
      activeToMinute: 1439,
      trend: 'any',
    });
    await alphaUpdates.append({
      kind: 'reminder',
      occurredAtMs: 5_000,
      content: {kind: 'message', title: 'Alpha reminder'},
    });
    await Promise.all([betaRules.refresh(), betaUpdates.refresh()]);

    expect(betaRules.getSnapshot()).toEqual({status: 'ready', rules: []});
    expect(betaUpdates.getSnapshot()).toEqual({status: 'ready', items: []});
    expect(alphaRules.getSnapshot()).toEqual({
      status: 'ready',
      rules: [expect.objectContaining({name: 'Alpha only'})],
    });
    expect(alphaUpdates.getSnapshot()).toEqual({
      status: 'ready',
      items: [expect.objectContaining({id: 'alpha-reminder'})],
    });
  });
});
