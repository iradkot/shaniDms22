import {
  buildLoopChangeObservation,
  classifyChangeOutcome,
  describeLoopChangeContext,
  evaluateLoopChange,
  loopChangeEvaluationDays,
  type LoopChangeOutcome,
} from 'app/modules/loopChanges';

const HOUR_MS = 60 * 60 * 1000;
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const changedAtMs = new Date(2026, 5, 20, 13, 30).getTime();
const dayAt = (offset: number, hour = 0): number =>
  new Date(2026, 5, 20 + offset, hour).getTime();
const nowMs = dayAt(30);

/** 100 readings a day so that one reading is one percentage point. */
const SLOT_MS = (24 * HOUR_MS) / 100;
const daySamples = (offset: number, low: number, high: number, count = 100) =>
  Array.from({length: count}, (_, index) => ({
    timestampMs: dayAt(offset) + index * SLOT_MS,
    valueMgDl: index < low ? 62 : index < low + high ? 220 : 120,
  }));
const wobble = (offset: number): number => ((Math.abs(offset) * 7) % 5) - 2;
const evaluate = (
  build: (offset: number) => ReturnType<typeof daySamples>,
  now = nowMs,
) =>
  evaluateLoopChange({
    changedAtMs,
    nowMs: now,
    thresholds,
    expectedSampleIntervalMs: SLOT_MS,
    samples: Array.from({length: 29}, (_, index) => index - 14).flatMap(build),
  });

describe('classifyChangeOutcome', () => {
  const cases: readonly [
    string,
    number,
    number,
    number,
    LoopChangeOutcome,
  ][] = [
    ['more lows outrank better time in range', 5, 3, 0, 'lows-increased'],
    ['more very lows alone', 8, 0, 0.5, 'lows-increased'],
    ['more very lows despite fewer lows', 2, -3, 0.6, 'lows-increased'],
    ['fewer lows', -4, -2, 0, 'lows-decreased'],
    ['fewer very lows', 0, 0, -0.5, 'lows-decreased'],
    ['time in range alone is not a verdict', 12, 0.9, 0.4, 'no-clear-difference'],
    ['worse time in range alone', -12, 0, 0, 'no-clear-difference'],
  ];
  it.each(cases)('%s', (_name, target, below, veryLow, expected) => {
    expect(
      classifyChangeOutcome({
        deltas: {
          targetRangePercentagePoints: target,
          belowTargetPercentagePoints: below,
          veryLowPercentagePoints: veryLow,
        },
      }),
    ).toBe(expected);
  });

  it('reports missing deltas as not enough data', () => {
    expect(classifyChangeOutcome({deltas: undefined})).toBe('not-enough-data');
  });

  it('withholds an improvement within normal variation but not a worsening', () => {
    const classify = (below: number) =>
      classifyChangeOutcome({
        deltas: {
          targetRangePercentagePoints: 0,
          belowTargetPercentagePoints: below,
          veryLowPercentagePoints: 0,
        },
        withinVariation: {belowTarget: true, veryLow: false},
      });
    expect(classify(-3)).toBe('no-clear-difference');
    expect(classify(3)).toBe('lows-increased');
  });
});

it('exposes lows that rose together with time in range in the observation', () => {
  const windowMs = 14 * 24 * HOUR_MS;
  const samples = (startMs: number, low: number, high: number) =>
    Array.from({length: 1400}, (_, index) => ({
      timestampMs: startMs + index * SLOT_MS,
      valueMgDl:
        index % 100 < low ? 50 : index % 100 < low + high ? 220 : 120,
    }));
  const result = buildLoopChangeObservation({
    change: {
      id: 'c',
      changedAtMs,
      kind: 'isf',
      summary: 'ISF',
      source: {authority: 'observed', kind: 'other', label: 'Note'},
    },
    windowDays: 14,
    thresholds,
    expectedSampleIntervalMs: SLOT_MS,
    samplesBefore: samples(changedAtMs - windowMs, 1, 30),
    samplesAfter: samples(changedAtMs, 4, 22),
  });
  expect(result.observedDeltas).toMatchObject({
    targetRangePercentagePoints: 5,
    belowTargetPercentagePoints: 3,
    veryLowPercentagePoints: 3,
  });
  expect(classifyChangeOutcome({deltas: result.observedDeltas})).toBe(
    'lows-increased',
  );
});

describe('evaluateLoopChange', () => {
  it('reports identical day patterns as normal variation', () => {
    const result = evaluate(offset =>
      daySamples(offset, 2, 20 + wobble(offset)),
    );
    expect(result.before.days).toBe(14);
    expect(result.after.days).toBe(14);
    expect(result.outcome).toBe('no-clear-difference');
    expect(result.metrics?.timeInRange.pValue).toBeGreaterThan(0.2);
    expect(result.metrics?.timeInRange.withinVariation).toBe(true);
  });

  it('separates a 15 point shift from normal variation', () => {
    const result = evaluate(offset =>
      daySamples(offset, 2, (offset > 0 ? 10 : 25) + wobble(offset)),
    );
    const metric = result.metrics?.timeInRange;
    expect(metric?.difference).toBe(15);
    expect(metric?.pValue).toBeLessThan(0.05);
    expect(metric?.withinVariation).toBe(false);
    expect(metric?.plausibleLow).toBeGreaterThan(0);
    expect(result.outcome).toBe('no-clear-difference');
  });

  it('puts more lows ahead of a better time in range', () => {
    const result = evaluate(offset =>
      offset > 0 ? daySamples(offset, 5, 12) : daySamples(offset, 2, 20),
    );
    expect(result.metrics?.timeInRange.difference).toBe(5);
    expect(result.metrics?.belowTarget.difference).toBe(3);
    expect(result.outcome).toBe('lows-increased');
  });

  it('gives the same result every time', () => {
    const run = () =>
      evaluate(offset => daySamples(offset, 2, 20 + wobble(offset * 3)));
    expect(run()).toEqual(run());
  });

  it('ignores the day of the change', () => {
    const build = (changeDayLows: number) =>
      evaluate(offset =>
        daySamples(offset, offset === 0 ? changeDayLows : 2, 20),
      );
    expect(build(90)).toEqual(build(0));
  });

  it('drops days under 70% coverage and requires 7 days on each side', () => {
    const withGoodAfterDays = (good: number) =>
      evaluate(offset =>
        daySamples(offset, 2, 20, offset > good ? 69 : 100),
      );
    expect(withGoodAfterDays(7)).toMatchObject({
      after: {days: 7, candidateDays: 14, coveragePercent: 84.5},
      outcome: 'no-clear-difference',
    });
    expect(withGoodAfterDays(6)).toMatchObject({
      after: {days: 6},
      outcome: 'not-enough-data',
      metrics: undefined,
    });
  });

  it('does not use a day that is still in progress', () => {
    const duringSeventhDay = evaluate(
      offset => daySamples(offset, 2, 20),
      dayAt(7, 23),
    );
    expect(duringSeventhDay.after).toMatchObject({days: 6, candidateDays: 6});
    expect(duringSeventhDay.outcome).toBe('not-enough-data');
    expect(
      evaluate(offset => daySamples(offset, 2, 20), dayAt(8)).after.days,
    ).toBe(7);
  });

  it('handles missing readings', () => {
    expect(evaluate(() => [])).toMatchObject({
      before: {days: 0, coveragePercent: 0},
      outcome: 'not-enough-data',
    });
  });
});

it('selects 14 whole local days on each side without the change day', () => {
  const days = loopChangeEvaluationDays(changedAtMs, nowMs);
  expect(days.before).toHaveLength(14);
  expect(days.after).toHaveLength(14);
  expect(days.before[13]?.endMs).toBe(dayAt(0));
  expect(days.after[0]?.startMs).toBe(dayAt(1));
});

describe('describeLoopChangeContext', () => {
  const change = {id: 'a', changedAtMs};
  const describeWith = (others: readonly number[], now = nowMs) =>
    describeLoopChangeContext({
      change,
      changes: [
        change,
        ...others.map((offset, index) => ({
          id: `o${index}`,
          changedAtMs: dayAt(offset, 12),
        })),
      ],
      nowMs: now,
      historyStartMs: dayAt(-60),
    });

  it('counts changes that share comparison days, including the same day', () => {
    expect(describeWith([0, -14, 14, -15, 15]).nearbyChangeCount).toBe(3);
    expect(describeWith([]).nearbyChangeCount).toBe(0);
  });

  it('marks a change as settling for its first seven days', () => {
    const after = (days: number) =>
      describeWith([], changedAtMs + days * 24 * HOUR_MS).settling;
    expect(after(6.9)).toBe(true);
    expect(after(7)).toBe(false);
  });

  it('says when earlier changes may be missing from the loaded history', () => {
    const covers = (historyStartMs: number) =>
      describeLoopChangeContext({
        change,
        changes: [change],
        nowMs,
        historyStartMs,
      }).historyCoversWindow;
    expect(covers(dayAt(-14))).toBe(true);
    expect(covers(dayAt(-13))).toBe(false);
  });
});
