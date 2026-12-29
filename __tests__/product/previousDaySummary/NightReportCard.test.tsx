import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {buildNightReport} from 'app/modules/previousDaySummary';
import {NightReportCard} from 'app/product/previousDaySummary/NightReportCard';

const startMs = new Date(2026, 6, 29, 22).getTime();
const endMs = new Date(2026, 6, 30, 6).getTime();
const render = (
  locale: 'en' | 'he',
  value: (hoursIntoNight: number) => number,
  untilMs = endMs,
) => {
  const samples = Array.from({length: 96}, (_, index) => ({
    timestampMs: startMs + index * 300_000,
    valueMgDl: value(index / 12),
  }));
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <NightReportCard
        locale={locale}
        report={buildNightReport({
          nominalPeriod: {startMs, endMs},
          period: {startMs, endMs: untilMs},
          expectedSampleIntervalMs: 300_000,
          thresholds: {
            veryLowMaxMgDl: 54,
            targetMinMgDl: 70,
            targetMaxMgDl: 180,
            highMaxMgDl: 250,
          },
          samples: samples.filter(sample => sample.timestampMs < untilMs),
        })}
      />,
    );
  });
  const text = tree.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat(Infinity).join(''))
    .join('\n')
    .replace(/[\u2066\u2069]/g, '');
  act(() => tree.unmount());
  return text;
};

describe('NightReportCard', () => {
  it('states the first low, the lowest value and the morning rise', () => {
    const text = render('en', hours =>
      hours >= 4 && hours < 4.5 ? 60 : hours >= 7.5 ? 150 : 110,
    );
    expect(text).toContain('One period of low glucose, starting at 02:00');
    expect(text).toContain('30 min');
    expect(text).toContain('Early morning rise: +40 mg/dL');
    expect(text).toContain('96 of 96 expected readings, 100% coverage');
    expect(text).not.toMatch(/basal|dawn/i);
  });

  it('describes a steady night in Hebrew', () => {
    expect(render('he', () => 120)).toContain('הלילה נשאר בטווח');
  });

  it('withholds findings while the night is in progress', () => {
    const text = render('en', () => 60, startMs + 4 * 3_600_000);
    expect(text).toContain('The night is still in progress');
    expect(text).not.toContain('low glucose');
  });
});
