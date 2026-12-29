import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Pressable, Text} from 'react-native';
import type {ClinicQuestion} from 'app/modules/clinicReport';
import type {TrendsPeriod} from 'app/modules/trends';
import {ClinicReportView} from 'app/product/clinicReport';
import type {ClinicReportViewProps} from 'app/product/clinicReport';
import {questionText} from 'app/product/clinicReport/clinicReportCopy';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 4, 20, 12);
const now = () => NOW;

const samples = (period: TrendsPeriod, everyMs = 300_000) => {
  const result = [];
  for (let at = period.startMs; at < period.endMs; at += everyMs) {
    result.push({timestampMs: at, valueMgDl: 120});
  }
  return result;
};

const flatten = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(flatten).join('')
    : typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : '';
const text = (tree: renderer.ReactTestRenderer): string =>
  tree.root
    .findAllByType(Text)
    .map(node => flatten(node.props.children))
    .join('\n');
const has = (tree: renderer.ReactTestRenderer, testID: string): boolean =>
  tree.root.findAll(node => node.props.testID === testID).length > 0;

const render = async (props: Partial<ClinicReportViewProps>) => {
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <ClinicReportView
        dataSource={{loadGlucoseSamples: async period => samples(period)}}
        locale="en"
        now={now}
        timeZoneOffsetMinutes={0}
        {...props}
      />,
    );
  });
  return tree!;
};
const press = (tree: renderer.ReactTestRenderer, testID: string) =>
  act(async () => {
    tree.root
      .findAllByType(Pressable)
      .find(node => node.props.testID === testID)!
      .props.onPress();
  });

describe('ClinicReportView', () => {
  it('shows period, days, and coverage, and reloads for a new period', async () => {
    const loadGlucoseSamples = jest.fn(async (period: TrendsPeriod) =>
      samples(period),
    );
    const tree = await render({dataSource: {loadGlucoseSamples}});
    expect(text(tree)).toContain('Last 14 full days');
    expect(text(tree)).toContain('06 May 2026 – 19 May 2026');
    expect(text(tree)).toContain(
      '100% data coverage · 14 of 14 days with data',
    );
    expect(has(tree, 'clinic-report-card-coverage-caveat')).toBe(false);
    // Native has no print path.
    expect(has(tree, 'clinic-report-print')).toBe(false);

    await press(tree, 'clinic-report-days-90');
    const period = loadGlucoseSamples.mock.calls[loadGlucoseSamples.mock.calls.length - 1]![0];
    expect(period.endMs - period.startMs).toBe(90 * DAY_MS);
    expect(text(tree)).toContain('90 of 90 days with data');
    act(() => tree.unmount());
  });

  it.each(['en', 'he'] as const)(
    'shows the coverage caveat under 70%% in %s',
    async locale => {
      const tree = await render({
        locale,
        dataSource: {
          loadGlucoseSamples: async period => samples(period, 600_000),
        },
      });
      expect(has(tree, 'clinic-report-card-coverage-caveat')).toBe(true);
      expect(has(tree, 'clinic-report-question-data-gaps')).toBe(true);
      act(() => tree.unmount());
    },
  );

  it('keeps the report when settings history fails', async () => {
    const tree = await render({
      settingsChanges: {loadChanges: () => Promise.reject(new Error('x'))},
    });
    expect(text(tree)).toContain('Settings history is not available');
    expect(has(tree, 'clinic-report-card-tir')).toBe(true);
    act(() => tree.unmount());
  });

  it('offers a retry when glucose fails, and discloses a different app range', async () => {
    let fail = true;
    const tree = await render({
      appThresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 140,
        highMaxMgDl: 250,
      },
      dataSource: {
        loadGlucoseSamples: async period => {
          if (fail) {
            throw new Error('offline');
          }
          return samples(period);
        },
      },
    });
    expect(has(tree, 'clinic-report-error')).toBe(true);
    fail = false;
    await press(tree, 'clinic-report-retry');
    expect(text(tree)).toContain('target range set in the app is 70–140');
    act(() => tree.unmount());
  });

  it('phrases every template as a question, without advice', () => {
    const block = {
      startHour: 0,
      endHour: 4,
      percent: 8,
      daysAffected: 5,
      daysWithReadings: 14,
    };
    const questions: readonly ClinicQuestion[] = [
      {kind: 'data-gaps', coveragePercent: 50},
      {kind: 'recurring-lows', block},
      {kind: 'recurring-highs', block},
      {kind: 'settings-changes', count: 1},
      {kind: 'settings-changes', count: 2},
      {kind: 'variability', cvPercent: 41},
      {kind: 'open-focus'},
    ];
    questions.forEach(question => {
      const english = questionText(question, 'en');
      expect(english).toMatch(/\?$/);
      expect(english).not.toMatch(
        /increase|decrease|raise|reduce|should|dose|\bunits?\b/i,
      );
      expect(questionText(question, 'he')).toMatch(/\?$/);
    });
    expect(questionText(questions[1]!, 'en')).toBe(
      'Lows recurred between 00:00 and 04:00 on 5 of 14 nights with readings. What could explain them?',
    );
  });
});
