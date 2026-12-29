import {
  bootstrapDifferenceInterval,
  createSeededRandom,
  mean,
  permutationTest,
} from 'app/modules/shared/resampling';

const base = [62, 71, 68, 75, 66, 73, 70, 64, 69, 72, 67, 74];

describe('createSeededRandom', () => {
  it('repeats the same sequence for a seed and differs between seeds', () => {
    const draw = (seed: number) => {
      const random = createSeededRandom(seed);
      return Array.from({length: 50}, () => random());
    };
    expect(draw(42)).toEqual(draw(42));
    expect(draw(42)).not.toEqual(draw(43));
    expect(draw(42).every(value => value >= 0 && value < 1)).toBe(true);
  });

  it('is roughly uniform', () => {
    const random = createSeededRandom(7);
    expect(mean(Array.from({length: 20_000}, () => random()))).toBeCloseTo(
      0.5,
      1,
    );
  });
});

describe('permutationTest', () => {
  it('finds no evidence of a difference between identical distributions', () => {
    const p = permutationTest({
      before: base,
      after: [...base].reverse(),
      random: createSeededRandom(1),
    });
    expect(p).toBeGreaterThan(0.2);
    expect(p).toBeLessThanOrEqual(1);
  });

  it('detects a shift of 15 points and never returns zero', () => {
    const p = permutationTest({
      before: base,
      after: base.map(value => value + 15),
      random: createSeededRandom(1),
    });
    expect(p).toBeLessThan(0.05);
    expect(p).toBeGreaterThan(0);
  });

  it('returns 1 for constant values and is deterministic', () => {
    expect(
      permutationTest({
        before: [0, 0, 0],
        after: [0, 0, 0, 0],
        random: createSeededRandom(3),
      }),
    ).toBe(1);
    const run = () =>
      permutationTest({
        before: base,
        after: base.map(value => value + 2),
        random: createSeededRandom(9),
      });
    expect(run()).toBe(run());
  });

  it('keeps false alarms near the nominal rate when nothing changed', () => {
    const random = createSeededRandom(11);
    const days = () => Array.from({length: 14}, () => 60 + random() * 20);
    let alarms = 0;
    for (let trial = 0; trial < 200; trial += 1) {
      const p = permutationTest({
        before: days(),
        after: days(),
        random,
        iterations: 400,
      });
      alarms += p < 0.05 ? 1 : 0;
    }
    expect(alarms / 200).toBeLessThan(0.1);
  });

  it('rejects empty or non-finite groups', () => {
    const random = createSeededRandom(1);
    expect(() => permutationTest({before: [], after: [1], random})).toThrow(
      RangeError,
    );
    expect(() => permutationTest({before: [NaN], after: [1], random})).toThrow(
      RangeError,
    );
  });
});

describe('bootstrapDifferenceInterval', () => {
  it('surrounds the observed difference and excludes zero for a clear shift', () => {
    const interval = bootstrapDifferenceInterval({
      before: base,
      after: base.map(value => value + 15),
      random: createSeededRandom(5),
    });
    expect(interval.low).toBeGreaterThan(0);
    expect(interval.low).toBeLessThan(15);
    expect(interval.high).toBeGreaterThan(15);
  });

  it('includes zero for identical groups', () => {
    const interval = bootstrapDifferenceInterval({
      before: base,
      after: base,
      random: createSeededRandom(5),
    });
    expect(interval.low).toBeLessThan(0);
    expect(interval.high).toBeGreaterThan(0);
  });
});
