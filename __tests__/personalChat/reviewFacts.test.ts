import {
  aroundChange,
  referenceGap,
  profilePeriod,
} from '../../src/services/personalChat/reviewFacts';

it('compares full-day elapsed minutes to adult references without double counting', () => {
  const observed = 1440 * 7 * 0.9876;
  const current = {
    quality: 'adequate',
    observedMinutes: observed,
    minutes: {below70: observed * 0.0723, below54: observed * 0.0181},
  };
  const result = referenceGap(current, 7, true, '');
  expect(result).toContain('46 דקות');
  expect(result).toContain('12 דקות');
  expect(result).toContain('כלול');
  expect(referenceGap(current, 7, true, 'בהיריון')).toBeUndefined();
  expect(
    referenceGap({...current, quality: 'sparse'}, 7, false, ''),
  ).toBeUndefined();
});
it('compares matched days around the most recent distinct default change and skips gaps', () => {
  const period = profilePeriod({
    source: 'Nightscout default profile records',
    changes: [1, 5, 5].map(day => ({
      effectiveFrom: '2026-12-0' + day + 'T10:00:00',
    })),
  });
  expect(period).toEqual({change: '2026-12-05', earlier: '2026-12-01'});
  const days = Array.from({length: 10}, (_, i) => ({
    at: +new Date(2026, 11, i + 1),
    observed: 100,
    low: i === 4 ? 100 : i < 4 ? 10 : 4,
  }));
  expect(aroundChange(days, period)).toMatchObject({
    pairs: 3,
    beforeBelow70: 10,
    afterBelow70: 4,
  });
  expect(
    aroundChange(
      days.filter((_, i) => i !== 6),
      period,
    ),
  ).toEqual({change: period.change, pairs: 1});
  expect(aroundChange(days, {})).toBeUndefined();
});
