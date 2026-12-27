import {formatISO} from 'date-fns';
import {
  clearNightscoutInstance,
  configureNightscoutInstance,
  nightscoutInstance,
} from '../../src/api/shaniNightscoutInstances';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from '../../src/modules/workspaces';
import {createNativeChatInsights} from '../../src/platform/native/ai/nativeChatInsights';
import {
  createChatProfileInsight,
  decodeChatProfile,
  type ChatProfile,
} from '../../src/services/personalChat/profile';

const day = 86_400_000;
const now = Date.parse('2026-12-14T19:12:00Z');
const since = now - 8 * day;
const signal = new AbortController().signal;
const entry = (time: string, value: number | string) => ({time, value});
const raw = (at: number, extra: Record<string, unknown> = {}) => ({
  _id: 'private',
  enteredBy: 'private',
  defaultProfile: 'private',
  startDate: new Date(at).toISOString(),
  loopSettings: {deviceToken: 'private', scheduleOverride: {note: 'private'}},
  store: {
    private: {
      timezone: 'Asia/Jerusalem',
      units: 'mg/dL',
      basal: [entry('00:00', 0), entry('08:00', 0.85)],
      carbratio: [entry('00:00', '12.5'), entry('18:00', 10)],
      sens: [{timeAsSeconds: 0, value: 45}],
      target_low: [entry('00:00', 90)],
      target_high: [entry('00:00', 105)],
      dia: 6,
      ...extra,
    },
    other: {carbratio: [entry('00:00', 999)]},
  },
});
const profile = (at: number, extra: Record<string, unknown> = {}) =>
  decodeChatProfile(raw(at, extra))!;
const read = (rows: ChatProfile[]) =>
  createChatProfileInsight({
    now: () => now,
    assertCurrentSource: () => {},
    readProfiles: async () => rows,
  }).read('profile', 7, signal);

it('projects only dated default-profile facts and resolves shifted breakpoints by effective clock time', async () => {
  const change = now - day;
  const updated = profile(change, {
    carbratio: [entry('19:30', 10), entry('00:00', 12.5)],
    basal: [entry('00:00', 0), entry('08:00', 0.95)],
  });
  const result = await read([updated, profile(since), updated]);
  expect(result).toMatchObject({
    baselineEffectiveFrom: formatISO(since),
    latest: {
      effectiveFrom: formatISO(change),
      timeZone: 'Asia/Jerusalem',
      units: {
        carbRatio: 'g/U',
        basal: 'U/h',
        isf: 'mg/dL/U',
        targetLow: 'mg/dL',
      },
      diaHours: 6,
      overrideRecorded: true,
      schedules: {
        carbRatio: [
          {from: '00:00', value: 12.5},
          {from: '19:30', value: 10},
        ],
      },
    },
    comparisonIncomplete: false,
    changesTruncated: false,
    changes: [
      {
        effectiveFrom: formatISO(change),
        field: 'carbRatio',
        from: '18:00',
        until: '19:30',
        previous: 10,
        recorded: 12.5,
        delta: 2.5,
        unit: 'g/U',
      },
      {
        effectiveFrom: formatISO(change),
        field: 'basal',
        from: '08:00',
        until: '24:00',
        previous: 0.85,
        recorded: 0.95,
        delta: 0.1,
        unit: 'U/h',
      },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/private|deviceToken|999/);
});

it('rejects ambiguous or future records, including conflicting same-time uploads', async () => {
  expect(
    decodeChatProfile({...raw(now), startDate: '2026-02-31T10:00:00Z'}),
  ).toBeNull();
  expect(
    decodeChatProfile({...raw(now), defaultProfile: 'missing'}),
  ).toBeNull();
  await expect(read([profile(now), profile(now, {dia: 5})])).rejects.toThrow();
  await expect(read([profile(now + 1)])).rejects.toThrow();
  await expect(read([])).rejects.toThrow();
});

it('omits invalid schedules without assuming values or exposing untrusted units and zone strings', async () => {
  const one = profile(now, {
    timezone: 'private',
    units: 'private',
    basal: [entry('00:00', 0.5), entry('00:00', 0.2)],
    carbratio: [entry('00:00', 11)],
  });
  expect(one.schedules).toEqual({carbRatio: [{from: '00:00', value: 11}]});
  expect(JSON.stringify(one)).not.toContain('private');
  const both = await read([profile(since), one]);
  expect(both.comparisonIncomplete).toBe(true);
  expect(both.changes).toEqual([]);
  const bad = profile(now, {
    basal: [{...entry('00:00', 1), timeAsSeconds: 120}],
    carbratio: [entry('01:00', 12)],
    sens: [entry('00:00', 0)],
    target_low: [entry('00:00', 'private')],
  });
  expect(Object.keys(bad.schedules)).toEqual(['targetHigh']);
});

it('does not compare numbers across incompatible units or zones', async () => {
  const second = profile(now, {
    units: 'mmol/L',
    sens: [entry('00:00', 2.5)],
    target_low: [entry('00:00', 5)],
    target_high: [entry('00:00', 6)],
  });
  const mixed = await read([profile(since), second]);
  expect(mixed.latest.units.isf).toBe('mmol/L/U');
  expect(mixed.changes).toEqual([]);
  expect(mixed.comparisonIncomplete).toBe(true);
  const moved = await read([
    profile(since),
    profile(now, {timezone: 'UTC', basal: [entry('00:00', 0.1)]}),
  ]);
  expect(moved.comparisonIncomplete).toBe(true);
  expect(moved.changes).toEqual([]);
});

it('bounds change reports in newest-first order and signals truncation', async () => {
  const result = await read([
    profile(since),
    ...Array.from({length: 45}, (_, i) =>
      profile(now - (44 - i) * 60000, {sens: [entry('00:00', 50 + i)]}),
    ),
  ]);
  expect(result.changesTruncated).toBe(true);
  expect(result.changes).toHaveLength(40);
  expect(result.changes[0]).toMatchObject({
    effectiveFrom: formatISO(now),
    field: 'isf',
    recorded: 94,
  });
});

it('keeps a latest-only fallback separate from history and blocks invalid or cancelled reads', async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValue([profile(now - day)]);
  const insight = createChatProfileInsight({
    now: () => now,
    readProfiles: load,
    assertCurrentSource: () => {},
  });
  await expect(insight.read('profile', 31, signal)).rejects.toThrow();
  await expect(insight.read('settings', 7, signal)).rejects.toThrow();
  expect(load).not.toHaveBeenCalled();
  await expect(insight.read('profile', 7, signal)).resolves.toMatchObject({
    comparisonIncomplete: true,
    baselineEffectiveFrom: null,
    changes: [],
    latest: {effectiveFrom: formatISO(now - day)},
  });
  expect(load.mock.calls).toEqual([
    [now - 7 * day, now, signal],
    [now, now, signal],
  ]);
  const abort = new AbortController();
  const pending = insight.read('profile', 7, abort.signal);
  abort.abort();
  await expect(pending).rejects.toMatchObject({name: 'AbortError'});
});

it('recovers only a verified snapshot after a failed range and rejects an ambiguous snapshot', async () => {
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error('range failed'))
    .mockResolvedValueOnce([profile(now - day)])
    .mockRejectedValueOnce(new Error('range failed'))
    .mockResolvedValueOnce([profile(now), profile(now, {dia: 4})]);
  const insight = createChatProfileInsight({
    now: () => now,
    readProfiles: load,
    assertCurrentSource: () => {},
  });
  const result = await insight.read('profile', 15, signal);
  expect(load.mock.calls).toEqual([
    [now - 15 * day, now, signal],
    [now, now, signal],
  ]);
  expect(result).toMatchObject({
    latestOnly: true,
    comparisonIncomplete: true,
    baselineEffectiveFrom: null,
    changes: [],
    latest: {effectiveFrom: formatISO(now - day)},
  });
  expect(JSON.stringify(result)).not.toContain('range failed');
  await expect(insight.read('profile', 15, signal)).rejects.toThrow();
  expect(load).toHaveBeenCalledTimes(4);
});

it('does not retry a failed profile read across cancellation or a source change', async () => {
  const abort = new AbortController();
  let current = true;
  const load = jest
    .fn()
    .mockImplementationOnce(async () => {
      abort.abort();
      throw new Error('read failed');
    })
    .mockImplementationOnce(async () => {
      current = false;
      throw new Error('read failed');
    });
  const insight = createChatProfileInsight({
    now: () => now,
    readProfiles: load,
    assertCurrentSource: () => {
      if (!current) {
        throw new Error('source changed');
      }
    },
  });
  await expect(insight.read('profile', 7, abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  await expect(insight.read('profile', 7, signal)).rejects.toThrow(
    'source changed',
  );
  expect(load).toHaveBeenCalledTimes(2);
});

it('uses the active native account and the same read-only history transport as Daily Overview', async () => {
  const baseUrl = 'https://chat-profile.example';
  const ownerUserId = 'chat-test';
  const identity = deriveWorkspaceIdentity(
    {firebaseUserId: ownerUserId, nightscoutBaseUrl: baseUrl},
    sha1WorkspaceIdentityDigest,
  );
  if (!identity.ok) {
    throw new Error('Invalid fixture');
  }
  const original = nightscoutInstance.defaults.adapter;
  configureNightscoutInstance({baseUrl, ownerUserId});
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const methods: string[] = [];
  try {
    nightscoutInstance.defaults.adapter = async config => {
      methods.push(config.method + ' ' + config.url?.split('?')[0]);
      const data = config.url?.includes('[$gte]')
        ? [raw(now - day, {dia: 4})]
        : config.url?.includes(new Date(now).toISOString())
        ? [raw(now - day, {dia: 4}), raw(since)]
        : [raw(since)];
      return {status: 200, statusText: 'OK', headers: {}, config, data};
    };
    const insights = createNativeChatInsights(identity.value.scope, () => {});
    await expect(insights.read('profile', 7, signal)).resolves.toMatchObject({
      latest: {diaHours: 4},
      changes: [{field: 'diaHours', previous: 6, recorded: 4}],
    });
    configureNightscoutInstance({baseUrl, ownerUserId: 'other'});
    await expect(insights.read('profile', 7, signal)).rejects.toThrow(
      'workspace',
    );
    expect(methods).toEqual(Array(3).fill('get /api/v1/profiles'));
  } finally {
    jest.restoreAllMocks();
    clearNightscoutInstance();
    if (original === undefined) {
      delete nightscoutInstance.defaults.adapter;
    } else {
      nightscoutInstance.defaults.adapter = original;
    }
  }
});
