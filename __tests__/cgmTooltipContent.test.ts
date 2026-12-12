import {cgmTooltipContent} from '../src/components/charts/CgmGraph/utils/cgmTooltipContent';
import {formatDateToLocaleTimeString as time} from '../src/utils/datetime.utils';

const bg = {sgv: 113, date: Date.parse('2026-01-10T07:03:00Z')};
const bolus = {amount: 1.2, timestamp: '2026-01-10T07:00:00Z'};
const meal = {carbs: 11.8, timestamp: bg.date + 60000};
const reading = 'BG: 113 mg/dL';
const sampleTime = 'Time: ' + time(bg.date);
const dose = '1.2u @ ' + time(bolus.timestamp);
const carbs = '12g @ ' + time(meal.timestamp);

test('reading and its own time stay together with no bolus', () => {
  expect(cgmTooltipContent(bg, [], [meal])).toMatchObject({
    rows: [reading, sampleTime],
    tooltipWidth: 160,
  });
});

test('one bolus uses the closest meal and keeps three distinct timestamps', () => {
  expect(
    cgmTooltipContent(bg, [bolus], [meal, {...meal, carbs: 24}]),
  ).toMatchObject({
    rows: [reading, 'Bolus: ' + dose, 'Carbs: ' + carbs, sampleTime],
    tooltipWidth: 240,
  });
});

test('clustered doses keep their order and count only valid meals', () => {
  const next = {...bolus, amount: 0.8};
  expect(
    cgmTooltipContent(bg, [bolus, next], [{...meal, carbs: 0}, meal]),
  ).toMatchObject({
    rows: [
      reading,
      'Boluses (2)',
      dose,
      '0.8u @ ' + time(next.timestamp),
      'Carbs (1)',
      carbs,
      sampleTime,
    ],
    tooltipWidth: 250,
  });
});

test('bolus alone never implies a glucose reading', () => {
  expect(cgmTooltipContent(null, [bolus], [])).toMatchObject({
    rows: ['Boluses (1)', dose],
    tooltipWidth: 210,
  });
});
