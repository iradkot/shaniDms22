import type {DayGraphDataSource, DayGraphPeriod} from 'app/modules/dayGraph';
import type {ActivitySnapshot} from 'app/modules/journal';
import {
  loadActivityPhaseOutcome,
  loadCurrentGlucose,
  loadSimilarActivitySessions,
} from 'app/product/eventOutcomes/activityPhaseRuntime';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = 1_700_000_000_000;

const createSource = (
  fail: (period: DayGraphPeriod) => boolean = () => false,
) => {
  const periods: DayGraphPeriod[] = [];
  const dataSource: DayGraphDataSource = {
    async loadDayGraph(period) {
      periods.push(period);
      if (fail(period)) {
        throw new Error('offline');
      }
      const glucoseSamples = [];
      for (let t = period.dayStartMs; t < period.dayEndMs; t += 5 * MIN) {
        glucoseSamples.push({
          identity: {sourceId: 'ns', recordId: String(t)},
          timestampMs: t,
          valueMgDl: 110,
          direction: 'Flat',
        });
      }
      return {
        glucoseSamples,
        activeLoadSamples: [{timestampMs: period.dayStartMs, iobUnits: 1}],
        timelineItems: [
          {
            kind: 'journal-activity' as const,
            identity: {sourceId: 'journal', recordId: 'self'},
            sourceLabel: 'Journal',
            timestampMs: period.dayStartMs + 30 * MIN,
            title: 'Run',
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: now},
      };
    },
  };
  return {dataSource, periods};
};

const activity = (
  id: string,
  daysAgo: number,
  overrides: Record<string, unknown> = {},
) => {
  const startedAt = now - daysAgo * DAY;
  return {
    id,
    category: 'running',
    startedAt,
    endedAt: startedAt + 40 * MIN,
    lifecycle: {kind: 'active'},
    ...overrides,
  } as unknown as ActivitySnapshot;
};

const load = (items: readonly ActivitySnapshot[], source = createSource()) =>
  loadSimilarActivitySessions({
    dataSource: source.dataSource,
    activities: {getListSnapshot: () => ({items})},
    group: {category: 'running'},
    beforeMs: now,
    nowMs: now,
    excludeId: 'self',
  });

describe('activity phase runtime', () => {
  it('reads from 30 minutes before start to 12 hours after the end', async () => {
    const {dataSource, periods} = createSource();
    const start = now - 2 * DAY;
    const outcome = await loadActivityPhaseOutcome({
      dataSource,
      nowMs: now,
      subject: {
        id: 'self',
        category: 'running',
        startedAtMs: start,
        endedAtMs: start + HOUR,
      },
    });
    expect(periods).toEqual([
      {dayStartMs: start - 30 * MIN, dayEndMs: start + 13 * HOUR + 1},
    ]);
    // The activity's own timeline item is not Overlapping Context.
    expect(outcome.overlapDuringCount).toBe(0);
    expect(outcome.late?.status).toBe('available');
  });

  it('keeps only completed, active entries of the same category', async () => {
    const {sessions, matchingCount} = await load([
      activity('older', 9),
      activity('newer', 3),
      activity('self', 2),
      activity('walk', 4, {category: 'walking'}),
      activity('trashed', 4, {lifecycle: {kind: 'trashed'}}),
      activity('open', 4, {endedAt: undefined}),
      activity('forgotten', 8, {endedAt: now}),
    ]);
    expect(matchingCount).toBe(2);
    expect(sessions.map(session => session.subject.id)).toEqual([
      'newer',
      'older',
    ]);
  });

  it('reads at most eight sessions and still reports the full count', async () => {
    const source = createSource();
    const result = await load(
      Array.from({length: 11}, (_, index) => activity(`r${index}`, index + 1)),
      source,
    );
    expect(source.periods.length).toBe(8);
    expect(result.matchingCount).toBe(11);
    expect(result.sessions.length).toBe(8);
  });

  it('reports a session that failed to load', async () => {
    const failing = now - 5 * DAY - 30 * MIN;
    const result = await load(
      [activity('a', 3), activity('b', 5), activity('c', 7)],
      createSource(({dayStartMs}) => dayStartMs === failing),
    );
    expect(result.failedCount).toBe(1);
    expect(result.sessions.length).toBe(2);
    expect(result.observation.lows.during).toEqual({
      status: 'not_enough',
      sampleSize: 2,
    });
  });

  it('returns the newest current reading with its recorded trend', async () => {
    const reading = await loadCurrentGlucose({
      dataSource: createSource().dataSource,
      nowMs: now,
    });
    expect(reading).toEqual({
      valueMgDl: 110,
      timestampMs: now,
      direction: 'Flat',
      iobUnits: 1,
    });
  });
});
