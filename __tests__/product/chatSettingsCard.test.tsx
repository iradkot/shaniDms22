import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import type {SettingsSuggestion} from '../../src/modules/settingsSuggestions';
import {
  ChatSettingsCard,
  ChatSettingsOffer,
  pickStartHere,
} from '../../src/product/ai/ChatSettingsCard';

jest.mock('../../src/contexts/ThemeSettingsContext', () => ({
  useThemeSettings: () => ({themeId: 'calmBlue'}),
}));

const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
const block = (
  from: number,
  until: number,
  current: number,
  suggested: number,
) => ({
  from: hour(from),
  until: hour(until),
  current,
  suggested,
});
const suggestion: SettingsSuggestion = {
  startDate: '2026-12-01',
  endDate: '2026-12-14',
  daysUsed: 14,
  daysRequested: 14,
  basal: [
    block(0, 5, 0.8, 0.95),
    block(5, 8, 0.95, 0.95),
    block(8, 9, 0.95, 0.8),
    block(9, 10, 0.95, 0.75),
    block(10, 11, 0.95, 0.8),
    block(11, 12, 0.95, 0.9),
    block(12, 24, 0.95, 0.95),
  ],
  dailyBasal: {current: 22.05, suggested: 22.25},
  isfUnit: 'mg/dL/U',
  isf: [block(0, 24, 45, 45)],
  isfSamples: 80,
  carbRatio: [block(0, 17, 10, 8.5), block(17, 24, 9, 9)],
  meals: 14,
  limits: ['capped'],
};

const text = (node: renderer.ReactTestInstance): string =>
  node.children
    .map(child => (typeof child === 'string' ? child : text(child)))
    .join('');
const render = (element: React.ReactElement) => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(element);
  });
  const find = (testID: string) =>
    tree.root.findAll(
      node => node.props.testID === testID && typeof node.type === 'string',
    );
  const press = (testID: string) =>
    act(() =>
      tree.root
        .findAll(node => node.props.testID === testID)[0]!
        .props.onPress(),
    );
  return {tree, find, press};
};

describe('pickStartHere', () => {
  it('ranks by change weighted by hours, one window per setting', () => {
    const start = pickStartHere(suggestion);
    expect(start).toEqual({
      kind: 'picks',
      picks: [
        {
          kind: 'carb',
          from: '00:00',
          until: '17:00',
          current: 10,
          low: 8.5,
          high: 8.5,
          percents: [-15, -15],
        },
        {
          kind: 'basal',
          from: '00:00',
          until: '05:00',
          current: 0.8,
          low: 0.95,
          high: 0.95,
          percents: [19, 19],
        },
      ],
    });
  });

  it('joins basal hours only within one pump step and only shows table values', () => {
    const start = pickStartHere({
      ...suggestion,
      basal: [
        block(0, 8, 0.95, 0.95),
        ...suggestion.basal.slice(2, 6),
        block(12, 24, 0.95, 0.95),
      ],
      carbRatio: [block(0, 24, 10, 10)],
    });
    // 08–11 holds 0.8, 0.75, 0.8. The 0.9 hour is two steps from 0.75.
    expect(start).toEqual({
      kind: 'picks',
      picks: [
        {
          kind: 'basal',
          from: '08:00',
          until: '11:00',
          current: 0.95,
          low: 0.75,
          high: 0.8,
          percents: [-16, -21],
        },
      ],
    });
  });

  it('holds back when the data is thin', () => {
    expect(pickStartHere({...suggestion, limits: ['fewDays']}).kind).toBe(
      'fewDays',
    );
    const start = pickStartHere({...suggestion, limits: ['fewMeals']});
    expect(
      start.kind === 'picks' && start.picks.map(pick => pick.kind),
    ).toEqual(['basal']);
    expect(
      pickStartHere({
        ...suggestion,
        basal: [block(0, 24, 0.95, 0.95)],
        limits: ['noCarbs'],
      }).kind,
    ).toBe('thinData');
    expect(
      pickStartHere({
        ...suggestion,
        basal: [block(0, 24, 0.95, 0.95)],
        carbRatio: [block(0, 24, 10, 10)],
      }).kind,
    ).toBe('none');
  });
});

describe('ChatSettingsCard', () => {
  it('leads with the bottom line in Hebrew and keeps the table behind a toggle', () => {
    const onTurnOff = jest.fn();
    const {find, press} = render(
      <ChatSettingsCard
        value={suggestion}
        locale="he"
        index={2}
        onTurnOff={onTurnOff}
      />,
    );
    expect(find('ai-settings-2')).toHaveLength(1);
    const first = text(find('ai-settings-2-start-0')[0]!);
    expect(first).toContain('יחס פחמימות');
    expect(first).toContain('להוריד מ־10 ל־8.5 גרם/יח׳');
    const second = text(find('ai-settings-2-start-1')[0]!);
    expect(second).toContain('להעלות מ־0.8 ל־0.95 יח׳/שעה');
    expect(text(find('ai-settings-2-start')[0]!)).toContain('מחכים 3 ימים');
    expect(find('ai-settings-2-spark')).toHaveLength(1);
    expect(find('ai-settings-2-chart')).toHaveLength(0);
    expect(find('ai-settings-2-open-chart')).toHaveLength(0);
    expect(find('ai-settings-2-limits')).toHaveLength(1);
    expect(find('ai-settings-2-table')).toHaveLength(0);

    const toggle = find('ai-settings-2-all')[0]!;
    expect(text(toggle)).toContain('6 שינויים');
    press('ai-settings-2-all');
    expect(find('ai-settings-2-table')).toHaveLength(1);
    expect(find('ai-settings-2-basal')).toHaveLength(1);
    expect(find('ai-settings-2-isf')).toHaveLength(1);
    expect(find('ai-settings-2-carb')).toHaveLength(1);

    press('ai-settings-2-off');
    expect(onTurnOff).toHaveBeenCalledTimes(1);
  });

  it('mounts the chart slot, evidence and the wide chart action in English', () => {
    const onOpenChart = jest.fn();
    const {find, press} = render(
      <ChatSettingsCard
        value={suggestion}
        locale="en"
        index={0}
        evidence={['Glucose rose on 11 of 14 nights.', ' ']}
        chart={<Text testID="simulation">chart</Text>}
        onOpenChart={onOpenChart}
      />,
    );
    expect(text(find('ai-settings-0-start-0')[0]!)).toContain(
      'Lower from 10 to 8.5 g/U',
    );
    expect(text(find('ai-settings-0-evidence')[0]!)).toContain(
      'Glucose rose on 11 of 14 nights.',
    );
    // The blank evidence line is dropped.
    expect(text(find('ai-settings-0-evidence')[0]!).split('•')).toHaveLength(2);
    expect(text(find('ai-settings-0-chart')[0]!)).toBe('chart');
    expect(find('ai-settings-0-off')).toHaveLength(0);
    press('ai-settings-0-open-chart');
    expect(onOpenChart).toHaveBeenCalledTimes(1);
  });

  it('accepts children as the chart slot and says so when days are few', () => {
    const {find} = render(
      <ChatSettingsCard
        value={{...suggestion, daysUsed: 4, limits: ['fewDays']}}
        locale="he"
        index={1}>
        <Text>sim</Text>
      </ChatSettingsCard>,
    );
    expect(text(find('ai-settings-1-chart')[0]!)).toBe('sim');
    expect(text(find('ai-settings-1-start')[0]!)).toContain('רק 4 ימים שמישים');
    expect(find('ai-settings-1-start-0')).toHaveLength(0);
  });

  it('renders nothing for a card that fails validation', () => {
    const {tree} = render(
      <ChatSettingsCard
        value={{...suggestion, basal: []}}
        locale="he"
        index={0}
      />,
    );
    expect(tree.toJSON()).toBeNull();
  });
});

describe('ChatSettingsOffer', () => {
  it('keeps the full warning and enables only after the tick', async () => {
    const onAccept = jest.fn(async () => undefined);
    const {tree, find} = render(
      <ChatSettingsOffer
        locale="he"
        index={5}
        busy={false}
        onAccept={onAccept}
      />,
    );
    expect(JSON.stringify(tree.toJSON())).toContain(
      'שינוי הגדרות אינסולין עלול לגרום להיפו או להיפר',
    );
    const control = (id: string) =>
      tree.root.findAll(node => node.props.testID === id)[0]!.props;
    expect(find('ai-settings-offer-5')).toHaveLength(1);
    expect(control('ai-settings-offer-5-enable').disabled).toBe(true);
    act(() => control('ai-settings-offer-5-check').onPress());
    expect(control('ai-settings-offer-5-enable').disabled).toBe(false);
    await act(async () => control('ai-settings-offer-5-enable').onPress());
    expect(onAccept).toHaveBeenCalledTimes(1);
  });
});
