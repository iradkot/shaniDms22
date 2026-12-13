import React from 'react';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {useWidgetNavigation} from 'app/platform/native/product/useWidgetNavigation';
import {decodeNativeProductNavigationIntent} from 'app/platform/native/product/productNavigationIntent';
import {
  coreDestinationRegistry,
  CORE_DESTINATION_IDS,
} from 'app/product/destinations';

const consume = jest.fn();
const open = jest.fn();
const priorBridge = NativeModules.GlucoseLiveModule;
const priorIOSBridge = NativeModules.ShaniWidgets;
let tree: renderer.ReactTestRenderer;
const Host = ({userId}: {userId?: string}) => {
  useWidgetNavigation(userId, open);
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
  NativeModules.ShaniWidgets = priorIOSBridge;
  jest.restoreAllMocks();
});

it.each(['android', 'ios'] as const)(
  'opens today on cold launch and routes fixed destinations on %s',
  async platform => {
    jest.replaceProperty(Platform, 'OS', platform);
    if (platform === 'ios') {
      NativeModules.GlucoseLiveModule = undefined;
      NativeModules.ShaniWidgets = {consumeWidgetDestination: consume};
    }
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
        platform,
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
  },
);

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

it('allows only the five iOS draft shortcuts, with no extra parameters or destination overrides', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  NativeModules.ShaniWidgets = {consumeWidgetDestination: consume};
  await act(async () => {
    tree = renderer.create(<Host userId="owner" />);
  });
  const shortcuts = [
    'meal-juice',
    'meal-small',
    'meal-medium',
    'meal-large',
    'meal-custom',
  ];
  for (const name of [
    ...shortcuts,
    'meal-juice?grams=30',
    'meal-other',
    'constructor',
    {mealShortcut: 'meal-custom'},
  ]) {
    consume.mockResolvedValueOnce(name);
    await act(async () => {
      DeviceEventEmitter.emit('widgetDestinationChanged');
    });
  }
  const decode = (value: unknown) =>
    decodeNativeProductNavigationIntent(value, coreDestinationRegistry, {
      platform: 'ios',
    });
  expect(open.mock.calls.map(([value]) => decode(value)?.mealShortcut)).toEqual(
    shortcuts,
  );
  const launch = open.mock.calls[0][0];
  expect(decode(launch)?.request.destination.target.destinationId).toBe(
    CORE_DESTINATION_IDS.meals,
  );
  expect(
    decode({...launch, destinationId: CORE_DESTINATION_IDS.settings}),
  ).toBeUndefined();
  expect(decode({...launch, options: {workspaceId: 'other'}})).toBeUndefined();
  expect(decode({...launch, mealShortcut: '__proto__'})).toBeUndefined();
  expect(
    decodeNativeProductNavigationIntent(launch, coreDestinationRegistry, {
      platform: 'android',
    }),
  ).toBeUndefined();
});
