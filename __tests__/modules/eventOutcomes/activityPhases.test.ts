import {
  buildActivityPhaseOutcome,
  buildActivityRepeatedObservation,
  type ActivityPhaseSubject,
} from 'app/modules/eventOutcomes';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const start = 1_700_000_000_000;
const end = start + HOUR;

const subject: ActivityPhaseSubject = {
  id: 'run',
  category: 'running',
  startedAtMs: start,
  endedAtMs: end,
};

const series = (
  value: (timestampMs: number) => number,
  fromMs = start - 30 * MIN,
  toMs = end + 12 * HOUR,
) => {
  const samples = [];
  for (let timestampMs = fromMs; timestampMs <= toMs; timestampMs += 5 * MIN) {
    samples.push({timestampMs, valueMgDl: value(timestampMs)});
  }
  return samples;
};

const build = (
  overrides: Partial<Parameters<typeof buildActivityPhaseOutcome>[0]> = {},
) =>
  buildActivityPhaseOutcome({
    subject,
    glucoseSamples: series(() => 120),
    expectedSampleIntervalMs: 5 * MIN,
    nowMs: end + 12 * HOUR,
    ...overrides,
  });

describe('buildActivityPhaseOutcome', () => {
  it('finds a late dip eight hours after the end', () => {
    const dip = end + 8 * HOUR;
    const outcome = build({
      glucoseSamples: series(t =>
        t === dip ? 50 : t > dip && t <= dip + 15 * MIN ? 65 : 120,
      ),
    });
    expect(outcome.late).toMatchObject({
      status: 'available',
      lowestMgDl: 50,
      lowestTimestampMs: dip,
      minutesBelow70: 20,
      minutesBelow54: 5,
      changeFromBaselineMgDl: 0,
      coveragePercent: 100,
    });
    expect(outcome.after).toMatchObject({lowestMgDl: 120, minutesBelow70: 0});
  });

  it('keeps the end reading in the during phase and ignores the 2–6 hour gap', () => {
    const outcome = build({
      glucoseSamples: series(t =>
        t < start ? 150 : t === end ? 60 : t === end + 4 * HOUR ? 40 : 100,
      ),
    });
    expect(outcome.during).toMatchObject({lowestMgDl: 60, minutesBelow70: 5});
    expect(outcome.during).toMatchObject({changeFromBaselineMgDl: -90});
    expect(outcome.after).toMatchObject({lowestMgDl: 100});
    expect(outcome.late).toMatchObject({lowestMgDl: 100});
  });

  it('applies the gap gate and the coverage gate per phase', () => {
    const gap = build({
      glucoseSamples: series(() => 120).filter(
        ({timestampMs: t}) =>
          t <= end + 7 * HOUR || t >= end + 7 * HOUR + 20 * MIN,
      ),
    });
    expect(gap.late?.status).toBe('unavailable');
    expect(gap.after?.status).toBe('available');

    // Every other reading: no gap over 15 minutes, but only half the coverage.
    const sparse = build({
      glucoseSamples: series(() => 120).filter((_, index) => index % 2 === 0),
    });
    expect(sparse.late).toMatchObject({
      status: 'unavailable',
      coveragePercent: 50,
    });
  });

  it('does not count duplicate uploads twice', () => {
    const samples = series(t => (t > end + 8 * HOUR ? 65 : 120));
    const outcome = build({
      glucoseSamples: samples.flatMap(sample => [
        sample,
        {...sample, timestampMs: sample.timestampMs + 1_000},
      ]),
    });
    expect(outcome.late).toMatchObject({minutesBelow70: 240});
  });

  it('keeps the late phase pending until it has fully elapsed', () => {
    const outcome = build({nowMs: end + 12 * HOUR - 1});
    expect(outcome.late).toMatchObject({
      status: 'not_yet',
      endMs: end + 12 * HOUR,
    });
    expect(outcome.after?.status).toBe('available');
  });

  it('gives an Ongoing Activity only a during-so-far phase', () => {
    const outcome = build({
      subject: {id: 'run', category: 'running', startedAtMs: start},
      nowMs: start + 20 * MIN,
    });
    expect(outcome.ongoing).toBe(true);
    expect(outcome.during).toMatchObject({
      status: 'available',
      endMs: start + 20 * MIN,
    });
    expect(outcome.after).toBeUndefined();
    expect(outcome.late).toBeUndefined();
  });

  it('reads start facts within ten minutes, otherwise leaves them unknown', () => {
    const near = build({
      activeLoadSamples: [
        {timestampMs: start - 9 * MIN, iobUnits: 2},
        {timestampMs: start - MIN},
        {timestampMs: start + 4 * MIN, iobUnits: -0.2},
      ],
    });
    expect(near).toMatchObject({startIobUnits: -0.2, startMgDl: 120});
    expect(
      build({
        activeLoadSamples: [{timestampMs: start - 11 * MIN, iobUnits: 2}],
        glucoseSamples: [],
      }),
    ).toMatchObject({startIobUnits: null, startMgDl: null, baselineMgDl: null});
  });
});

describe('buildActivityRepeatedObservation', () => {
  const session = (
    index: number,
    change: number,
    options: {gappy?: boolean; food?: boolean; lateLow?: boolean} = {},
  ) => {
    const offset = -(index + 1) * 7 * DAY;
    return build({
      subject: {
        ...subject,
        id: `run-${index}`,
        startedAtMs: start + offset,
        endedAtMs: end + offset,
      },
      nowMs: start,
      glucoseSamples: series(t =>
        t <= start
          ? 150
          : t <= end
            ? 150 + change
            : options.lateLow && t === end + 8 * HOUR
              ? 62
              : 120,
      )
        .filter(({timestampMs: t}) => !options.gappy || t < start || t > end)
        .map(sample => ({
          ...sample,
          timestampMs: sample.timestampMs + offset,
        })),
      contextEvents: [
        {
          id: 'auto-basal',
          kind: 'treatment',
          timestampMs: start + offset + MIN,
        },
        ...(options.food
          ? [
              {
                id: 'food',
                kind: 'carbohydrate' as const,
                timestampMs: start + offset + MIN,
              },
            ]
          : []),
      ],
    });
  };
  const five = [
    session(0, -20, {lateLow: true}),
    session(1, -60),
    session(2, -30, {lateLow: true}),
    session(3, -90, {gappy: true}),
    session(4, -80, {food: true}),
  ];

  it('uses three of five sessions for the change and counts lows separately', () => {
    const observation = buildActivityRepeatedObservation({
      group: {category: 'running'},
      outcomes: five,
      beforeMs: start,
    });
    expect(observation).toMatchObject({
      sessionCount: 5,
      overlapExcludedCount: 1,
      spanDays: 29,
      duringChange: {
        status: 'available',
        sampleSize: 3,
        medianMgDl: -30,
        minimumMgDl: -60,
        maximumMgDl: -20,
      },
      lows: {
        during: {status: 'available', sampleSize: 4, sessionsBelow70: 0},
        late: {status: 'available', sampleSize: 5, sessionsBelow70: 2},
      },
    });
  });

  it('reports the count when there are fewer than three sessions', () => {
    const observation = buildActivityRepeatedObservation({
      group: {category: 'running'},
      outcomes: five.slice(0, 2),
      beforeMs: start,
    });
    expect(observation.duringChange).toEqual({
      status: 'not_enough',
      sampleSize: 2,
    });
    expect(observation.lows.late).toEqual({
      status: 'not_enough',
      sampleSize: 2,
    });
  });

  it('ignores other categories and sessions outside 60 days', () => {
    expect(
      buildActivityRepeatedObservation({
        group: {category: 'walking'},
        outcomes: five,
        beforeMs: start,
      }).sessionCount,
    ).toBe(0);
    expect(
      buildActivityRepeatedObservation({
        group: {category: 'running'},
        outcomes: five,
        beforeMs: start + 50 * DAY,
      }).sessionCount,
    ).toBe(1);
  });
});
