import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import type {DayGraphDataSource, DayGraphSnapshot} from 'app/modules/dayGraph';
import {HypoInvestigationModuleView} from 'app/product/hypoInvestigation';
import {projectLowContextRecords} from 'app/product/hypoInvestigation/useLowContextRecords';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const at = (day: number, hour: number) =>
  new Date(2026, 4, day, hour).getTime();
const now = () => at(20, 12);
const lowStarts = [at(10, 15), at(13, 15), at(16, 15)];
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const snapshot = (over: Partial<DayGraphSnapshot> = {}): DayGraphSnapshot => ({
  glucoseSamples: [],
  timelineItems: [],
  insulinEvents: lowStarts.map(start => ({
    kind: 'bolus' as const,
    timestampMs: start - HOUR,
    units: 2,
  })),
  freshness: {kind: 'fresh', fetchedAtMs: now()},
  ...over,
});

const render = async (
  contextDataSource?: DayGraphDataSource,
  starts = lowStarts,
  locale: 'en' | 'he' = 'en',
) => {
  let tree: renderer.ReactTestRenderer;
  const dataSource = {
    loadGlucoseSamples: async () =>
      starts.flatMap(start => [
        {timestampMs: start, valueMgDl: 60},
        {timestampMs: start + 5 * MIN, valueMgDl: 95},
      ]),
  };
  await act(async () => {
    tree = renderer.create(
      <HypoInvestigationModuleView
        {...(contextDataSource === undefined ? {} : {contextDataSource})}
        dataSource={dataSource}
        locale={locale}
        now={now}
        onAskAi={jest.fn()}
        onFindSimilar={jest.fn()}
        onOpenDayGraph={jest.fn()}
        thresholds={thresholds}
      />,
    );
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const has = (testID: string) =>
    tree!.root.findAllByProps({testID}).length > 0;
  const text = tree!.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat(2).join(''))
    .join('\n');
  return {tree: tree!, has, text};
};

describe('low patterns in HypoInvestigationModuleView', () => {
  it('shows counts, a notice and chips, reading each needed day once', async () => {
    const loadDayGraph = jest.fn(async () => snapshot());
    const {tree, has, text} = await render({loadDayGraph});
    expect(text).toContain('Your lows in the last 14 days');
    expect(text).toContain(
      'A bolus of 1 U or more was recorded within 3 hours before 3 of 3 lows.',
    );
    // The same bolus returned by neighbouring days is one bolus.
    expect(has('low-pattern-stacked-boluses')).toBe(false);
    expect(text).toContain('do not show what caused a low');
    expect(has('low-chip-bolus-before')).toBe(true);
    expect(loadDayGraph).toHaveBeenCalledTimes(6);
    act(() => tree.unmount());
  });

  it('says unknown when every treatment read fails', async () => {
    const {tree, has, text} = await render({
      loadDayGraph: async () => {
        throw new Error('offline');
      },
    });
    expect(text).toContain('none of the 3 lows had usable insulin records');
    expect(has('low-pattern-bolus-before')).toBe(false);
    expect(has('low-chip-unknown')).toBe(true);
    act(() => tree.unmount());
  });

  it('stays honest in Hebrew when the host has no context source', async () => {
    const {tree, text} = await render(undefined, lowStarts, 'he');
    expect(text).toContain('לא ידוע לגבי אינסולין');
    act(() => tree.unmount());
  });

  it('requests nothing and says not enough data below 3 lows', async () => {
    const loadDayGraph = jest.fn(async () => snapshot());
    const {tree, has} = await render({loadDayGraph}, lowStarts.slice(0, 2));
    expect(has('low-patterns-not-enough')).toBe(true);
    expect(has('low-chip-unknown')).toBe(false);
    expect(loadDayGraph).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('trusts treatment availability first and overall freshness otherwise', () => {
    const day = {dayStartMs: 0, dayEndMs: 24 * HOUR};
    const available = (over: Partial<DayGraphSnapshot>) =>
      projectLowContextRecords([{day, snapshot: snapshot(over)}]).coverage[0]!
        .treatmentsAvailable;
    const stale = {kind: 'stale', fetchedAtMs: 1} as const;
    const sources = {
      deviceStatus: 'unavailable',
      profile: 'available',
    } as const;
    expect(available({})).toBe(true);
    expect(available({freshness: stale})).toBe(false);
    expect(
      available({
        freshness: stale,
        dataAvailability: {...sources, treatments: 'available'},
      }),
    ).toBe(true);
    expect(
      available({dataAvailability: {...sources, treatments: 'stale'}}),
    ).toBe(false);
  });
});
