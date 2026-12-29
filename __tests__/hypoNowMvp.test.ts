import AsyncStorage from '@react-native-async-storage/async-storage';
import notifee from '@notifee/react-native';

import {cgmRange} from 'app/constants/PLAN_CONFIG';
import {evaluateHypoNowAndNotify} from 'app/services/proactiveCare/hypoNowMvp';

const NOW = 1_700_000_000_000;
const MINUTE = 60_000;
const display = notifee.displayNotification as jest.Mock;
const schedule = notifee.createTriggerNotification as jest.Mock;
const cancel = notifee.cancelNotification as jest.Mock;

const evaluate = (sgv: number, atMs = NOW, sampleMs = atMs) =>
  evaluateHypoNowAndNotify({
    scopeId: 'workspace_a',
    latestBgSample: {sgv, date: sampleMs, direction: 'SingleDown'} as never,
    nowMs: atMs,
  });

const setFollowUp = (postHypoFollowUp: boolean) =>
  AsyncStorage.setItem(
    'proactive.care.settings.v1:test-firebase-user',
    JSON.stringify({events: {postHypoFollowUp}}),
  );

describe('low glucose notice', () => {
  const originalLow = cgmRange.TARGET.min;

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    await AsyncStorage.setItem('app.language.v1', 'en');
  });

  afterEach(() => {
    cgmRange.TARGET.min = originalLow;
  });

  it('ignores readings dated beyond the allowed clock skew', async () => {
    expect((await evaluate(60, NOW, NOW + 2 * MINUTE + 1)).reason).toBe('stale_bg');
    expect(display).not.toHaveBeenCalled();
    expect((await evaluate(60, NOW, NOW + 2 * MINUTE)).reason).toBe('notify_hypo_now');
  });

  it('honours the follow-up setting', async () => {
    await setFollowUp(false);
    await evaluate(60);
    expect(display).toHaveBeenCalledTimes(1);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('schedules the follow-up by default and cancels it on recovery', async () => {
    await evaluate(60);
    const followUpId = schedule.mock.calls[0][0].id;

    // An older cached reading does not count as recovery.
    await evaluate(90, NOW + MINUTE, NOW - MINUTE);
    expect(cancel).not.toHaveBeenCalled();

    await evaluate(90, NOW + 5 * MINUTE);
    expect(cancel.mock.calls).toEqual([[followUpId]]);
  });

  it('restores the follow-up when glucose drops again during the cooldown', async () => {
    await evaluate(60);
    await evaluate(90, NOW + 5 * MINUTE);
    expect((await evaluate(62, NOW + 10 * MINUTE)).reason).toBe('cooldown_active');
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(schedule.mock.calls[1][1].timestamp).toBe(NOW + 15 * MINUTE);
    await evaluate(62, NOW + 20 * MINUTE);
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(display).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending follow-up when the setting is switched off', async () => {
    await evaluate(60);
    const followUpId = schedule.mock.calls[0][0].id;
    await setFollowUp(false);
    await evaluate(58, NOW + 5 * MINUTE);
    expect(cancel).toHaveBeenCalledWith(followUpId);
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  it('uses the configured low limit and states only the reading', async () => {
    cgmRange.TARGET.min = 80;
    expect((await evaluate(80)).reason).toBe('not_hypo');
    await evaluate(75);
    const notice = display.mock.calls[0][0];
    expect(notice.title).toBe('Low glucose reading');
    expect(notice.body).toBe('75 mg/dL • ↓ • below your low limit of 80 mg/dL.');
    expect(notice.data.lowThreshold).toBe('80');
  });

  it('writes both notices in Hebrew when the app is in Hebrew', async () => {
    await AsyncStorage.setItem('app.language.v1', 'he');
    await evaluate(60);
    expect(display.mock.calls[0][0].title).toBe('נמדד סוכר נמוך');
    expect(display.mock.calls[0][0].body).toContain('60 mg/dL • ↓');
    expect(schedule.mock.calls[0][0].title).toBe('מעקב אחרי סוכר נמוך');
  });
});
