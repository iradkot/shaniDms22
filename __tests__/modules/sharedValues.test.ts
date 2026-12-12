import {
  finiteNumber,
  finiteNumberOrNull,
  isRecord,
} from '../../src/modules/shared/values';

test('non-records stay outside the object decoders', () => {
  expect(isRecord({})).toBe(true);
  for (const value of [null, undefined, 0, [], 'text', false]) {
    expect(isRecord(value)).toBe(false);
  }
});

test('strict numeric decoders preserve zero, signed values and the expected missing sentinel', () => {
  for (const input of [0, -1, 0.25]) {
    expect(finiteNumber(input)).toBe(input);
    expect(finiteNumberOrNull(input)).toBe(input);
  }
  for (const input of [
    '1.5',
    '',
    NaN,
    Infinity,
    -Infinity,
    true,
    null,
    undefined,
  ]) {
    expect(finiteNumber(input)).toBeUndefined();
    expect(finiteNumberOrNull(input)).toBeNull();
  }
});
