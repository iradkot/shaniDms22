import React from 'react';
import {Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import renderer, {act} from 'react-test-renderer';
import {useAndroidWidgetSettings} from 'app/containers/MainTabsNavigator/Containers/Settings/useAndroidWidgetSettings';
import {
  setAndroidWidgetChartStyle,
  setAndroidWidgetLiveModeEnabled,
  setAndroidWidgetRangeHours,
} from 'app/services/androidGlucoseLiveSurface';

jest.mock('app/services/androidGlucoseLiveSurface', () => ({
  setAndroidWidgetChartStyle: jest.fn(),
  setAndroidWidgetLiveModeEnabled: jest.fn(),
  setAndroidWidgetRangeHours: jest.fn(),
}));

let settings: ReturnType<typeof useAndroidWidgetSettings>;
let tree: renderer.ReactTestRenderer;
const key = 'settings.widget.v1';
function Screen() {
  settings = useAndroidWidgetSettings();
  return null;
}

async function open() {
  await act(async () => {
    tree = renderer.create(<Screen />);
  });
}

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await AsyncStorage.clear();
  jest.clearAllMocks();
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});

it('preserves a disabled live mode and merges rapid range and style changes', async () => {
  await AsyncStorage.setItem(
    key,
    JSON.stringify({liveMode: false, rangeHours: 7}),
  );
  await open();
  expect(setAndroidWidgetLiveModeEnabled).toHaveBeenCalledWith(false);
  expect(setAndroidWidgetRangeHours).toHaveBeenCalledWith(3);
  expect(setAndroidWidgetChartStyle).toHaveBeenCalledWith('line');
  await act(async () => {
    settings.updateWidget({rangeHours: 1});
    settings.updateWidget({chartStyle: 'points'});
  });
  expect(settings.widget).toEqual({
    liveMode: false,
    rangeHours: 1,
    chartStyle: 'points',
  });
  expect(JSON.parse((await AsyncStorage.getItem(key))!)).toEqual(
    settings.widget,
  );
  expect(setAndroidWidgetLiveModeEnabled).toHaveBeenCalledTimes(1);
  expect(setAndroidWidgetRangeHours).toHaveBeenLastCalledWith(1);
  expect(setAndroidWidgetChartStyle).toHaveBeenLastCalledWith('points');
});

it('saves the two-hour default and restores it when settings reopen', async () => {
  await open();
  await act(async () => {
    settings.updateWidget({rangeHours: 2});
  });
  expect(setAndroidWidgetRangeHours).toHaveBeenLastCalledWith(2);
  act(() => tree.unmount());
  jest.clearAllMocks();
  await open();
  expect(settings.widget?.rangeHours).toBe(2);
  expect(setAndroidWidgetRangeHours).toHaveBeenCalledWith(2);
});

it('recovers malformed preferences using the same defaults as first use', async () => {
  await AsyncStorage.setItem(key, '{');
  await open();
  expect(settings.widget).toEqual({
    liveMode: true,
    rangeHours: 3,
    chartStyle: 'line',
  });
});

it('leaves the Android service untouched on other platforms', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await open();
  expect(settings.widget).toBeUndefined();
  expect(setAndroidWidgetLiveModeEnabled).not.toHaveBeenCalled();
});
