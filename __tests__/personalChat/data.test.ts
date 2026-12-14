import {formatISO} from 'date-fns';
import {createBrowserChatData} from '../../src/platform/web/ai/browserChatData';
import {createNativeChatData} from '../../src/platform/native/ai/nativeChatData';
import {
  configureNightscoutInstance,
  clearNightscoutInstance,
  nightscoutInstance,
} from '../../src/api/shaniNightscoutInstances';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from '../../src/modules/workspaces';

const day = {
  kind: 'summary' as const,
  startDate: '2026-12-01',
  endDate: '2026-12-01',
};
const start = +new Date(2026, 11, 1);
const now = +new Date(2026, 11, 2, 12);
const minute = 60_000;
const signal = new AbortController().signal;
const thresholds = {
  veryLowMaxMgDl: 60,
  targetMinMgDl: 80,
  targetMaxMgDl: 150,
  highMaxMgDl: 240,
};
const glucose = [
  {date: start - 2 * minute, sgv: 70},
  {date: start + 3 * minute, sgv: 149},
  {date: start + 8 * minute, sgv: 151},
];
const bolus = {
  _id: 'private',
  eventType: 'Meal Bolus',
  created_at: new Date(start + 3 * minute).toISOString(),
  carbs: 30,
  insulin: 15,
  deliveredUnits: 2.4,
  notes: 'private note',
};
const treatments = [
  bolus,
  bolus,
  {...bolus, _id: 'deleted', deleted: true},
  {eventType: 'Basal', deliveredUnits: 24, duration: 1440, date: start},
];
const range = <T>(records: T[], kind: 'fresh' | 'stale' = 'fresh') => ({
  records,
  freshness: {kind, fetchedAtMs: now},
  complete: true,
});
const browser = (current = () => {}, asOfMs = now) => {
  const client = {
    readEntries: jest.fn(async () => range(glucose)),
    readRecordedTreatments: jest.fn(async () =>
      range<Record<string, unknown>>(treatments),
    ),
    readBasalProfileHistory: jest.fn(async () =>
      range([
        {
          effectiveFromMs: start - minute,
          entries: [{secondsFromMidnight: 0, rateUnitsPerHour: 0.5}],
        },
      ]),
    ),
  };
  const read = createBrowserChatData({
    client,
    thresholds,
    now: () => asOfMs,
    assertCurrentSource: current,
  });
  return {read, client};
};

it('uses daily elapsed ranges, own thresholds, deduplicated actual units, and only safe event fields', async () => {
  const {read, client} = browser();
  const result = await read({...day, kind: 'events'}, signal);
  expect(result).toMatchObject({
    source: 'Nightscout',
    thresholdsMgDl: thresholds,
    days: [
      {
        date: day.startDate,
        glucoseMgDl: {
          samples: 2,
          mean: 150,
          ranges: {targetPercent: 38.46, lowPercent: 23.08, highPercent: 38.46},
        },
        insulin: {
          quality: 'available',
          recordedBasalUnits: 24,
          bolusUnits: 2.4,
          totalUnits: 26.4,
          basalCoveragePercent: 100,
        },
        loggedCarbsGrams: 30,
        loggedEventsCount: 1,
        loggedEvents: [{carbsGrams: 30, bolusUnits: 2.4}],
        hourlyGlucoseMgDl: [
          {
            mean: 150,
            min: 149,
            max: 151,
            firstMinAt: formatISO(start + 3 * minute),
            firstMaxAt: formatISO(start + 8 * minute),
          },
        ],
      },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(
    /private|notes|_id|deliveredUnits/,
  );
  expect(client.readBasalProfileHistory).not.toHaveBeenCalled();
  expect(client.readEntries).toHaveBeenCalledWith(
    start - minute * 5,
    +new Date(2026, 11, 2) - 1,
    signal,
  );
});

it('labels estimates separately and does not promote them to recorded totals', async () => {
  const {read, client} = browser();
  client.readRecordedTreatments.mockResolvedValue(range([bolus]));
  const result = await read(day, signal);
  expect(result).toMatchObject({
    days: [
      {
        insulin: {
          quality: 'partial',
          estimatedBasalUnits: 12,
          estimatedTotalUnits: 14.4,
          bolusUnits: 2.4,
          basalCoveragePercent: 0,
        },
      },
    ],
  });
  expect(JSON.stringify(result)).not.toContain('"totalUnits"');
});

it('limits today to past records and keeps partial day and missing treatment quality visible', async () => {
  const {read, client} = browser();
  client.readRecordedTreatments.mockResolvedValue({
    ...range(treatments),
    complete: false,
  });
  client.readEntries.mockResolvedValue(
    range([...glucose, {date: now, sgv: 133}]),
  );
  const result = await read({...day, endDate: '2026-12-02'}, signal);
  expect(result).toMatchObject({
    days: [
      {insulin: {quality: 'unavailable'}},
      {
        partialDay: true,
        glucoseMgDl: {samples: 0},
        insulin: {quality: 'unavailable'},
      },
    ],
    period: {glucoseMgDl: {mean: 150}},
  });
  expect(JSON.stringify(result)).not.toMatch(
    /bolusUnits|totalUnits|loggedCarbsGrams/,
  );
  expect(client.readEntries).toHaveBeenCalledWith(
    start - 5 * minute,
    now - 1,
    signal,
  );
});

it('bounds model-supplied periods before transport', async () => {
  const {read, client} = browser();
  for (const args of [
    {...day, startDate: '2026-11-31'},
    {...day, endDate: '2026-12-03'},
    {...day, startDate: '2026-10-31'},
    {...day, endDate: '2026-11-30'},
    {...day, kind: 'events' as const, endDate: '2026-12-02'},
  ]) {
    await expect(read(args, signal)).rejects.toThrow();
  }
  expect(client.readEntries).not.toHaveBeenCalled();
});

it('rejects source changes and cancellation while reading', async () => {
  let changed = false;
  const {read, client} = browser(() => {
    if (changed) {
      throw new Error('Source changed');
    }
  });
  client.readEntries.mockImplementationOnce(async () => {
    changed = true;
    return range(glucose);
  });
  await expect(read(day, signal)).rejects.toThrow('Source changed');
  changed = false;
  const controller = new AbortController();
  client.readEntries.mockImplementationOnce(async () => {
    controller.abort();
    return range(glucose);
  });
  await expect(read(day, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(client.readBasalProfileHistory).not.toHaveBeenCalled();
});

it('covers a whole month in bounded local-calendar batches, including DST transitions', async () => {
  const {read, client} = browser();
  const first = +new Date(2026, 9, 1);
  client.readRecordedTreatments.mockImplementation(async () =>
    range([
      {
        date: first,
        eventType: 'Basal',
        duration: (+new Date(2026, 10, 1) - first) / minute,
        deliveredUnits: 100,
      },
    ]),
  );
  const result = await read(
    {...day, startDate: '2026-10-01', endDate: '2026-10-31'},
    signal,
  );
  expect(result).toHaveProperty('days.length', 31);
  expect(result).toHaveProperty('days.24.date', '2026-10-25');
  expect(result).toHaveProperty('days.30.date', '2026-10-31');
  expect(client.readEntries).toHaveBeenCalledTimes(5);
  expect(JSON.stringify(result).length).toBeLessThan(24000);
});

it('uses the real native read APIs only for the matching source and owner', async () => {
  const baseUrl = 'https://chat-fixture.example';
  const ownerUserId = 'fixture-daily-chat';
  const identity = deriveWorkspaceIdentity(
    {firebaseUserId: ownerUserId, nightscoutBaseUrl: baseUrl},
    sha1WorkspaceIdentityDigest,
  );
  if (!identity.ok) {
    throw new Error('Invalid fixture');
  }
  const original = nightscoutInstance.defaults.adapter;
  configureNightscoutInstance({baseUrl, ownerUserId});
  const read = createNativeChatData(identity.value.scope, () => {}, thresholds);
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const methods: (string | undefined)[] = [];
  try {
    nightscoutInstance.defaults.adapter = async config => {
      methods.push(config.method);
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: config.url?.includes('entries') ? glucose : treatments,
      };
    };
    await expect(read(day, signal)).resolves.toMatchObject({
      days: [{insulin: {totalUnits: 26.4}, loggedCarbsGrams: 30}],
    });
    configureNightscoutInstance({baseUrl, ownerUserId: 'another'});
    await expect(read(day, signal)).rejects.toThrow('workspace');
    configureNightscoutInstance({
      baseUrl: 'https://another.example',
      ownerUserId,
    });
    await expect(read(day, signal)).rejects.toThrow('workspace');
    expect(methods).toEqual(['get', 'get']);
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

it('never sends cached rows, identifiers, or server error details on failed reads', async () => {
  const {read, client} = browser();
  client.readEntries.mockRejectedValue(new Error('private server'));
  client.readRecordedTreatments.mockResolvedValue(range(treatments, 'stale'));
  await expect(read(day, signal)).rejects.toThrow(
    'Nightscout history unavailable',
  );
});

it('does not sum rounded daily display values or infer a complete total from a missing day', async () => {
  const {read, client} = browser();
  const first = +new Date(2026, 10, 30);
  const request = {...day, startDate: '2026-11-30'};
  const carry = {
    eventType: 'Basal',
    deliveredUnits: 1.125,
    duration: 48 * 60,
    date: first,
  };
  client.readRecordedTreatments.mockResolvedValue(range([carry]));
  await expect(read(request, signal)).resolves.toMatchObject({
    period: {insulin: {totalUnits: 1.125}},
    days: [{insulin: {totalUnits: 0.56}}, {insulin: {totalUnits: 0.56}}],
  });
  client.readRecordedTreatments.mockResolvedValue(
    range([{...carry, duration: 24 * 60}]),
  );
  const partial = await read(request, signal);
  expect(partial).not.toHaveProperty(
    'period.insulin.totalUnits',
    expect.any(Number),
  );
  expect(partial).toHaveProperty('days.1.insulin.quality', 'partial');
});
