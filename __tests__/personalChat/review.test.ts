import {expandReview} from '../../src/services/personalChat/review';

it('uses complete local days across year boundaries and daylight saving changes', () => {
  for (const [now, startDate, endDate] of [
    [new Date(2027, 0, 4, 4), '2026-12-28', '2027-01-03'],
    [new Date(2026, 2, 30, 0, 15), '2026-03-23', '2026-03-29'],
  ] as const) {
    expect(expandReview([{kind: 'review', days: 7}], now)).toEqual([
      {kind: 'insight', name: 'profile', days: 15},
      {kind: 'compare', startDate, endDate},
    ]);
  }
});
