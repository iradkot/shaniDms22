import {
  buildLowContexts,
  summarizeLowContexts,
  type HypoInvestigationEvent,
  type LowContext,
  type LowContextFact,
  type LowContextRecords,
} from 'app/modules/hypoInvestigation';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const minuteOfDay = (time: number) => Math.floor((time % DAY) / MIN);

const low = (startMs: number): HypoInvestigationEvent => ({
  id: `hypo:${startMs}`,
  startMs,
  nadirTimestampMs: startMs + 10 * MIN,
  endMs: startMs + 20 * MIN,
  nadirMgDl: 60,
  sampleCount: 5,
  observedSpanMinutes: 20,
  severity: 'low',
});
const START = 5 * DAY + 15 * HOUR;
const NIGHT = 5 * DAY + 5 * HOUR;

const records = (over: Partial<LowContextRecords> = {}): LowContextRecords => ({
  coverage: [{startMs: 0, endMs: 10 * DAY, treatmentsAvailable: true}],
  boluses: [],
  insulinRecordTimesMs: [START - 12 * HOUR, NIGHT - 12 * HOUR],
  carbTimesMs: [],
  activityEndTimesMs: [],
  ...over,
});
const context = (
  over: Partial<LowContextRecords> = {},
  startMs = START,
  after: readonly number[] = Array(24).fill(110),
): LowContext =>
  buildLowContexts({
    events: [low(startMs)],
    samples: after.map((valueMgDl, index) => ({
      timestampMs: startMs + 20 * MIN + (index + 1) * 5 * MIN,
      valueMgDl,
    })),
    records: records(over),
    highThresholdMgDl: 180,
    expectedSampleIntervalMs: 5 * MIN,
    minuteOfDay,
  })[0]!;
const bolus = (minutesBefore: number, units = 2) => ({
  timestampMs: START + 10 * MIN - minutesBefore * MIN,
  units,
});

describe('buildLowContexts', () => {
  it('attaches no label when complete records show nothing nearby', () => {
    expect(context().labels).toEqual([]);
    expect(context().checked).toHaveLength(5);
  });

  it('labels a bolus of 1 U or more up to 3 hours before the lowest point', () => {
    expect(context({boluses: [bolus(180)]}).labels).toEqual(['bolus-before']);
    expect(context({boluses: [bolus(181)]}).labels).toEqual([]);
    expect(context({boluses: [bolus(60, 0.9)]}).labels).toEqual([]);
    expect(context({boluses: [bolus(-5)]}).labels).toEqual([]);
  });

  it('labels stacked boluses and ignores automatic micro-boluses', () => {
    expect(context({boluses: [bolus(150), bolus(40, 1)]}).labels).toEqual([
      'bolus-before',
      'stacked-boluses',
    ]);
    expect(
      context({boluses: [bolus(150), bolus(40, 0.2), bolus(35, 0.2)]}).labels,
    ).toEqual(['bolus-before']);
  });

  it('labels an activity that ended within 6 hours before', () => {
    expect(context({activityEndTimesMs: [START - 5 * HOUR]}).labels).toEqual([
      'after-activity',
    ]);
    expect(context({activityEndTimesMs: [START - 7 * HOUR]}).labels).toEqual(
      [],
    );
    expect(context({activityEndTimesMs: [START + HOUR]}).labels).toEqual([]);
  });

  it('labels an overnight low without recent bolus or carbs', () => {
    const label = 'overnight-no-recent-treatment';
    expect(context({}, NIGHT).labels).toEqual([label]);
    expect(context({carbTimesMs: [NIGHT - HOUR]}, NIGHT).labels).toEqual([]);
    expect(
      context({boluses: [{timestampMs: NIGHT - HOUR, units: 0.3}]}, NIGHT)
        .labels,
    ).toEqual([]);
    // Carbs taken for the low itself do not hide the pattern.
    expect(context({carbTimesMs: [NIGHT + 5 * MIN]}, NIGHT).labels).toEqual([
      label,
    ]);
    expect(context({}, 5 * DAY + 6 * HOUR).labels).toEqual([]);
  });

  it('labels a high within 2 hours after, only with enough readings', () => {
    const high = [...Array(23).fill(120), 181];
    expect(context({}, START, high).labels).toEqual(['rebound-high-after']);
    const sparse = context({}, START, [200, 200]);
    expect(sparse.labels).toEqual([]);
    expect(sparse.checked).not.toContain('rebound-high-after');
  });

  it.each([
    ['nothing was loaded', {coverage: []}],
    [
      'the treatment read failed',
      {coverage: [{startMs: 0, endMs: 10 * DAY, treatmentsAvailable: false}]},
    ],
    ['no insulin was logged in the day before', {insulinRecordTimesMs: []}],
    [
      'logging began only after the low',
      {insulinRecordTimesMs: [NIGHT + HOUR]},
    ],
    [
      'part of the time before the low is missing',
      {
        coverage: [
          {startMs: 0, endMs: NIGHT - 2 * HOUR, treatmentsAvailable: true},
          {startMs: NIGHT - HOUR, endMs: 10 * DAY, treatmentsAvailable: true},
        ],
      },
    ],
  ])('returns unknown, never "no bolus", when %s', (_, over) => {
    const result = context(over, NIGHT);
    expect(result.labels).toEqual(['unknown']);
    expect(result.checked).not.toContain('bolus-before');
    expect(result.checked).not.toContain('overnight-no-recent-treatment');
  });
});

describe('summarizeLowContexts', () => {
  const FACTS: readonly LowContextFact[] = [
    'bolus-before',
    'stacked-boluses',
    'after-activity',
    'overnight-no-recent-treatment',
    'rebound-high-after',
  ];
  const item = (
    index: number,
    labels: LowContext['labels'],
    block: LowContext['block'] = 'afternoon',
  ): LowContext => ({
    eventId: String(index),
    startMs: index * DAY,
    startMinute: 0,
    block,
    labels,
    checked: labels.includes('unknown') ? ['rebound-high-after'] : FACTS,
  });

  it('ranks what recurs, with honest denominators and time blocks', () => {
    const summary = summarizeLowContexts([
      item(1, ['bolus-before', 'rebound-high-after']),
      item(2, ['bolus-before', 'rebound-high-after']),
      item(
        3,
        ['bolus-before', 'stacked-boluses', 'rebound-high-after'],
        'morning',
      ),
      item(4, ['rebound-high-after', 'unknown'], 'night'),
      item(5, ['stacked-boluses', 'after-activity'], 'evening'),
    ]);
    expect(summary).toMatchObject({
      status: 'ready',
      lowCount: 5,
      unknownCount: 1,
      byBlock: {night: 1, morning: 1, afternoon: 2, evening: 1},
    });
    expect(
      summary.top.map(p => [p.fact, p.count, p.checkedCount, p.dominantBlock]),
    ).toEqual([
      ['rebound-high-after', 4, 5, undefined],
      ['bolus-before', 3, 4, 'afternoon'],
      ['stacked-boluses', 2, 4, undefined],
    ]);
  });

  it('does not present something seen once as recurring', () => {
    const summary = summarizeLowContexts([
      item(1, ['after-activity']),
      item(2, []),
      item(3, []),
    ]);
    expect(summary.status).toBe('ready');
    expect(summary.top).toEqual([]);
  });

  it('limits the count to the 14 or 30 days asked for', () => {
    const contexts = [1, 5, 18, 20, 29].map(day => item(day, ['bolus-before']));
    const last = (days: number) =>
      summarizeLowContexts(contexts, {
        startMs: (30 - days) * DAY,
        endMs: 30 * DAY,
      }).lowCount;
    expect([last(14), last(30)]).toEqual([3, 5]);
  });

  it('returns not-enough-data below 3 lows', () => {
    expect(
      summarizeLowContexts([
        item(1, ['bolus-before']),
        item(2, ['bolus-before']),
      ]),
    ).toMatchObject({status: 'not-enough-data', lowCount: 2, top: []});
  });
});
