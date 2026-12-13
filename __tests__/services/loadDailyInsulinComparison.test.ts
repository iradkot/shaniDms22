import {
  getDailyInsulinComparisonWindows,
  getLocalDayPeriod,
} from '../../src/modules/dailyOverview';
import {loadDailyInsulinComparison} from '../../src/services/insulin/loadDailyInsulinComparison';

test('lets a queued navigation stop the next history windows', async () => {
  jest.useFakeTimers();
  try {
    const asOfMs = new Date(2026, 2, 30, 12, 35).getTime();
    const windows = getDailyInsulinComparisonWindows({
      period: getLocalDayPeriod(asOfMs),
      asOfMs,
    });
    const controller = new AbortController();
    const read = jest.fn(async () => {
      setTimeout(() => controller.abort(), 0);
      return {quality: 'unavailable' as const};
    });
    const result = loadDailyInsulinComparison(windows, read, controller.signal);
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
    await Promise.all([
      expect(result).rejects.toMatchObject({name: 'AbortError'}),
      jest.runAllTimersAsync(),
    ]);
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('limits reads to two and preserves the date of a slow yesterday', async () => {
  const asOfMs = new Date(2026, 2, 30, 12, 35).getTime();
  const windows = getDailyInsulinComparisonWindows({
    period: getLocalDayPeriod(asOfMs),
    asOfMs,
  });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => {
    release = resolve;
  });
  let active = 0;
  let peak = 0;
  const finished: number[] = [];
  const comparison = await loadDailyInsulinComparison(windows, async period => {
    const day = windows.previousDays.indexOf(period) + 1;
    active += 1;
    peak = Math.max(active, peak);
    if (day === 1) {
      await delayed;
    }
    if (day === 7) {
      release();
    }
    finished.push(day);
    active -= 1;
    return {quality: 'available', basalUnits: day, bolusUnits: 1};
  });
  expect(peak).toBe(2);
  expect(finished).toEqual([2, 3, 4, 5, 6, 7, 1]);
  expect(comparison.yesterday?.basalUnits).toBe(1);
  expect(comparison.weekAverage?.basalUnits).toBe(4);
});
