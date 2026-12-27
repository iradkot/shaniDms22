import {assertRecommendationOutputSafe} from '../../src/services/aiRecommendations/recommendationOutputSafety';
import {
  requestedLowHours,
  reviewExamples,
} from '../../src/services/personalChat/review';
import {buildTipsGuidance} from '../../src/services/personalChat/tipsGuidance';

const period = {startDate: '2026-01-03', endDate: '2026-01-09'};
const read = {kind: 'compare' as const, ...period};
const hours = '00:00–06:00';
const night = {
  localHours: hours,
  current: {
    quality: 'adequate',
    daysObserved: 6,
    daysWithAny: {below70: 3, below54: 2},
    percent: {below70: 7},
    datesWithMostMinutesBelow70: ['2026-01-09', '2026-01-07'],
  },
};
const afternoon = {
  localHours: '16:00–18:00',
  current: {
    ...night.current,
    percent: {below70: 20},
    datesWithMostMinutesBelow70: ['2026-01-06'],
  },
};
const compare = (windows: unknown[]) => ({
  source: 'Nightscout',
  current: period,
  windows,
});

function guidance(windows: unknown[], bolusAt = '2026-01-08T23:55:00') {
  const sample = {
    at: '2026-01-09T00:25:00',
    mgDl: 51,
    lastBolusStart: {at: bolusAt},
  };
  const day = {
    date: period.endDate,
    lowReadings: {quality: 'adequate', examples: [sample]},
  };
  return buildTipsGuidance({
    ...period,
    now: new Date(2026, 0, 9, 9),
    he: true,
    hours,
    userContext: '',
    observations: [
      {read: {kind: 'insight', name: 'profile'}, error: 'Unavailable'},
      {read, result: compare(windows)},
      {read: {kind: 'events'}, result: {source: 'Nightscout', days: [day]}},
    ],
  });
}

it('pins night questions only, independently of Nightscout mentions', () => {
  expect(requestedLowHours('למה יש לי היפואים בלילה?')).toBe(hours);
  expect(requestedLowHours('היפואים ליליים')).toBe(hours);
  expect(requestedLowHours('Why do I go low at night?')).toBe(hours);
  expect(requestedLowHours('Overnight lows')).toBe(hours);
  expect(requestedLowHours('Check Nightscout')).toBeUndefined();
  expect(requestedLowHours('ביום, לא בלילה')).toBeUndefined();
});

it('uses the requested nights for examples even if another window is worse', () => {
  const result = compare([afternoon, night]);
  expect(reviewExamples(read, result, hours).map(r => r.startDate)).toEqual(
    night.current.datesWithMostMinutesBelow70,
  );
  expect(guidance(result.windows)?.followUp?.hours).toBe(hours);
});

it('never fills sparse or missing nights from a daytime low', () => {
  const sparse = {...night, current: {...night.current, quality: 'sparse'}};
  expect(guidance([afternoon])).toBeUndefined();
  expect(guidance([afternoon, sparse])).toBeUndefined();
  expect(reviewExamples(read, compare([afternoon, sparse]), hours)).toEqual([]);
});

it('uses the latest completed night without a profile or whole-day totals', () => {
  const result = guidance([night])!;
  expect(result.focus.wholePeriodDaysBelow54).toBeUndefined();
  expect(result.focus.windowDaysBelow54).toBe(2);
  expect(result.focus.repeatedVeryLowReadings).toBe(true);
  expect(result.focus.example?.minutes).toBe(30);
  expect(result.localAnswer).toContain('3 מתוך 6 לילות עם מדידות');
  expect(result.localAnswer).toContain('מתחת ל־54 ב־2 לילות');
  expect(result.localAnswer).toContain('לארוחה או לתיקון');
  expect(result.localAnswer).toContain('בהקדם');
  expect(result.needsRewrite('בין 00:00 ל־06:00 היו מדידות מתחת ל־70.')).toBe(
    true,
  );
  expect(result.needsRewrite(result.localAnswer)).toBe(false);
  expect(() => assertRecommendationOutputSafe(result.localAnswer)).not.toThrow();
});

it('does not infer evening activity or a bolus from distant or later logs', () => {
  for (const at of ['2026-01-08T20:00:00', '2026-01-09T00:30:00']) {
    const result = guidance([night], at)!;
    expect(result.focus.example).toBeUndefined();
    expect(result.localAnswer).not.toContain('בולוס');
    expect(result.localAnswer).toContain('צוות הסוכרת');
  }
});
