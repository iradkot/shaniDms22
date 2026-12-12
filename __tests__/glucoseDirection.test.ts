import {
  glucoseDirection,
  glucoseDirections,
  legacyRuleDirection,
  legacyRuleTrend,
  unavailableDirection,
} from '../src/utils/glucose/direction';

const cases = [
  ['DoubleDown', '↓↓', 'double-down', 'double-down', 180],
  ['SingleDown', '↓', 'single-down', 'down', 180],
  ['FortyFiveDown', '↘', 'forty-five-down', 'forty-five-down', 135],
  ['Flat', '→', undefined, 'flat', 90],
  ['FortyFiveUp', '↗', 'forty-five-up', 'forty-five-up', 45],
  ['SingleUp', '↑', 'single-up', 'up', 0],
  ['DoubleUp', '↑↑', 'double-up', 'double-up', 0],
] as const;

test('notification form order and stored rules agree with the observed arrows', () => {
  expect(glucoseDirections).toEqual(cases.map(([name]) => name));
  for (const [name, symbol, alert, preMeal, rotation] of cases) {
    expect(glucoseDirection(name)).toEqual({
      name,
      symbol,
      alert,
      preMeal,
      rotation,
    });
    expect(legacyRuleTrend(name)).toBe(alert ?? 'any');
    expect(legacyRuleDirection(alert ?? 'any')).toBe(name);
  }
});

test.each(['RATE OUT OF RANGE', 'NOT COMPUTABLE'])(
  '%s retains the legacy rule fallback without inventing an observation',
  value => {
    expect(unavailableDirection(value)).toBe(true);
    expect(legacyRuleTrend(value)).toBe('any');
    expect(glucoseDirection(value)).toBeUndefined();
  },
);

test.each([null, undefined, 'constructor', '__proto__', 'unknown'])(
  'unknown direction %s stays unknown',
  value => {
    expect(glucoseDirection(value)).toBeUndefined();
    expect(legacyRuleTrend(value)).toBeUndefined();
    expect(unavailableDirection(value)).toBe(false);
  },
);
