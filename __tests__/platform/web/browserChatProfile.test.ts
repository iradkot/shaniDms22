import {
  BrowserNightscoutClient,
  createBrowserAiEvidenceProvider,
  WebApiError,
} from '../../../src/platform/web';

const day = 86_400_000;
const now = Date.parse('2026-12-14T18:00:00Z');
const profile = (at: number, ratio: number) => ({
  _id: 'private-id',
  startDate: new Date(at).toISOString(),
  defaultProfile: 'private-name',
  units: 'mg/dL',
  store: {
    'private-name': {
      timezone: 'UTC',
      dia: 6,
      basal: [{time: '00:00', value: 1}],
      carbratio: [{time: '00:00', value: ratio}],
      sens: [{time: '00:00', value: 45}],
      target_low: [{time: '00:00', value: 90}],
      target_high: [{time: '00:00', value: 105}],
    },
  },
  loopSettings: {deviceToken: 'private-token'},
});
const response = {
  version: 1,
  data: [profile(now - 8 * day, 12), profile(now - day, 10)],
};

function fixture() {
  const storage = {
    getItem: jest.fn(),
    setItem: jest.fn(),
    getAllKeys: jest.fn(),
    removeItem: jest.fn(),
  };
  const requestJson = jest.fn().mockResolvedValue(response);
  const onRebootstrapRequired = jest.fn();
  const client = new BrowserNightscoutClient({
    api: {requestJson},
    storage,
    sourceId: 'source-1',
    workspaceId: 'workspace-1',
    onRebootstrapRequired,
    now: () => now,
  });
  const provider = createBrowserAiEvidenceProvider({
    client,
    sourceId: 'source-1',
    now: () => now,
  });
  const {signal} = new AbortController();
  const read = () => provider.chatInsights!.read('profile', 7, signal);
  return {client, requestJson, onRebootstrapRequired, read, signal, storage};
}

it('reads the full profile range in the active workspace without retaining chat schedules or using a stale copy', async () => {
  const {requestJson, read, storage, signal} = fixture();
  const result = await read();
  expect(requestJson).toHaveBeenCalledWith('/v1/nightscout/range', {
    method: 'POST',
    signal,
    body: {
      version: 1,
      kind: 'profile',
      profileHistory: true,
      sourceId: 'source-1',
      workspaceId: 'workspace-1',
      startMs: now - 7 * day,
      endMs: now + 1,
    },
  });
  expect(result).toMatchObject({
    comparisonIncomplete: false,
    latest: {schedules: {carbRatio: [{value: 10}]}},
    changes: [
      {field: 'carbRatio', previous: 12, recorded: 10, delta: -2, unit: 'g/U'},
    ],
  });
  expect(JSON.stringify(result)).not.toContain('private-');
  requestJson.mockRejectedValue(new Error('offline'));
  await expect(read()).rejects.toThrow();
  for (const operation of Object.values(storage)) {
    expect(operation).not.toHaveBeenCalled();
  }
});

it('fetches only the latest record if no profile covers the start of the range', async () => {
  const {requestJson, read} = fixture();
  requestJson
    .mockResolvedValueOnce({version: 1, data: []})
    .mockResolvedValueOnce({version: 1, data: [response.data[1]]});
  await expect(read()).resolves.toMatchObject({
    baselineEffectiveFrom: null,
    comparisonIncomplete: true,
    changes: [],
  });
  expect(requestJson).toHaveBeenCalledTimes(2);
  expect(requestJson.mock.calls[1]?.[1].body).toMatchObject({
    profileHistory: true,
    startMs: now,
    endMs: now + 1,
  });
});

it('rejects an invalid profile update instead of silently using an older schedule', async () => {
  const {client, requestJson, signal} = fixture();
  requestJson.mockResolvedValueOnce({
    version: 1,
    data: [response.data[0], null],
  });
  await expect(
    client.readChatProfiles(now - 7 * day, now, signal),
  ).rejects.toThrow('incomplete or invalid profile history');
});

it('stops the read when the server reports a new Nightscout source', async () => {
  const {requestJson, onRebootstrapRequired, read} = fixture();
  requestJson.mockRejectedValueOnce(
    new WebApiError(409, 'nightscout_identity_mismatch', 'source changed'),
  );
  await expect(read()).rejects.toThrow();
  await expect(read()).rejects.toThrow();
  expect(onRebootstrapRequired).toHaveBeenCalledTimes(1);
  expect(requestJson).toHaveBeenCalledTimes(1);
});
