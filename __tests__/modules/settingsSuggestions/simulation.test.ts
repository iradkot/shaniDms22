import {
  simulateSettings,
  SIMULATION_CEILING_MGDL,
  SIMULATION_FLOOR_MGDL,
  type SimulationInput,
} from '../../../src/modules/settingsSuggestions/domain/simulation';
import type {SettingsSimulation} from '../../../src/modules/settingsSuggestions/domain/simulationTypes';

const STEP = 300_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5);
const minuteOfDay = (ms: number) => Math.floor(ms / 60_000) % 1440;
const flat = (value: number) => Array.from({length: 24}, () => value);
const hours = (value: (hour: number) => number) =>
  Array.from({length: 24}, (_, hour) => value(hour));

/** Seven days. Each day sits a fixed step from the middle one. */
function history(
  level: (minute: number) => number,
  spread = 5,
  days = 7,
): SimulationInput['glucose'] {
  const glucose: {timestampMs: number; mgdl: number}[] = [];
  for (let day = 0; day < days; day++) {
    for (let slot = 0; slot < 288; slot++) {
      glucose.push({
        timestampMs: START + day * DAY + slot * STEP,
        mgdl: level(slot * 5) + (day - (days - 1) / 2) * spread,
      });
    }
  }
  return glucose;
}

function input(over: Partial<SimulationInput> = {}): SimulationInput {
  return {
    days: 7,
    glucose: history(() => 120),
    carbs: [],
    basal: {current: flat(1), suggested: flat(1)},
    isf: [{minutes: 0, current: 50, suggested: 50}],
    carbRatio: [{minutes: 0, current: 10, suggested: 10}],
    diaHours: 6,
    minuteOfDay,
    targetMin: 70,
    targetMax: 180,
    ...over,
  };
}

const run = (over: Partial<SimulationInput> = {}) => {
  const result = simulateSettings(input(over));
  if (!result) {
    throw new Error('expected a simulation');
  }
  return result;
};
const deltaAt = (result: SettingsSimulation, minute: number) => {
  const point = result.points.find(item => item.minute === minute)!;
  return point.simulated - point.actual;
};
const kinds = (result: SettingsSimulation, kind: string) =>
  result.markers.filter(marker => marker.kind === kind);

describe('simulateSettings', () => {
  it('builds the median day with its quartiles', () => {
    const result = run({glucose: history(minute => 100 + minute / 20, 10)});
    expect(result.days).toBe(7);
    expect(result.points).toHaveLength(288);
    expect(result.points.map(point => point.minute)).toEqual(
      Array.from({length: 288}, (_, slot) => slot * 5),
    );
    // Days sit at -30, -20, ... +30 around the middle one.
    expect(result.points[0]).toMatchObject({actual: 100, low: 85, high: 115});
    expect(result.points[240]).toMatchObject({actual: 160, low: 145});
  });

  it('changes nothing when the settings do not change', () => {
    const result = run({
      glucose: history(minute => 60 + minute / 8),
      carbs: [{timestampMs: START + 12 * HOUR, grams: 60}],
    });
    for (const point of result.points) {
      expect(point.simulated).toBe(point.actual);
    }
    expect(result.markers).toEqual([]);
    expect(result.summary.inRangeSimulated).toBe(result.summary.inRangeNow);
    expect(result.summary.below70Simulated).toBe(result.summary.below70Now);
    expect(result.summary.below70Now).toBeGreaterThan(0);
  });

  it('lowers the night and morning with the delay of the insulin curve', () => {
    const result = run({
      basal: {
        current: flat(1),
        suggested: hours(hour => (hour < 6 ? 1.2 : 1)),
      },
    });
    // Insulin given from midnight has done almost nothing by 00:30.
    expect(Math.abs(deltaAt(result, 30))).toBeLessThan(1);
    expect(deltaAt(result, 120)).toBeLessThan(-2);
    // The effect keeps building all night.
    expect(deltaAt(result, 240)).toBeLessThan(deltaAt(result, 120));
    expect(deltaAt(result, 360)).toBeLessThan(deltaAt(result, 240));
    // It outlasts the change by hours, then fades.
    expect(deltaAt(result, 480)).toBeLessThan(-10);
    expect(Math.abs(deltaAt(result, 900))).toBeLessThan(1);
    expect(Math.abs(deltaAt(result, 1380))).toBeLessThan(0.5);
    for (const point of result.points) {
      expect(point.simulated).toBeLessThanOrEqual(point.actual);
    }

    expect(kinds(result, 'basalUp')).toEqual([
      {minute: 0, kind: 'basalUp', value: 20},
    ]);
    const [biggest] = kinds(result, 'biggestEffect');
    // Around the end of the raised hours, not at their start.
    expect(biggest!.minute).toBeGreaterThanOrEqual(330);
    expect(biggest!.minute).toBeLessThanOrEqual(450);
    expect(biggest!.value).toBeLessThan(-10);
    expect(kinds(result, 'lowRisk')).toEqual([]);
  });

  it('settles instead of falling for ever, because Loop gives less', () => {
    const result = run({basal: {current: flat(1), suggested: flat(1.2)}});
    const first = deltaAt(result, 0);
    // Open loop, 0.2 U/h at 50 mg/dL per U is 240 mg/dL lower every day.
    expect(first).toBeLessThan(-10);
    expect(first).toBeGreaterThan(-40);
    for (const point of result.points) {
      expect(point.simulated - point.actual).toBeCloseTo(first, 1);
    }
  });

  it('raises glucose when basal goes down, and marks each run of hours', () => {
    const result = run({
      basal: {
        current: flat(1),
        suggested: hours(hour =>
          hour >= 3 && hour < 6 ? 0.8 : hour >= 14 && hour < 16 ? 1.1 : 1,
        ),
      },
    });
    expect(deltaAt(result, 360)).toBeGreaterThan(5);
    expect(deltaAt(result, 960)).toBeLessThan(-2);
    expect(kinds(result, 'basalDown')).toEqual([
      {minute: 180, kind: 'basalDown', value: -20},
    ]);
    expect(kinds(result, 'basalUp')).toEqual([
      {minute: 840, kind: 'basalUp', value: 10},
    ]);
  });

  it('marks a low risk only when the change is large enough', () => {
    const night = (percent: number) =>
      run({
        glucose: history(() => 100, 8),
        basal: {
          current: flat(1),
          suggested: hours(hour => (hour < 6 ? 1 + percent / 100 : 1)),
        },
      });
    // The lower quartile of the recorded day is 88.
    expect(kinds(night(5), 'lowRisk')).toEqual([]);
    const result = night(20);
    const lows = kinds(result, 'lowRisk');
    expect(lows).toHaveLength(1);
    expect(lows[0]!.value).toBeLessThan(70);
    expect(lows[0]!.minute).toBeGreaterThan(180);
    expect(lows[0]!.minute).toBeLessThan(540);
    // The median itself stays above 70: the marker comes from the quartile.
    expect(result.summary.below70Simulated).toBe(0);
  });

  it('counts simulated time below 70 in the summary', () => {
    const result = run({
      glucose: history(() => 85, 2),
      basal: {current: flat(1), suggested: flat(1.2)},
    });
    expect(result.summary).toEqual({
      inRangeNow: 100,
      inRangeSimulated: 0,
      below70Now: 0,
      below70Simulated: 100,
    });
    expect(kinds(result, 'lowRisk')).toHaveLength(1);
  });

  it('does not blame the settings for a low they do not make worse', () => {
    const result = run({
      glucose: history(() => 66, 2),
      basal: {current: flat(1), suggested: flat(0.9)},
    });
    expect(result.summary.below70Now).toBe(100);
    expect(kinds(result, 'lowRisk')).toEqual([]);
  });

  it('adds the extra meal insulin of a stronger carb ratio after the meal', () => {
    const carbs = Array.from({length: 7}, (_, day) => ({
      timestampMs: START + day * DAY + 12 * HOUR,
      grams: 60,
    }));
    const ratio = [{minutes: 0, current: 10, suggested: 8}];
    const result = run({carbs, carbRatio: ratio});
    expect(deltaAt(result, 715)).toBe(0);
    expect(deltaAt(result, 840)).toBeLessThan(-15);
    // 1.5 U more at 50 mg/dL per U would be 75 lower with no Loop.
    expect(deltaAt(result, 900)).toBeGreaterThan(-75);
    expect(kinds(result, 'carbRatio')).toEqual([
      {minute: 0, kind: 'carbRatio', value: -20},
    ]);
    const [biggest] = kinds(result, 'biggestEffect');
    expect(biggest!.minute).toBeGreaterThan(780);
    expect(biggest!.minute).toBeLessThan(960);

    // A meal logged on one day in seven weighs a seventh as much.
    const once = run({carbs: carbs.slice(0, 1), carbRatio: ratio});
    expect(deltaAt(once, 780)).toBeGreaterThan(deltaAt(result, 780));
    expect(deltaAt(once, 780)).toBeLessThan(0);
  });

  it('scales the distance from the correction target with sensitivity', () => {
    const isf = [{minutes: 0, current: 50, suggested: 40}];
    const high = run({
      glucose: history(() => 160),
      isf,
      correctionTargetMgdl: 110,
    });
    // Loop holds glucose 50 above target; at 40/50 of the ISF it holds 40.
    expect(deltaAt(high, 600)).toBeCloseTo(-10, 0);
    expect(kinds(high, 'sensitivity')).toEqual([
      {minute: 0, kind: 'sensitivity', value: -20},
    ]);
    const onTarget = run({
      glucose: history(() => 110),
      isf,
      correctionTargetMgdl: 110,
    });
    expect(deltaAt(onTarget, 600)).toBe(0);
  });

  it('keeps simulated values inside the physiological bounds', () => {
    const drop = run({
      glucose: history(() => 48, 1),
      basal: {current: flat(2), suggested: flat(4)},
    });
    const rise = run({
      glucose: history(() => 390, 1),
      basal: {current: flat(2), suggested: flat(0)},
    });
    expect(Math.min(...drop.points.map(point => point.simulated))).toBe(
      SIMULATION_FLOOR_MGDL,
    );
    expect(Math.max(...rise.points.map(point => point.simulated))).toBe(
      SIMULATION_CEILING_MGDL,
    );
    for (const result of [drop, rise]) {
      for (const marker of result.markers) {
        expect(marker.minute).toBeGreaterThanOrEqual(0);
        expect(marker.minute).toBeLessThan(1440);
      }
      for (const value of Object.values(result.summary)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });

  it('is deterministic and ignores the order of the readings', () => {
    const base = input({
      glucose: history(minute => 110 + 30 * Math.sin(minute / 229)),
      basal: {current: flat(1), suggested: hours(hour => 1 + (hour % 5) / 50)},
      carbs: [{timestampMs: START + 8 * HOUR, grams: 45}],
      carbRatio: [{minutes: 0, current: 10, suggested: 9}],
    });
    const first = simulateSettings(base);
    expect(simulateSettings(base)).toEqual(first);
    expect(
      simulateSettings({...base, glucose: [...base.glucose].reverse()}),
    ).toEqual(first);
    for (const point of first!.points) {
      expect(Number.isFinite(point.simulated)).toBe(true);
    }
  });

  it('leaves out slots without readings and still simulates the rest', () => {
    const glucose = history(() => 120).filter(reading => {
      const minute = minuteOfDay(reading.timestampMs);
      return minute < 600 || minute >= 720;
    });
    const result = run({
      glucose,
      basal: {current: flat(1), suggested: flat(1.1)},
    });
    expect(result.points).toHaveLength(288 - 24);
    expect(result.points.some(point => point.minute === 660)).toBe(false);
    expect(deltaAt(result, 780)).toBeLessThan(-5);
  });

  it('returns null when the history or the settings are not usable', () => {
    expect(simulateSettings(input({days: 2}))).toBeNull();
    expect(simulateSettings(input({glucose: []}))).toBeNull();
    // Six hours of the day never have a reading.
    expect(
      simulateSettings(
        input({
          glucose: history(() => 120).filter(
            reading => minuteOfDay(reading.timestampMs) >= 360,
          ),
        }),
      ),
    ).toBeNull();
    // One reading per slot is not a median.
    expect(
      simulateSettings(input({glucose: history(() => 120, 5, 1)})),
    ).toBeNull();
    expect(
      simulateSettings(
        input({basal: {current: flat(1).slice(1), suggested: flat(1)}}),
      ),
    ).toBeNull();
    expect(simulateSettings(input({isf: []}))).toBeNull();
    expect(
      simulateSettings(input({isf: [{minutes: 0, current: 50, suggested: 0}]})),
    ).toBeNull();
    expect(simulateSettings(input({targetMin: 180, targetMax: 70}))).toBeNull();
  });
});
