import {buildWeeklyReview} from 'app/modules/weeklyReview';

const MINUTE = 60_000;
const nowMs = new Date(2026, 6, 30, 10).getTime();
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};

/** dayIndex 0-6 is the earlier week, 7-13 the last completed week. */
const fortnight = (
  value: (dayIndex: number, hour: number, minute: number) => number | undefined,
) =>
  Array.from({length: 14}, (_, dayIndex) =>
    Array.from({length: 288}, (_unused, slot) => {
      const at = new Date(2026, 6, 16 + dayIndex, 0, slot * 5);
      const valueMgDl = value(dayIndex, at.getHours(), at.getMinutes());
      return valueMgDl === undefined
        ? []
        : [{timestampMs: at.getTime(), valueMgDl}];
    }).flat(),
  ).flat();
const review = (samples: ReturnType<typeof fortnight>) =>
  buildWeeklyReview({
    nowMs,
    samples,
    thresholds,
    expectedSampleIntervalMs: 5 * MINUTE,
  });

describe('Weekly Review', () => {
  it('names exactly the better nights and the recurring afternoon highs', () => {
    const result = review(
      fortnight((day, hour) => {
        if (day < 7 && hour === 2) {
          return 60;
        }
        return day >= 7 && day < 12 && (hour === 14 || hour === 15) ? 210 : 120;
      }),
    );
    expect(result).toMatchObject({
      status: 'available',
      current: {coveragePercent: 100, daysWithData: 7},
      previous: {coveragePercent: 100, daysWithData: 7},
      improvement: {
        kind: 'less-time-below',
        block: 'night',
        previousPercent: 16.7,
        currentPercent: 0,
      },
      worthALook: {
        kind: 'time-above',
        block: 'afternoon',
        percent: 23.8,
        days: 5,
        daysWithData: 7,
      },
    });
  });

  it('puts lows before highs and reports how many days they appeared on', () => {
    const result = review(
      fortnight((day, hour) =>
        day >= 11 && hour === 20 ? 62 : hour === 13 ? 220 : 120,
      ),
    );
    expect(result).toMatchObject({
      improvement: undefined,
      worthALook: {kind: 'time-below', block: 'evening', days: 3},
    });
  });

  it('falls back to a time-in-range gain and ignores highs on three days', () => {
    const result = review(
      fortnight((day, hour) =>
        (day < 7 && hour === 8) || (day >= 11 && hour === 19) ? 200 : 120,
      ),
    );
    expect(result).toMatchObject({
      improvement: {
        kind: 'more-time-in-range',
        block: 'morning',
        previousPercent: 83.3,
        currentPercent: 100,
      },
      worthALook: undefined,
    });
  });

  it.each([
    ['last', (day: number) => day >= 7],
    ['earlier', (day: number) => day < 7],
  ])('has no findings when the %s week is under 70%% covered', (_, inWeek) => {
    const result = review(
      fortnight((day, hour) => (inWeek(day) && hour >= 16 ? undefined : 200)),
    );
    expect(result).toMatchObject({
      status: 'unavailable',
      reason: 'not-enough-data',
    });
    expect(result).not.toHaveProperty('worthALook');
  });

  it('does not describe a part of the day that has little data', () => {
    const result = review(
      fortnight((day, hour) =>
        day >= 7 && hour < 5 ? undefined : hour < 6 ? 60 : 120,
      ),
    );
    expect(result).toMatchObject({
      status: 'available',
      improvement: undefined,
      worthALook: undefined,
    });
  });

  it('never counts readings from today', () => {
    const steady = fortnight(() => 120);
    const today = Array.from({length: 60}, (_, index) => ({
      timestampMs: new Date(2026, 6, 30, 0, index * 5).getTime(),
      valueMgDl: 50,
    }));
    expect(review([...steady, ...today])).toEqual(review(steady));
  });
});
