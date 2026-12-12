import {configureExperimentalBuildForTests} from '../../mocks/experimentalBuild';
configureExperimentalBuildForTests();

import type {JournalWorkspace} from 'app/modules/journal';
import {
  buildPreviousDaySummary,
  getPreviousDaySummaryWindow,
} from 'app/modules/previousDaySummary';
import {
  BrowserNightscoutClient,
  createBrowserNightscoutDataSources,
  loadBrowserCurrentSnapshot,
  WebApiError,
} from 'app/platform/web';
import {
  CORE_DESTINATION_IDS,
  coreDestinationRegistry,
  createStoredDestinationTarget,
  resolveDestinationTarget,
} from 'app/product/destinations';

const HOUR = 60 * 60 * 1000;

const dayStartMs = new Date(2026, 7, 20).getTime();
const dayEndMs = dayStartMs + 24 * HOUR;
const range = <T>(records: T[]) => ({
  records,
  freshness: {kind: 'fresh' as const, fetchedAtMs: dayEndMs},
});
const journal = {
  meals: {
    getListSnapshot: () => ({
      items: [{id: 'meal-1', mealStart: dayStartMs + HOUR, name: 'Breakfast'}],
    }),
  },
  activities: {getListSnapshot: () => ({items: []})},
} as unknown as JournalWorkspace;
const clientFixture = () => {
  const fixture = {
    readEntries: jest.fn(async () =>
      range([{_id: 'g1', date: dayStartMs + HOUR, sgv: 120}]),
    ),
    readTreatments: jest.fn(async () =>
      range([
        {
          _id: 'prior-bolus',
          created_at: new Date(dayStartMs - HOUR).toISOString(),
          eventType: 'Correction Bolus',
          insulin: 9,
        },
        {
          _id: 'carryover',
          created_at: new Date(dayStartMs - HOUR / 2).toISOString(),
          eventType: 'Temp Basal',
          rate: 2,
          duration: 60,
        },
        {
          _id: 'bolus',
          created_at: new Date(dayStartMs + HOUR).toISOString(),
          eventType: 'Correction Bolus',
          insulin: 3,
        },
      ]),
    ),
    readDeviceStatusesForRange: jest.fn(async () => range([])),
    readBasalProfile: jest.fn(async (_asOfMs?: number) =>
      range([{entries: [{secondsFromMidnight: 0, rateUnitsPerHour: 1}]}]),
    ),
  };
  return {
    ...fixture,
    readRecordedTreatments: fixture.readTreatments,
    readBasalProfileHistory: jest.fn(async (startMs: number) => ({
      ...(await fixture.readBasalProfile(startMs)),
      complete: true,
    })),
  };
};
const sources = (client: ReturnType<typeof clientFixture>) =>
  createBrowserNightscoutDataSources({
    client: client as unknown as BrowserNightscoutClient,
    sourceId: 'source-1',
    locale: 'en',
    journal,
  });

describe('createBrowserNightscoutDataSources Day Graph', () => {
  it('uses the personal target for therapy-context evidence', async () => {
    const source = createBrowserNightscoutDataSources({
      client: clientFixture() as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
      thresholds: {
        veryLowMaxMgDl: 60,
        targetMinMgDl: 80,
        targetMaxMgDl: 140,
        highMaxMgDl: 220,
      },
    });
    const snapshot = await source.therapyContext.loadTherapyContext({startMs: dayStartMs, endMs: dayEndMs});
    expect(snapshot.evidence.targetRange).toEqual({minMgDl: 80, maxMgDl: 140});
  });

  it.each(['development', 'pilot', 'production'])('forecasts with minimal Loop facts in %s without loading the factual day graph', async channel => {
    globalThis.__SHANI_RELEASE_CHANNEL__ = channel;
    const nowMs = Date.parse('2026-09-07T08:01:00Z');
    const latestMs = nowMs - 60_000;
    const glucose = Array.from({length: 7}, (_, index) => ({
      date: latestMs - (6 - index) * 300_000,
      sgv: 118 + index * 2,
    }));
    const client = {
      ...clientFixture(),
      readEntries: jest.fn(async (startMs: number, endMs: number) =>
        range(
          glucose.filter(value => value.date >= startMs && value.date < endMs),
        ),
      ),
      readDeviceStatuses: jest.fn(async (startMs: number, endMs: number) =>
        range(
          startMs <= nowMs - 10_000 && endMs > nowMs - 10_000
            ? [
                {
                  createdAtMs: nowMs - 10_000,
                  forecastStatus: {
                    ts: nowMs - 10_000,
                    loopTimestampMs: nowMs - 30_000,
                    loopPrediction: {
                      startMs: latestMs,
                      values: [130, 128, 126, 124, 122, 120, 118],
                    },
                    iobUnits: -0.25,
                    iobTimestampMs: latestMs,
                    cobGrams: 12,
                    cobTimestampMs: latestMs,
                  },
                },
              ]
            : [],
        ),
      ),
    };
    const source = createBrowserNightscoutDataSources({
      client: client as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
      now: () => nowMs,
    });
    const snapshot = await source.dayGraph.loadGlucoseForecast!();
    if (channel !== 'development') {
      expect(snapshot.series.map(series => series.id)).toEqual(['loop']);
      expect(client.readEntries).toHaveBeenCalledTimes(1);
      expect(client.readDeviceStatuses).toHaveBeenCalledTimes(1);
    }
    expect(
      snapshot.series.find(series => series.id === 'loop')?.points,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ts: latestMs + 300_000, sgv: 128}),
      ]),
    );
    expect(snapshot.context).toMatchObject({iobUnits: -0.25, cobGrams: 12});
    expect(client.readTreatments).not.toHaveBeenCalled();
    expect(client.readBasalProfile).not.toHaveBeenCalled();
    expect(client.readDeviceStatusesForRange).not.toHaveBeenCalled();
    expect(
      client.readDeviceStatuses.mock.calls.every(
        ([start, end]) => end - start <= 2 * HOUR,
      ),
    ).toBe(true);
  });

  it('forwards the calendar signal to browser glucose reads and stops queued chunks on abort', async () => {
    const controller = new AbortController();
    const client = clientFixture();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    client.readEntries.mockImplementation(async () => {
      await pending;
      return range([]);
    });
    const request = sources(client).dayGraph.loadCalendarGlucose!(
      {
        dayStartMs,
        dayEndMs: dayStartMs + 31 * 24 * HOUR,
      },
      {signal: controller.signal},
    );
    expect(client.readEntries).toHaveBeenNthCalledWith(
      1,
      dayStartMs,
      dayStartMs + 7 * 24 * HOUR,
      controller.signal,
    );
    expect(client.readEntries).toHaveBeenCalledTimes(2);
    controller.abort();
    await expect(request).rejects.toMatchObject({name: 'AbortError'});
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(client.readEntries).toHaveBeenCalledTimes(2);
  });

  it('loads only glucose in bounded calendar chunks and proves empty ranges only with completeness metadata', async () => {
    const client = clientFixture();
    client.readEntries.mockImplementation(async () => ({
      ...range([]),
      complete: true,
    }));
    const result = await sources(client).dayGraph.loadCalendarGlucose!({
      dayStartMs,
      dayEndMs: dayStartMs + 31 * 24 * HOUR,
    });
    expect(client.readEntries).toHaveBeenCalledTimes(5);
    expect(client.readTreatments).not.toHaveBeenCalled();
    expect(client.readDeviceStatusesForRange).not.toHaveBeenCalled();
    expect(client.readBasalProfile).not.toHaveBeenCalled();
    expect(result.complete).toBe(true);
    expect(result.glucoseSamples).toEqual([]);
  });

  it('does not infer completeness from successfully decoded glucose without raw metadata', async () => {
    const result = await sources(clientFixture()).dayGraph.loadCalendarGlucose!(
      {dayStartMs, dayEndMs},
    );
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(result.freshness.kind).toBe('stale');
  });

  it('retains successful glucose chunks when another chunk is unavailable', async () => {
    const client = clientFixture();
    client.readEntries.mockRejectedValueOnce(new Error('offline'));
    client.readEntries.mockResolvedValueOnce(
      range([{_id: 'g2', date: dayStartMs + 8 * 24 * HOUR, sgv: 120}]),
    );
    const result = await sources(client).dayGraph.loadCalendarGlucose!({
      dayStartMs,
      dayEndMs: dayStartMs + 14 * 24 * HOUR,
    });
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(result.freshness.kind).toBe('stale');
  });

  it('preserves stale glucose for the calendar without claiming current completeness', async () => {
    const client = {
      ...clientFixture(),
      readEntries: async () => ({
        records: [{_id: 'g1', date: dayStartMs + HOUR, sgv: 120}],
        freshness: {kind: 'stale' as const, fetchedAtMs: 123},
        complete: true,
      }),
    };
    const result = await createBrowserNightscoutDataSources({
      client: client as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
    }).dayGraph.loadCalendarGlucose!({dayStartMs, dayEndMs});
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(result.freshness).toEqual({kind: 'stale', fetchedAtMs: 123});
  });

  it('rejects a calendar load if any chunk detects a source identity change', async () => {
    const requestJson = jest
      .fn()
      .mockResolvedValueOnce({
        version: 1,
        data: [{date: dayStartMs + HOUR, sgv: 120}],
      })
      .mockRejectedValueOnce(
        new WebApiError(409, 'nightscout_identity_mismatch', 'changed'),
      );
    const client = new BrowserNightscoutClient({
      api: {requestJson},
      storage: {
        getItem: async () => null,
        setItem: async () => {},
        removeItem: async () => {},
        getAllKeys: async () => [],
      },
      sourceId: 'source-1',
      workspaceId: 'workspace-1',
      now: () => dayEndMs,
    });
    await expect(
      createBrowserNightscoutDataSources({
        client,
        sourceId: 'source-1',
        locale: 'en',
        journal,
      }).dayGraph.loadCalendarGlucose!({
        dayStartMs,
        dayEndMs: dayStartMs + 14 * 24 * HOUR,
      }),
    ).rejects.toThrow('source changed');
  });

  it('does not display an old IOB/COB reading as current alongside fresh glucose', async () => {
    const nowMs = dayStartMs + HOUR;
    const client = clientFixture();
    const target = resolveDestinationTarget(
      coreDestinationRegistry,
      createStoredDestinationTarget(CORE_DESTINATION_IDS.dayGraph),
      undefined,
      {platform: 'web'},
    );
    const snapshot = await loadBrowserCurrentSnapshot({
      client: {
        ...client,
        readEntries: async () => ({
          records: [{date: nowMs, sgv: 120}],
          freshness: {kind: 'fresh', fetchedAtMs: nowMs},
        }),
        readDeviceStatuses: async () => ({
          records: [
            {
              createdAtMs: nowMs - 30 * 60000,
              iobUnits: 3,
              cobGrams: 25,
              iobTimestampMs: nowMs - 30 * 60000,
              cobTimestampMs: nowMs - 30 * 60000,
            },
          ],
          freshness: {kind: 'fresh', fetchedAtMs: nowMs},
        }),
      },
      target,
      locale: 'en',
      nowMs,
    });
    expect(snapshot).toMatchObject({
      status: 'ready',
      glucoseLabel: '120 mg/dL',
    });
    expect(snapshot).not.toHaveProperty('iobLabel');
    expect(snapshot).not.toHaveProperty('cobLabel');
  });
  it('keeps glucose and local journal entries visible when treatments fail', async () => {
    const client = clientFixture();
    client.readTreatments.mockRejectedValue(new Error('offline'));
    const result = await sources(client).dayGraph.loadDayGraph({
      dayStartMs,
      dayEndMs,
    });
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.timelineItems).toEqual([
      expect.objectContaining({kind: 'journal-meal', title: 'Breakfast'}),
    ]);
    expect(result.insulinEvents).toEqual([]);
    expect(result.freshness.kind).toBe('stale');
  });

  it('reports missing chart enrichment without erasing glucose', async () => {
    const client = clientFixture();
    client.readDeviceStatusesForRange.mockRejectedValue(new Error('offline'));
    const result = await sources(client).dayGraph.loadDayGraph({
      dayStartMs,
      dayEndMs,
    });
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.freshness.kind).toBe('stale');
  });

  it('keeps recorded bolus when the latest profile has no historical effective date', async () => {
    const client = clientFixture();
    const result = await sources(client).dailyOverview.loadDailyOverview({
      startMs: dayStartMs,
      endMs: dayEndMs,
    });
    expect(result.insulinSummary).toEqual({
      quality: 'partial',
      bolusUnits: 3,
      basalEvidence: 'recorded',
      basalCoveredMs: 0,
      basalCoveragePercent: 0,
    });
    expect(client.readTreatments).toHaveBeenCalledWith(
      dayStartMs - 8 * 24 * HOUR,
      dayEndMs - 1,
    );
    expect(client.readEntries).toHaveBeenCalledWith(
      dayStartMs - 300_000,
      dayEndMs,
    );
    expect(client.readBasalProfile).toHaveBeenCalledWith(dayStartMs);
  });

  it('retains cached glucose freshness through trends and daily adapters', async () => {
    const fixture = clientFixture();
    const freshness = {kind: 'stale' as const, fetchedAtMs: dayStartMs + HOUR};
    const client = {
      ...fixture,
      readEntries: jest.fn(async () => ({
        records: [{date: dayStartMs + HOUR, sgv: 120}],
        freshness,
      })),
    };
    const adapters = createBrowserNightscoutDataSources({
      client: client as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
    });
    const period = {startMs: dayStartMs, endMs: dayEndMs};
    expect(
      (await adapters.trends.loadGlucoseSnapshot!(period)).freshness,
    ).toEqual(freshness);
    const daily = await adapters.dailyOverview.loadDailyOverview(period);
    expect(daily.glucoseFreshness).toEqual(freshness);
    expect(daily.glucoseSamples).toEqual([
      {timestampMs: dayStartMs + HOUR, valueMgDl: 120},
    ]);
  });

  it('shares browser recorded history with same-time yesterday and week comparisons', async () => {
    const client = clientFixture();
    const cutoff = dayStartMs + 12 * HOUR;
    client.readTreatments.mockResolvedValue(
      range(
        Array.from({length: 8}, (_, index) => ({
          _id: `bolus-${index}`,
          eventType: 'Correction Bolus',
          created_at: new Date(
            dayStartMs - index * 24 * HOUR + HOUR,
          ).toISOString(),
          insulin: 2,
        })),
      ),
    );
    const daily = sources(client).dailyOverview;
    const [today, comparison] = await Promise.all([
      daily.loadDailyOverview(
        {startMs: dayStartMs, endMs: dayEndMs},
        {asOfMs: cutoff},
      ),
      daily.loadDailyInsulinComparison!({
        period: {startMs: dayStartMs, endMs: dayEndMs},
        asOfMs: cutoff,
      }),
    ]);
    expect(today.insulinSummary).toMatchObject({
      quality: 'partial',
      bolusUnits: 2,
    });
    expect(comparison).toMatchObject({
      status: 'available',
      cutoffTimestampMs: cutoff,
      isPartialDay: true,
      weekAverage: {quality: 'partial'},
    });
    expect(comparison.weekAverage?.bolusUnits).toBeCloseTo(2);
    expect(client.readTreatments).toHaveBeenCalledTimes(1);
    expect(client.readBasalProfile).toHaveBeenCalledTimes(8);
  });

  it('estimates totals only when the latest browser profile was effective before the requested window', async () => {
    const client = clientFixture();
    client.readTreatments.mockResolvedValue(
      range([
        {
          _id: 'b',
          eventType: 'Correction Bolus',
          created_at: new Date(dayStartMs).toISOString(),
          insulin: 2,
        },
        {
          _id: 't',
          eventType: 'Temp Basal',
          created_at: new Date(dayStartMs + HOUR).toISOString(),
          duration: 60,
          rate: 2,
          deliveredUnits: 1.8,
        },
      ]),
    );
    const historical = {
      entries: [{secondsFromMidnight: 0, rateUnitsPerHour: 1}],
      effectiveFromMs: dayStartMs - 24 * HOUR,
    };
    client.readBasalProfile.mockResolvedValue(range([historical]));
    const daily = await sources(client).dailyOverview.loadDailyOverview({
      startMs: dayStartMs,
      endMs: dayStartMs + 3 * HOUR,
    });
    expect(daily.insulinSummary).toMatchObject({
      quality: 'partial',
      basalUnits: 1.8,
      bolusUnits: 2,
    });
    expect(daily.insulinSummary.estimatedTotalUnits).toBeCloseTo(5.8);
    client.readBasalProfile.mockResolvedValue(
      range([{...historical, effectiveFromMs: dayStartMs + HOUR}]),
    );
    const future = await sources(client).dailyOverview.loadDailyOverview({
      startMs: dayStartMs,
      endMs: dayStartMs + 3 * HOUR,
    });
    expect(future.insulinSummary).not.toHaveProperty('estimatedTotalUnits');
  });

  it('does not turn missing or stale insulin evidence into an available zero', async () => {
    const client = clientFixture();
    client.readTreatments.mockRejectedValue(new Error('offline'));
    expect(
      (
        await sources(client).dailyOverview.loadDailyOverview({
          startMs: dayStartMs,
          endMs: dayEndMs,
        })
      ).insulinSummary,
    ).toEqual({quality: 'unavailable'});
    expect(client.readBasalProfile).not.toHaveBeenCalled();
    expect(
      (
        await sources(client).dailyOverview.loadDailyOverview({
          startMs: dayStartMs,
          endMs: dayEndMs,
        })
      ).glucoseSamples,
    ).toHaveLength(1);
  });

  it('never turns profile-only basal into a known total at the previous-day presentation boundary', async () => {
    const client = clientFixture();
    const window = getPreviousDaySummaryWindow({
      anchorDayStartMs: dayStartMs,
      nowMs: dayEndMs + 12 * HOUR,
    });
    const snapshot = await sources(
      client,
    ).previousDaySummary.loadPreviousDaySummary(window.period);
    const summary = buildPreviousDaySummary({
      window,
      expectedSampleIntervalMs: 300_000,
      thresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 180,
        highMaxMgDl: 250,
      },
      source: snapshot,
    });
    expect(summary.insulinSummary).toEqual({quality: 'unavailable'});
    expect(summary.insulinSummary).not.toHaveProperty('totalUnits');
    expect(snapshot.glucoseSamples).toHaveLength(1);
    expect(summary.events).toEqual(
      expect.arrayContaining([expect.objectContaining({id: 'journal:meal-1'})]),
    );
    expect(client.readBasalProfile).not.toHaveBeenCalled();
  });

  it('preserves local summary events and glucose when recorded insulin is partial or unavailable', async () => {
    const client = clientFixture();
    const source = sources(client).previousDaySummary;
    expect(
      (
        await source.loadPreviousDaySummary({
          startMs: dayStartMs,
          endMs: dayEndMs,
        })
      ).insulinSummary,
    ).toEqual({quality: 'unavailable'});
    client.readTreatments.mockRejectedValue(new Error('offline'));
    const result = await source.loadPreviousDaySummary({
      startMs: dayStartMs,
      endMs: dayEndMs,
    });
    expect(result.glucoseSamples).toHaveLength(1);
    expect(result.events).toEqual([
      expect.objectContaining({id: 'journal:meal-1', kind: 'meal'}),
    ]);
    expect(result.insulinSummary).toEqual({quality: 'unavailable'});
  });

  it('reuses each daily profile over the 30-hour window without marking an estimate as recorded', async () => {
    const nowMs = dayEndMs + 12 * HOUR;
    const client = {
      ...clientFixture(),
      readRecordedTreatments: async () => ({
        records: [
          {
            eventType: 'Temp Basal',
            created_at: new Date(dayStartMs).toISOString(),
            duration: 60,
            deliveredUnits: 0.1,
          },
          {
            eventType: 'Correction Bolus',
            created_at: new Date(dayStartMs + HOUR).toISOString(),
            insulin: 3,
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: nowMs},
        complete: true,
      }),
      readBasalProfileHistory: jest.fn(async (startMs: number) => ({
        ...range([
          {
            effectiveFromMs: startMs,
            entries: [
              {
                secondsFromMidnight: 0,
                rateUnitsPerHour: startMs === dayStartMs ? 1 : 2,
              },
            ],
          },
        ]),
        complete: true,
      })),
    };
    const window = getPreviousDaySummaryWindow({
      anchorDayStartMs: dayStartMs,
      nowMs,
    });
    const {previousDaySummary} = createBrowserNightscoutDataSources({
      client: client as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
      now: () => nowMs,
    });
    const result = await previousDaySummary.loadPreviousDaySummary(
      window.period,
    );
    expect(client.readBasalProfileHistory).toHaveBeenCalledTimes(2);
    expect(result.insulinSummary).toMatchObject({
      quality: 'unavailable',
      estimate: {
        quality: 'partial',
        basalUnits: 0.1,
        estimatedBasalUnits: expect.closeTo(35.1, 8),
        estimatedTotalUnits: expect.closeTo(38.1, 8),
        bolusUnits: 3,
      },
    });
    expect(result.insulinSummary).not.toHaveProperty('totalUnits');
  });

  it('keeps complete recorded totals across the 30-hour previous-day window even if timeline loading fails', async () => {
    const nowMs = dayEndMs + 12 * HOUR;
    const client = {
      ...clientFixture(),
      readTreatments: jest.fn(async () => {
        throw new Error('timeline unavailable');
      }),
      readRecordedTreatments: jest.fn(async () => ({
        records: [
          {
            eventType: 'Temp Basal',
            created_at: new Date(dayStartMs).toISOString(),
            duration: 1440,
            deliveredUnits: 24,
          },
          {
            eventType: 'Temp Basal',
            created_at: new Date(dayEndMs).toISOString(),
            duration: 360,
            deliveredUnits: 6,
          },
          {
            eventType: 'Correction Bolus',
            created_at: new Date(dayStartMs + HOUR).toISOString(),
            insulin: 3,
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: nowMs},
        complete: true,
      })),
    };
    const source = createBrowserNightscoutDataSources({
      client: client as unknown as BrowserNightscoutClient,
      sourceId: 'source-1',
      locale: 'en',
      journal,
      now: () => nowMs,
    }).previousDaySummary;
    const window = getPreviousDaySummaryWindow({
      anchorDayStartMs: dayStartMs,
      nowMs,
    });
    const snapshot = await source.loadPreviousDaySummary(window.period);
    const summary = buildPreviousDaySummary({
      window,
      expectedSampleIntervalMs: 300_000,
      thresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 180,
        highMaxMgDl: 250,
      },
      source: snapshot,
    });
    expect(summary.insulinSummary).toEqual({
      quality: 'available',
      basalUnits: 30,
      bolusUnits: 3,
      totalUnits: 33,
    });
    expect(snapshot.glucoseSamples).toHaveLength(1);
    expect(summary.events).toEqual([
      expect.objectContaining({id: 'journal:meal-1'}),
    ]);
    expect(client.readBasalProfile).not.toHaveBeenCalled();
  });

  it('does not finalize a cached unfinished dose because wall-clock time has advanced', async () => {
    const observation = {
      kind: 'fresh' as const,
      fetchedAtMs: dayStartMs + 1.5 * HOUR,
    };
    const readTreatments = jest.fn(async () => ({
      records: [
        {
          _id: 'unfinished',
          created_at: new Date(dayStartMs + HOUR).toISOString(),
          eventType: 'Correction Bolus',
          insulin: 2,
          duration: 60,
        },
      ],
      freshness: observation,
      complete: true,
    }));
    const empty = async () => ({
      records: [],
      freshness: observation,
      complete: true,
    });
    const client = {
      readEntries: empty,
      readTreatments,
      readDeviceStatusesForRange: empty,
      readBasalProfile: empty,
    } as unknown as BrowserNightscoutClient;
    const journal = {
      meals: {getListSnapshot: () => ({items: []})},
      activities: {getListSnapshot: () => ({items: []})},
    } as unknown as JournalWorkspace;
    const source = createBrowserNightscoutDataSources({
      client,
      sourceId: 'source-1',
      locale: 'en',
      journal,
      now: () => dayEndMs,
    }).dayGraph;
    expect(
      (await source.loadDayGraph({dayStartMs, dayEndMs})).insulinEvents,
    ).toEqual([]);
    observation.fetchedAtMs = dayStartMs + 2 * HOUR;
    expect(
      (await source.loadDayGraph({dayStartMs, dayEndMs})).insulinEvents,
    ).toEqual([{kind: 'bolus', timestampMs: dayStartMs + HOUR, units: 2}]);
  });

  it('projects browser Nightscout facts into the complete rich chart context', async () => {
    const readTreatments = jest.fn(async () => ({
      records: [
        {
          _id: 'bolus-1',
          created_at: new Date(dayStartMs + HOUR).toISOString(),
          eventType: 'Correction Bolus',
          insulin: 1.25,
        },
        {
          _id: 'temp-1',
          created_at: new Date(dayStartMs + 2 * HOUR).toISOString(),
          eventType: 'Temp Basal',
          rate: 0.9,
          duration: 30,
        },
        {
          _id: 'carb-1',
          created_at: new Date(dayStartMs + 3 * HOUR).toISOString(),
          eventType: 'Carb Correction',
          carbs: 20,
        },
      ],
      freshness: {kind: 'fresh' as const, fetchedAtMs: dayEndMs},
    }));
    const client = {
      readEntries: jest.fn(async () => ({
        records: [
          {
            _id: 'sgv-1',
            date: dayStartMs + HOUR,
            sgv: 120,
            direction: 'FortyFiveUp',
            device: 'Loop',
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: dayEndMs},
      })),
      readTreatments,
      readDeviceStatusesForRange: jest.fn(async () => ({
        records: [
          {
            _id: 'status-1',
            createdAtMs: dayStartMs + HOUR,
            iobUnits: 1.4,
            bolusIobUnits: 1.1,
            basalIobUnits: 0.3,
            cobGrams: 20,
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: dayEndMs},
      })),
      readBasalProfile: jest.fn(async () => ({
        records: [
          {
            entries: [{secondsFromMidnight: 0, rateUnitsPerHour: 0.75}],
          },
        ],
        freshness: {kind: 'fresh' as const, fetchedAtMs: dayEndMs},
      })),
    } as unknown as BrowserNightscoutClient;
    const emptyJournal = {
      meals: {getListSnapshot: () => ({items: []})},
      activities: {getListSnapshot: () => ({items: []})},
    } as unknown as JournalWorkspace;
    const source = createBrowserNightscoutDataSources({
      client,
      sourceId: 'source-1',
      locale: 'en',
      journal: emptyJournal,
    }).dayGraph;

    const result = await source.loadDayGraph({dayStartMs, dayEndMs});

    expect(result.glucoseSamples[0]).toMatchObject({
      direction: 'FortyFiveUp',
      device: 'Loop',
    });
    expect(result.activeLoadSamples).toEqual([
      {
        timestampMs: dayStartMs + HOUR,
        iobUnits: 1.4,
        bolusIobUnits: 1.1,
        basalIobUnits: 0.3,
        cobGrams: 20,
      },
    ]);
    expect(result.insulinEvents).toEqual([
      {kind: 'bolus', timestampMs: dayStartMs + HOUR, units: 1.25},
      {
        kind: 'temp-basal',
        startMs: dayStartMs + 2 * HOUR,
        endMs: dayStartMs + 2.5 * HOUR,
        rateUnitsPerHour: 0.9,
      },
    ]);
    expect(result.basalSchedule).toEqual([
      {secondsFromMidnight: 0, rateUnitsPerHour: 0.75},
    ]);
    expect(readTreatments).toHaveBeenCalledWith(
      dayStartMs - 24 * HOUR,
      dayEndMs,
    );
  });
});
