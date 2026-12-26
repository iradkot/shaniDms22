import {activeContext} from 'app/product/dayGraph/explorer/eventContext';
import {
  hour,
  type Series,
  type Marker,
} from 'app/product/dayGraph/explorer/timeline';

const now = 10 * hour;
const time = (minutes: number) => now - minutes * 60000;
const meal = (minutes: number): Marker => ({
  kind: 'carb',
  time: time(minutes),
  value: 20,
  label: 'Meal',
});
const bolus = (minutes: number): Marker => ({
  ...meal(minutes),
  kind: 'bolus',
  value: 1,
});
const data: Series = {
  basal: [],
  glucose: [],
  markers: [
    bolus(380),
    meal(90),
    bolus(80),
    meal(40),
    bolus(30),
    bolus(15),
    meal(4),
    bolus(2),
    meal(-2),
  ],
  iobPoints: [{x: time(1), y: 4.51}],
  bolusPoints: [],
  splitIobPoints: [],
  cobPoints: [
    {x: time(70), y: 0},
    {x: time(5), y: 19.6},
  ],
};
it('uses each load clock, excludes future entries, and keeps overlapping boluses', () => {
  expect([...activeContext(data, now).markers]).toEqual([
    bolus(2),
    bolus(15),
    bolus(30),
    meal(40),
    bolus(80),
  ]);
});
it('does not infer bolus activity from basal alone or discard it on negative net IOB', () => {
  const snapshot = {...data, bolusPoints: [{x: time(1), y: 0, basal: 4.51}]};
  expect([...activeContext(snapshot, now).markers]).toEqual([meal(40)]);
  const negative = {
    ...data,
    iobPoints: [{x: time(1), y: -0.1}],
    bolusPoints: [
      {x: time(20), y: 0, basal: 0},
      {x: time(1), y: 0.3, basal: -0.4},
    ],
  };
  expect([...activeContext(negative, now).markers]).toEqual([
    bolus(2),
    bolus(15),
    meal(40),
  ]);
});
it('never marks events on stale or absent readings or on zero COB', () => {
  expect(activeContext(data, now + hour).markers.size).toBe(0);
  expect(
    activeContext({...data, iobPoints: [], cobPoints: [{x: now, y: 0}]}, now)
      .markers.size,
  ).toBe(0);
});
