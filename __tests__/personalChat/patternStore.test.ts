import {
  patternFactText,
  type PersonalPattern,
  type PersonalPatternSet,
} from 'app/modules/personalPatterns';
import {purgeLocalAccountData} from 'app/modules/privacy/localAccountCleanup';
import {
  chatMemoryContext,
  MAX_CHAT_MEMORY_CONTEXT,
} from 'app/services/personalChat/memoryNotes';
import {buildChatFollowUp} from 'app/services/personalChat/followUp';
import {
  createPatternStore,
  decidePattern,
  patternRecordFor,
  reconcilePatterns,
  validatePatternRecords,
  type PatternRecord,
} from 'app/services/personalChat/patternStore';

const day = 86_400_000;
const now = Date.parse('2026-12-15T12:00:00Z');
const cluster = (startHour = 3, events = 7, computedAt = now) =>
  ({
    id: 'low-cluster:' + String(startHour).padStart(2, '0'),
    kind: 'low-cluster',
    n: events,
    daysCovered: 27,
    windowDays: 28,
    coveragePercent: 96.4,
    computedAt,
    numbers: {
      startHour,
      endHour: startHour + 1,
      events,
      days: events,
      totalEvents: 14,
      lowMgDl: 70,
    },
    fingerprint: `low-cluster|days=${events};endHour=${
      startHour + 1
    };events=${events};lowMgDl=70;startHour=${startHour};totalEvents=14`,
  } satisfies PersonalPattern);
const highest: PersonalPattern = {
  id: 'highest-part',
  kind: 'highest-part',
  n: 27,
  daysCovered: 27,
  windowDays: 28,
  coveragePercent: 95,
  computedAt: now,
  numbers: {startHour: 6, medianMgDl: 160},
  fingerprint: 'highest-part|medianMgDl=160;startHour=6',
};
const set = (
  patterns: readonly PersonalPattern[],
  status: PersonalPatternSet['status'] = 'ready',
): PersonalPatternSet => ({
  status,
  patterns,
  windowDays: 28,
  daysCovered: 27,
  coveragePercent: 96,
  computedAt: now,
});
const decide = (
  records: readonly PatternRecord[],
  pattern: PersonalPattern,
  state: Parameters<typeof decidePattern>[1]['state'],
  correction?: string,
) => decidePattern(records, {pattern, state, correction, now});

const scope = {productUserId: 'owner:A', workspaceId: 'patient-A'};
const key = 'shani.ai:v2:chat-patterns:owner%3AA:patient-A';
const fixture = () => {
  const rows = new Map<string, string>();
  const storage = {
    getItem: async (name: string) => rows.get(name) ?? null,
    setItem: async (name: string, data: string) => {
      rows.set(name, data);
    },
    removeItem: async (name: string) => {
      rows.delete(name);
    },
    getAllKeys: async () => [...rows.keys()],
  };
  const input = {storage, accountScope: scope, scopeId: 'scope-A'};
  return {rows, storage, input, store: createPatternStore(input)};
};

describe('pattern decisions', () => {
  it('moves between every state and keeps one record per pattern', () => {
    let records = decide([], cluster(), 'approved');
    records = decide(records, highest, 'approved');
    expect(records.map(item => item.state)).toEqual(['approved', 'approved']);
    records = decide(records, cluster(), 'notAccurate', '  I was away ');
    expect(records).toHaveLength(2);
    expect(patternRecordFor(records, cluster())).toMatchObject({
      state: 'notAccurate',
      correction: 'I was away',
    });
    records = decide(records, cluster(), 'hidden', 'ignored');
    expect(patternRecordFor(records, cluster())).not.toHaveProperty(
      'correction',
    );
    records = decide(records, cluster(), 'suggested');
    expect(patternRecordFor(records, cluster())).toBeUndefined();
    expect(records).toHaveLength(1);
  });

  it('keeps a dismissed pattern dismissed until its numbers change materially', () => {
    const records = decide([], cluster(), 'hidden');
    expect(patternRecordFor(records, cluster(3, 8))?.state).toBe('hidden');
    // Shifted by one hour, so it even has a different ID.
    expect(patternRecordFor(records, cluster(4, 7))?.state).toBe('hidden');
    expect(patternRecordFor(records, cluster(3, 13))).toBeUndefined();
    expect(decide(records, cluster(4, 7), 'approved')).toHaveLength(1);
  });

  it('updates an approval through small shifts, but ends it for different numbers', () => {
    const approved = decide([], cluster(3, 7, now - day), 'approved');
    const updated = reconcilePatterns(approved, set([cluster(3, 9)]));
    expect(updated[0]?.pattern).toEqual(cluster(3, 9));
    // Drift is measured from the numbers that were approved.
    expect(reconcilePatterns(updated, set([cluster(3, 11)]))).toEqual([]);
    expect(reconcilePatterns(updated, set([]))).toEqual([]);
    expect(reconcilePatterns(updated, set([], 'insufficient'))).toBe(updated);
    const hidden = decide([], cluster(), 'hidden');
    expect(reconcilePatterns(hidden, set([]))).toEqual(hidden);
  });

  it('rejects unsafe corrections and malformed or duplicate records', () => {
    for (const text of ['see https://example.org', 'x'.repeat(201)]) {
      expect(() => decide([], cluster(), 'notAccurate', text)).toThrow();
    }
    const [record] = decide([], cluster(), 'approved');
    for (const invalid of [
      {},
      [record, record],
      [{...record, state: 'suggested'}],
      [{...record, correction: 'only for not accurate'}],
      [{...record, decidedFingerprint: highest.fingerprint}],
      [{...record, pattern: {...cluster(), n: 'many'}}],
    ]) {
      expect(() => validatePatternRecords(invalid)).toThrow();
    }
  });
});

describe('pattern storage', () => {
  it('round-trips and serializes concurrent decisions', async () => {
    const {input, store, rows} = fixture();
    expect(await store.read()).toEqual([]);
    await Promise.all([
      store.write(current => decide(current, cluster(), 'approved')),
      createPatternStore(input).write(current =>
        decide(current, highest, 'notAccurate', 'הייתי בחופשה'),
      ),
    ]);
    const saved = await createPatternStore(input).read();
    expect(saved.map(item => item.pattern)).toEqual([highest, cluster()]);
    expect(saved[0]?.correction).toBe('הייתי בחופשה');
    expect([...rows.keys()]).toEqual([key]);
  });

  it('fails closed for another owner, scope or schema, and can still be cleared', async () => {
    const {input, store, rows} = fixture();
    await store.write(() => decide([], cluster(), 'approved'));
    const saved = JSON.parse(rows.get(key) ?? '');
    for (const change of [
      {ownerProductUserId: 'owner-B'},
      {ownerScope: 'scope-B'},
      {schemaVersion: 2},
      {records: 'broken'},
    ]) {
      rows.set(key, JSON.stringify({...saved, ...change}));
      await expect(store.read()).rejects.toThrow();
      await expect(store.write(current => current)).rejects.toThrow();
    }
    await expect(
      createPatternStore({
        ...input,
        accountScope: {...scope, workspaceId: 'patient-B'},
      }).read(),
    ).resolves.toEqual([]);
    await store.write('clear');
    expect(await store.read()).toEqual([]);
  });

  it('is removed by account deletion without touching another account', async () => {
    const {store, storage, input, rows} = fixture();
    const other = createPatternStore({
      ...input,
      accountScope: {...scope, productUserId: 'owner-B'},
    });
    await store.write(() => decide([], cluster(), 'approved'));
    await other.write(() => decide([], cluster(), 'approved'));
    // Ownership must follow from the key even when the value is corrupt.
    rows.set(key, '{');
    await purgeLocalAccountData(storage, 'owner:A', async () => undefined);
    expect(rows.has(key)).toBe(false);
    expect(await other.read()).toHaveLength(1);
    await expect(store.write(current => current)).rejects.toThrow();
  });
});

describe('patterns in the chat context', () => {
  const memory = {enabled: true, instructions: '', feedback: []};
  const context = (
    records: readonly PatternRecord[],
    input: {enabled?: boolean; instructions?: string} = {},
  ) => chatMemoryContext({...memory, ...input}, [], 'שלום', '', now, records);

  it('shares only approved, recent patterns, with their sample size and date', () => {
    const records = [
      ...decide([], cluster(), 'approved'),
      ...decide([], highest, 'notAccurate', 'private correction'),
    ];
    const text = context(records);
    expect(JSON.parse(text).patterns).toEqual([
      {
        fact: patternFactText(cluster()),
        n: 7,
        days: 27,
        computedOn: '2026-12-15',
      },
    ]);
    expect(text).not.toMatch(/private correction|fingerprint|low-cluster/);
    expect(context(decide([], cluster(), 'hidden'))).toBe('');
    expect(context(decide([], cluster(3, 7, now - 14 * day), 'approved'))).toBe(
      '',
    );
    expect(context(records, {enabled: false})).toBe('');
  });

  it('stays within the limits by leaving out whole patterns', () => {
    const records = Array.from({length: 9}, (_, i) => cluster(2 * i)).flatMap(
      pattern => decide([], pattern, 'approved'),
    );
    expect(JSON.parse(context(records)).patterns).toHaveLength(6);
    const long = context(records, {
      instructions: 'x'.repeat(MAX_CHAT_MEMORY_CONTEXT - 700),
    });
    expect(long.length).toBeLessThanOrEqual(MAX_CHAT_MEMORY_CONTEXT);
    const {patterns} = JSON.parse(long);
    expect(patterns.length).toBeGreaterThan(0);
    expect(patterns.length).toBeLessThan(6);
  });

  it('is not mistaken for the person already answering a follow-up question', () => {
    const input = {
      startDate: '2026-12-08',
      endDate: '2026-12-14',
      hours: '00:00–06:00',
      hasPriorLog: true,
    };
    const userContext = context([
      ...decide([], cluster(), 'approved'),
      ...decide([], highest, 'approved'),
    ]);
    expect(buildChatFollowUp({...input, userContext})).toEqual(
      buildChatFollowUp({...input, userContext: ''}),
    );
  });
});
