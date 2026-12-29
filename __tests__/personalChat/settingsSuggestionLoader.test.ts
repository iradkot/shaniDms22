import type {TuneInput} from '../../src/modules/settingsSuggestions';
import type {ChatProfile} from '../../src/services/personalChat/profileSchedule';
import {createChatSettings} from '../../src/services/personalChat/settingsSuggestion';

// The loader is under test, not the engine: capture what the engine is fed.
const mockTune = jest.fn();
jest.mock('../../src/modules/settingsSuggestions', () => ({
  ...jest.requireActual('../../src/modules/settingsSuggestions'),
  tuneSettings: (input: unknown) => mockTune(input),
  buildSettingsSuggestion: () => ({card: true}),
}));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const signal = new AbortController().signal;
// Local noon, so completed days end at 04:00 local the same morning.
const now = new Date(2026, 5, 10, 12, 0, 0, 0).getTime();
const windowEnd = new Date(2026, 5, 10, 4, 0, 0, 0).getTime();
/** 04:00 local, `back` days before the end of the window. */
const dayStart = (back: number) => {
  const start = new Date(windowEnd);
  start.setDate(start.getDate() - back);
  return start.getTime();
};

const profile = (extra: Partial<ChatProfile> = {}): ChatProfile => ({
  effectiveFromMs: now - 60 * DAY,
  timeZone: null,
  units: {
    carbRatio: 'g/U',
    isf: 'mg/dL/U',
    basal: 'U/h',
    targetLow: 'mg/dL',
    targetHigh: 'mg/dL',
  },
  schedules: {
    basal: [{from: '00:00', value: 1}],
    isf: [{from: '00:00', value: 50}],
    carbRatio: [{from: '00:00', value: 10}],
  },
  diaHours: 6,
  overrideRecorded: false,
  ...extra,
});

const iso = (ms: number) => new Date(ms).toISOString();
const loop = {enteredBy: 'loop://iPhone'};
const tempBasal = (
  startMs: number,
  minutes: number,
  extra: Record<string, unknown> = {},
) => ({
  _id: `tb-${startMs}`,
  eventType: 'Temp Basal',
  created_at: iso(startMs),
  timestamp: iso(startMs),
  temp: 'absolute',
  duration: minutes,
  ...loop,
  ...extra,
});

function setup(
  treatments: readonly Record<string, unknown>[],
  options: {
    profiles?: readonly ChatProfile[];
    incompleteFrom?: number;
  } = {},
) {
  const reads: {from: number; until: number}[] = [];
  mockTune.mockReset();
  mockTune.mockImplementation((input: TuneInput) => ({
    daysUsed: input.days.length,
  }));
  const settings = createChatSettings({
    assertCurrentSource: () => {},
    now: () => now,
    glucose: async () => ({
      records: [],
      complete: true,
      freshness: {kind: 'fresh', fetchedAtMs: now},
    }),
    treatments: async (from, until) => {
      reads.push({from, until});
      return {
        // Every chunk returns every row, as a careless transport might.
        records: treatments,
        complete: options.incompleteFrom !== from,
        freshness: {kind: 'fresh', fetchedAtMs: now},
      };
    },
    readProfiles: async () => options.profiles ?? [profile()],
  });
  return {
    reads,
    run: async (days = 7) => {
      const outcome = await settings(days, signal);
      return {
        outcome,
        input: mockTune.mock.calls[0]?.[0] as TuneInput | undefined,
      };
    },
  };
}

describe('read window', () => {
  it('reads contiguous chunks of at most three days, so a busy Loop week fits the transport limit', async () => {
    const {reads, run} = setup([]);
    await run(7);
    expect(reads[0]!.from).toBe(dayStart(7) - 13 * HOUR);
    expect(reads[reads.length - 1]!.until).toBe(windowEnd - 1);
    reads.forEach((read, index) => {
      expect(read.until - read.from).toBeLessThan(3 * DAY);
      if (index) {
        expect(read.from).toBe(reads[index - 1]!.until + 1);
      }
    });
  });

  it('refuses to estimate when any chunk is incomplete', async () => {
    const probe = setup([]);
    await probe.run(7);
    const {run} = setup([], {incompleteFrom: probe.reads[1]!.from});
    const {outcome, input} = await run(7);
    expect(outcome).toEqual({unavailable: 'history'});
    expect(input).toBeUndefined();
  });
});

describe('basal deliveries', () => {
  const at = dayStart(3) + 6 * HOUR;

  it('uses the amount Loop recorded', async () => {
    const {run} = setup([
      tempBasal(at, 30, {rate: 2, absolute: 2, amount: 0.95}),
    ]);
    const {input} = await run();
    expect(input!.basalDeliveries).toEqual([
      {startMs: at, endMs: at + 30 * 60_000, units: 0.95},
    ]);
  });

  it('falls back to rate times duration when no amount was uploaded', async () => {
    const {run} = setup([tempBasal(at, 30, {rate: 0, absolute: 0})]);
    const {input} = await run();
    // A zero temp must not read as scheduled basal.
    expect(input!.basalDeliveries).toEqual([
      {startMs: at, endMs: at + 30 * 60_000, units: 0},
    ]);
    const second = setup([tempBasal(at, 60, {rate: 1.5})]);
    expect((await second.run()).input!.basalDeliveries[0]!.units).toBeCloseTo(
      1.5,
    );
  });

  it('counts a suspend that Loop uploaded as a zero temp basal as no delivery', async () => {
    const {run} = setup([
      tempBasal(at, 45, {rate: 0, absolute: 0, reason: 'suspend'}),
    ]);
    const {input} = await run();
    expect(input!.basalDeliveries).toEqual([
      {startMs: at, endMs: at + 45 * 60_000, units: 0},
    ]);
  });

  it('counts Suspend Pump until Resume Pump as no delivery', async () => {
    const {run} = setup([
      {_id: 's', eventType: 'Suspend Pump', created_at: iso(at)},
      {_id: 'r', eventType: 'Resume Pump', created_at: iso(at + 2 * HOUR)},
    ]);
    const {input} = await run();
    expect(input!.basalDeliveries).toEqual([
      {startMs: at, endMs: at + 2 * HOUR, units: 0},
    ]);
  });

  it('ends an unmatched suspend at the next recorded delivery', async () => {
    const {run} = setup([
      {_id: 's', eventType: 'Suspend Pump', created_at: iso(at)},
      {
        _id: 'b',
        eventType: 'Correction Bolus',
        created_at: iso(at + HOUR),
        insulin: 1,
        ...loop,
      },
    ]);
    const {input} = await run();
    expect(input!.basalDeliveries).toEqual([
      {startMs: at, endMs: at + HOUR, units: 0},
    ]);
  });

  it('lets a later temp basal replace a running one instead of dropping both', async () => {
    const {run} = setup([
      tempBasal(at, 30, {rate: 2}),
      tempBasal(at + 10 * 60_000, 30, {rate: 0}),
    ]);
    const {input} = await run();
    expect(input!.basalDeliveries).toHaveLength(2);
    expect(input!.basalDeliveries[0]).toMatchObject({
      startMs: at,
      endMs: at + 10 * 60_000,
    });
    expect(input!.basalDeliveries[0]!.units).toBeCloseTo(2 / 6);
    expect(input!.basalDeliveries[1]).toEqual({
      startMs: at + 10 * 60_000,
      endMs: at + 40 * 60_000,
      units: 0,
    });
  });

  it('reads a Nightscout percent temp against the schedule', async () => {
    const {run} = setup([
      tempBasal(at, 60, {temp: undefined, percent: -50, enteredBy: 'web'}),
    ]);
    expect((await run()).input!.basalDeliveries[0]!.units).toBeCloseTo(0.5);
  });

  it('leaves out a day whose basal record has no usable amount', async () => {
    const {run} = setup([
      tempBasal(at, 60, {temp: 'percent', rate: 50, enteredBy: 'other'}),
    ]);
    const {input, outcome} = await run();
    expect(input!.days).toHaveLength(6);
    expect(input!.days.some(day => day.startMs === dayStart(3))).toBe(false);
    expect(outcome).toMatchObject({
      loader: {daysExcluded: {basalUnknown: 1, override: 0}},
    });
  });

  it('feeds no delivery where nothing was recorded, which the engine reads as scheduled', async () => {
    const {input} = await setup([]).run();
    expect(input!.basalDeliveries).toEqual([]);
  });
});

describe('boluses and carbs', () => {
  it('counts an automatic bolus once, even when several reads return it', async () => {
    const at = dayStart(2) + 3 * HOUR;
    const bolus = {
      eventType: 'Correction Bolus',
      created_at: iso(at),
      insulin: 0.35,
      programmed: 0.35,
      duration: 0.2,
      type: 'normal',
      automatic: true,
      syncIdentifier: 'abc',
      ...loop,
    };
    const {run} = setup([
      {...bolus, _id: '1'},
      {...bolus, _id: '1'},
      {
        _id: 'c',
        eventType: 'Carb Correction',
        created_at: iso(at),
        carbs: 30,
        absorptionTime: 180,
        ...loop,
      },
    ]);
    const {input} = await run();
    expect(input!.boluses).toEqual([{timestampMs: at, units: 0.35}]);
    expect(input!.carbs).toEqual([{timestampMs: at, grams: 30}]);
  });
});

describe('overrides', () => {
  const override = (
    startMs: number,
    extra: Record<string, unknown>,
  ): Record<string, unknown> => ({
    _id: `o-${startMs}`,
    eventType: 'Temporary Override',
    created_at: iso(startMs),
    reason: 'Exercise',
    enteredBy: 'Loop',
    ...extra,
  });

  it('leaves out a day with two hours or more of a scaled override', async () => {
    const {run} = setup([
      override(dayStart(4) + 5 * HOUR, {
        duration: 180,
        insulinNeedsScaleFactor: 0.7,
      }),
      // Too short to matter.
      override(dayStart(2) + 5 * HOUR, {
        duration: 60,
        insulinNeedsScaleFactor: 0.7,
      }),
      // Target only: insulin needs are not scaled.
      override(dayStart(6) + 5 * HOUR, {
        duration: 600,
        correctionRange: [140, 160],
      }),
    ]);
    const {input, outcome} = await run();
    expect(input!.days.map(day => day.startMs)).toEqual(
      [7, 6, 5, 3, 2, 1].map(dayStart),
    );
    expect(outcome).toMatchObject({
      loader: {daysExcluded: {override: 1, basalUnknown: 0}},
    });
  });

  it('runs an indefinite override until the next one and says why nothing is left', async () => {
    const {run} = setup([
      override(dayStart(7) - HOUR, {
        durationType: 'indefinite',
        insulinNeedsScaleFactor: 1.3,
      }),
    ]);
    const {input, outcome} = await run();
    expect(input).toBeUndefined();
    expect(outcome).toEqual({unavailable: 'history', detail: 'override'});
  });
});

describe('schedule time zone', () => {
  const utcMidnight = Date.UTC(2026, 5, 5, 0, 0);
  const clock = async (timeZone: string | null) =>
    (await setup([], {profiles: [profile({timeZone})]}).run()).input!
      .minuteOfDay;

  it("reads schedules in Loop's fixed pump zone, with the POSIX sign", async () => {
    expect((await clock('Etc/GMT-3'))(utcMidnight)).toBe(180);
    expect((await clock('Etc/GMT+5'))(utcMidnight)).toBe(19 * 60);
    expect((await clock('UTC+2'))(utcMidnight + 61 * 60_000)).toBe(181);
  });

  it('follows daylight saving in a named zone', async () => {
    const jerusalem = await clock('Asia/Jerusalem');
    expect(jerusalem(utcMidnight)).toBe(180);
    expect(jerusalem(Date.UTC(2026, 0, 5, 0, 30))).toBe(150);
  });

  it('uses the device zone when the profile names none', async () => {
    const device = await clock(null);
    const local = new Date(utcMidnight);
    expect(device(utcMidnight)).toBe(
      local.getHours() * 60 + local.getMinutes(),
    );
  });

  it('treats a changed pump zone as a settings change', async () => {
    const {run} = setup([], {
      profiles: [
        profile({timeZone: 'Etc/GMT-2'}),
        profile({timeZone: 'Etc/GMT-3', effectiveFromMs: dayStart(3) - HOUR}),
      ],
    });
    const {input, outcome} = await run();
    expect(input!.days.map(day => day.startMs)).toEqual([3, 2, 1].map(dayStart));
    expect(outcome).toMatchObject({loader: {scheduleTimeZone: 'Etc/GMT-3'}});
  });
});

describe('insulin model hint', () => {
  const dose = (insulinType: string, offset: number) =>
    tempBasal(dayStart(2) + offset * HOUR, 30, {rate: 1, insulinType});

  it('reports the brand Loop recorded and its peak', async () => {
    const {outcome} = await setup([dose('Fiasp', 1), dose('Fiasp', 2)]).run();
    expect(outcome).toMatchObject({
      loader: {insulinBrand: 'Fiasp', insulinPeakMinutes: 55},
    });
    const rapid = await setup([dose('Novolog', 1)]).run();
    expect(rapid.outcome).toMatchObject({loader: {insulinPeakMinutes: 75}});
  });

  it('says nothing when the brands disagree or are absent', async () => {
    const mixed = await setup([dose('Fiasp', 1), dose('Humalog', 2)]).run();
    expect(mixed.outcome).not.toHaveProperty('loader.insulinBrand');
    const none = await setup([]).run();
    expect(none.outcome).not.toHaveProperty('loader.insulinPeakMinutes');
  });
});

it('feeds the real engine input it accepts', async () => {
  const at = dayStart(3) + 6 * HOUR;
  const {run} = setup([
    tempBasal(at, 30, {rate: 0, absolute: 0, reason: 'suspend'}),
    tempBasal(at + HOUR, 30, {rate: 2, absolute: 2, amount: 1}),
  ]);
  const engine = jest.requireActual('../../src/modules/settingsSuggestions');
  mockTune.mockImplementation(engine.tuneSettings);
  // No glucose was returned, so no day can take part.
  expect((await run()).outcome).toEqual({unavailable: 'history'});
  expect(mockTune).toHaveBeenCalledTimes(1);
});
