import type {DayGraphDataSource} from '../src/modules/dayGraph';
import type {
  ActivitiesWorkspace,
  ActivitySnapshot,
} from '../src/modules/journal';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const previewNow = new Date(2026, 8, 8, 18, 30).getTime();

export type PreviewScenario =
  'late-low' | 'pending' | 'ongoing' | 'gaps' | 'few';

const SESSIONS = [
  {daysAgo: 1, drop: 62, lateLow: 52},
  {daysAgo: 5, drop: 48, lateLow: 64},
  {daysAgo: 12, drop: 35, lateLow: 96},
  {daysAgo: 19, drop: 71, lateLow: 104},
  {daysAgo: 27, drop: 90, lateLow: 61},
  {daysAgo: 40, drop: 22, lateLow: 99},
] as const;

/** Synthetic runs only. No value here comes from a person. */
export const createPreviewFixture = (scenario: PreviewScenario) => {
  const chosen = scenario === 'few' ? SESSIONS.slice(0, 3) : SESSIONS;
  const runs = chosen.map((session, index) => {
    const recent = index === 0;
    const startedAt =
      recent && scenario === 'pending'
        ? previewNow - 5 * HOUR
        : recent && scenario === 'ongoing'
          ? previewNow - 25 * MIN
          : previewNow - session.daysAgo * DAY - HOUR;
    const endedAt =
      recent && scenario === 'ongoing' ? undefined : startedAt + 45 * MIN;
    return {...session, id: `run-${index}`, startedAt, endedAt};
  });
  const entries = runs.map(
    run =>
      ({
        id: run.id,
        category: 'running',
        startedAt: run.startedAt,
        ...(run.endedAt === undefined ? {} : {endedAt: run.endedAt}),
        intensity: 'medium',
        tags: [],
        externalLinks: [],
        lifecycle: {kind: 'active'},
        syncState: {kind: 'local_only'},
        revision: 1,
        conflicts: [],
      }) as unknown as ActivitySnapshot,
  );
  const page = {items: entries};
  const activities = {
    subscribe: () => () => undefined,
    getSnapshot: (id: string) => entries.find(entry => entry.id === id),
    getListSnapshot: () => page,
    inspectConflicts: async () => ({ok: true, value: []}),
  } as unknown as ActivitiesWorkspace;

  const glucoseAt = (timestampMs: number): number => {
    const run = runs.find(
      ({startedAt}) =>
        timestampMs >= startedAt - HOUR && timestampMs < startedAt + 14 * HOUR,
    );
    const wave = 6 * Math.sin(timestampMs / (23 * MIN));
    if (!run) {
      return Math.round(134 + wave);
    }
    const end = run.startedAt + 45 * MIN;
    const during = Math.min(
      1,
      Math.max(0, (timestampMs - run.startedAt) / (45 * MIN)),
    );
    const recovery = Math.min(1, Math.max(0, (timestampMs - end) / (3 * HOUR)));
    const base = 156 - run.drop * during + (run.drop - 24) * recovery;
    const distance = Math.abs(timestampMs - (end + 8 * HOUR)) / HOUR;
    const dip = Math.max(0, 1 - distance / 1.5);
    return Math.round(base * (1 - dip) + run.lateLow * dip + wave * (1 - dip));
  };

  const dataSource: DayGraphDataSource = {
    async loadDayGraph(period) {
      const samples = [];
      const first = Math.ceil(period.dayStartMs / (5 * MIN)) * 5 * MIN;
      const until = Math.min(period.dayEndMs, previewNow + 1);
      for (let t = first; t < until; t += 5 * MIN) {
        const run = runs[0]!;
        const afterEndMs = t - (run.startedAt + 45 * MIN);
        if (
          scenario === 'gaps' &&
          afterEndMs > 7 * HOUR &&
          afterEndMs < 9.5 * HOUR
        ) {
          continue;
        }
        samples.push({
          identity: {sourceId: 'preview', recordId: String(t)},
          timestampMs: t,
          valueMgDl: glucoseAt(t),
          direction: 'FortyFiveDown',
        });
      }
      const meal = runs[3];
      return {
        glucoseSamples: samples,
        activeLoadSamples: samples.map(({timestampMs}) => ({
          timestampMs,
          iobUnits: 1.4,
        })),
        timelineItems:
          meal &&
          meal.startedAt >= period.dayStartMs &&
          meal.startedAt < period.dayEndMs
            ? [
                {
                  kind: 'external-carb',
                  identity: {sourceId: 'preview', recordId: 'carbs'},
                  sourceLabel: 'Nightscout',
                  timestampMs: meal.startedAt + 20 * MIN,
                  title: 'Carbs',
                  carbohydratesGrams: 15,
                },
              ]
            : [],
        freshness: {kind: 'fresh', fetchedAtMs: previewNow},
      };
    },
  };
  return {activities, dataSource, entries};
};
