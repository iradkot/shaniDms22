import React from 'react';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {useAndroidWidgetNavigation} from 'app/platform/native/product/useAndroidWidgetNavigation';
import {decodeNativeProductNavigationIntent} from 'app/platform/native/product/productNavigationIntent';
import {
  coreDestinationRegistry,
  CORE_DESTINATION_IDS,
} from 'app/product/destinations';

const consume = jest.fn();
const open = jest.fn();
const priorBridge = NativeModules.GlucoseLiveModule;
let tree: renderer.ReactTestRenderer;
const Host = ({userId}: {userId?: string}) => {
  useAndroidWidgetNavigation(userId, open);
  return null;
};

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  NativeModules.GlucoseLiveModule = {consumeWidgetDestination: consume};
  consume.mockReset().mockResolvedValue(null);
  open.mockClear();
});
afterEach(() => {
  act(() => tree.unmount());
  NativeModules.GlucoseLiveModule = priorBridge;
  jest.restoreAllMocks();
});

it('opens today on cold launch and accepts only the four widget destinations on later taps', async () => {
  const now = new Date(2026, 11, 13, 0, 2);
  jest.spyOn(Date, 'now').mockReturnValue(now.getTime());
  consume.mockResolvedValueOnce('day-graph');
  await act(async () => {
    tree = renderer.create(<Host />);
  });
  expect(consume).not.toHaveBeenCalled();
  await act(async () => {
    tree.update(<Host userId="owner" />);
  });
  const expected = [
    CORE_DESTINATION_IDS.dayGraph,
    CORE_DESTINATION_IDS.dailyOverview,
    CORE_DESTINATION_IDS.meals,
    CORE_DESTINATION_IDS.settings,
  ];
  for (const name of [
    'daily-overview',
    'meals',
    'settings',
    'core.settings',
    '__proto__',
    null,
  ]) {
    consume.mockResolvedValueOnce(name);
    await act(async () => {
      DeviceEventEmitter.emit('widgetDestinationChanged');
    });
  }
  const destinations = open.mock.calls.map(([value]) =>
    decodeNativeProductNavigationIntent(value, coreDestinationRegistry, {
      platform: 'android',
    }),
  );
  expect(
    destinations.map(item => item?.request.destination.target.destinationId),
  ).toEqual(expected);
  const today = {kind: 'day', dayStartMs: new Date(2026, 11, 13).getTime()};
  expect(destinations.map(item => item?.request.focus)).toEqual([
    today,
    today,
    undefined,
    undefined,
  ]);
});

it('drains a missed background launch on resume and ignores a late response after sign-out', async () => {
  const listen = jest.spyOn(AppState, 'addEventListener').mockClear();
  consume.mockRejectedValueOnce(new Error('temporarily unavailable'));
  await act(async () => {
    tree = renderer.create(<Host userId="owner" />);
  });
  const resume = listen.mock.calls.find(([event]) => event === 'change')![1];
  consume.mockResolvedValueOnce('meals');
  await act(async () => {
    resume('active');
    DeviceEventEmitter.emit('widgetDestinationChanged');
  });
  expect(open).toHaveBeenCalledTimes(1);
  let resolve!: (value: string) => void;
  consume.mockReturnValueOnce(
    new Promise(done => {
      resolve = done;
    }),
  );
  await act(async () => {
    DeviceEventEmitter.emit('widgetDestinationChanged');
  });
  await act(async () => {
    tree.update(<Host />);
  });
  await act(async () => {
    resolve('day-graph');
    DeviceEventEmitter.emit('widgetDestinationChanged');
  });
  expect(open).toHaveBeenCalledTimes(1);
  expect(consume).toHaveBeenCalledTimes(4);
});
