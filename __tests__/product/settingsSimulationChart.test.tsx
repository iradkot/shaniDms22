import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {Path} from 'react-native-svg';
import type {SettingsSimulation} from 'app/modules/settingsSuggestions/domain/simulationTypes';
import {
  describeSimulation,
  SettingsSimulationChart,
  SIMULATION_ALERT,
  simulationModel,
} from 'app/product/ai/SettingsSimulationChart';
import {
  ChatSettingsSimulation,
  SettingsSimulationFullScreen,
} from 'app/product/ai/SettingsSimulationFullScreen';

const points = Array.from({length: 288}, (_, i) => {
  const minute = i * 5;
  const actual = 120 + Math.round(60 * Math.sin((minute / 1440) * Math.PI));
  return {
    minute,
    actual,
    low: actual - 15,
    high: actual + 20,
    simulated: actual - 20,
  };
});
const simulation: SettingsSimulation = {
  days: 14,
  targetMin: 70,
  targetMax: 180,
  points,
  markers: [
    {minute: 0, kind: 'basalUp', value: 18},
    {minute: 900, kind: 'basalDown', value: -8},
    {minute: 720, kind: 'carbRatio', value: -10},
    {minute: 1080, kind: 'sensitivity'},
    {minute: 300, kind: 'lowRisk', value: 64},
    {minute: 715, kind: 'biggestEffect', value: -20},
  ],
  summary: {
    inRangeNow: 80,
    inRangeSimulated: 96.4,
    below70Now: 2.5,
    below70Simulated: 0.04,
  },
};

const flatten = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(flatten).join('')
    : typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : React.isValidElement<{children?: unknown}>(value)
    ? flatten(value.props.children)
    : '';
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root
    .findAllByType(Text)
    .map(node =>
      flatten(node.props.children).replace(/[\u200e\u2066\u2069]/g, ''),
    );
const render = (element: React.ReactElement) => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(element);
  });
  return tree;
};

describe('SettingsSimulationChart', () => {
  it('draws both medians, the markers, the summary and the caption', () => {
    const tree = render(
      <SettingsSimulationChart simulation={simulation} locale="en" index={2} />,
    );
    const all = texts(tree);
    expect(all).toEqual(
      expect.arrayContaining([
        'Recorded median',
        'Simulated median',
        'Target range 70–180',
        '+18%',
        '−8%',
        '64',
        'Low risk (mg/dL)',
        'Now 80%',
        'Simulated 96.4%',
        'Simulated <0.1%',
        'A model of an average day from 14 days of data. Not a forecast.',
      ]),
    );
    const paths = tree.root.findAllByType(Path);
    const dashed = paths.filter(p => p.props.strokeDasharray);
    const solid = paths.filter(
      p => p.props.fill === 'none' && !p.props.strokeDasharray,
    );
    expect(dashed).toHaveLength(1);
    expect(solid.length).toBeGreaterThan(0);
    // The low marker is the loud red, in the plot and in the legend.
    expect(
      tree.root.findAll(node => node.props.fill === SIMULATION_ALERT).length,
    ).toBeGreaterThanOrEqual(2);
    // No wide button unless the host can open the wide view.
    expect(tree.root.findAllByProps({testID: 'ai-simulation-2-wide'})).toEqual(
      [],
    );
  });

  it('keeps time left to right and describes the chart in Hebrew', () => {
    const tree = render(
      <SettingsSimulationChart simulation={simulation} locale="he" index={0} />,
    );
    const hours = texts(tree).filter(t => /^(00|06|12|18|24)$/.test(t));
    expect(hours).toEqual(['00', '06', '12', '18', '24']);
    const label = describeSimulation(simulation, 'he');
    expect(label).toContain('טווח היעד 70 עד 180');
    expect(label).toContain('זמן בטווח: עכשיו 80%, בסימולציה 96.4%');
    expect(label).toContain('05:00 סיכון להיפו 64');
    expect(label).toContain('זו לא תחזית');
    expect(
      tree.root.findByProps({accessibilityRole: 'image'}).props
        .accessibilityLabel,
    ).toBe(label);
  });

  it('shows the numbers of a touched time', () => {
    const tree = render(
      <SettingsSimulationChart simulation={simulation} locale="en" index={0} />,
    );
    const touch = tree.root.findByProps({testID: 'ai-simulation-0-plot-touch'});
    const width = touch.props.style[1].width;
    act(() => {
      touch.props.onResponderGrant({nativeEvent: {locationX: width / 2}});
    });
    const all = texts(tree).join(' | ');
    expect(all).toContain('12:00');
    expect(all).toContain('Recorded 180');
    expect(all).toContain('Simulated 160');
    expect(all).toContain('Difference −20 mg/dL');
  });

  it('draws nothing from unusable data and breaks the line at a gap', () => {
    expect(
      render(
        <SettingsSimulationChart
          simulation={{...simulation, points: points.slice(0, 1)}}
          locale="en"
          index={0}
        />,
      ).toJSON(),
    ).toBeNull();
    const gappy = {
      ...simulation,
      points: points.filter(p => p.minute < 600 || p.minute >= 700),
    };
    expect(simulationModel(gappy)?.points).toHaveLength(268);
    const tree = render(
      <SettingsSimulationChart simulation={gappy} locale="en" index={0} />,
    );
    const dashed = tree.root
      .findAllByType(Path)
      .find(p => p.props.strokeDasharray)!;
    expect(String(dashed.props.d).match(/M/g)).toHaveLength(2);
  });
});

describe('SettingsSimulationFullScreen', () => {
  it('names every marker, turns a portrait screen and closes', () => {
    const onClose = jest.fn();
    const tree = render(
      <SettingsSimulationFullScreen
        simulation={simulation}
        locale="en"
        visible
        rotate="always"
        onClose={onClose}
      />,
    );
    expect(texts(tree)).toEqual(
      expect.arrayContaining([
        'Basal +18%',
        'Basal −8%',
        'Carb ratio −10%',
        'Sensitivity',
        'Low risk 64 mg/dL',
        'Biggest effect −20 mg/dL',
        'Tap or move over the chart to read a time.',
      ]),
    );
    const frame = tree.root.findByProps({testID: 'ai-simulation-wide-frame'});
    expect(JSON.stringify(frame.props.style)).toContain('90deg');
    act(() => {
      tree.root
        .findByProps({testID: 'ai-simulation-wide-close'})
        .props.onPress();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens from the inline button', () => {
    const tree = render(
      <ChatSettingsSimulation simulation={simulation} locale="he" index={1} />,
    );
    expect(tree.root.findAllByProps({testID: 'ai-simulation-wide'})).toEqual(
      [],
    );
    act(() => {
      tree.root.findByProps({testID: 'ai-simulation-1-wide'}).props.onPress();
    });
    expect(
      tree.root.findAllByProps({testID: 'ai-simulation-wide'}).length,
    ).toBeGreaterThan(0);
  });
});
