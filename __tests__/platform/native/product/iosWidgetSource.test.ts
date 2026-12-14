import {NativeModules, Platform} from 'react-native';
import {
  clearNightscoutInstance,
  configureNightscoutInstance,
  getNightscoutConfigurationRevision,
} from 'app/api/shaniNightscoutInstances';
import {
  configureIOSWidgetSource,
  deleteIOSWidgetSource,
} from 'app/platform/native/widgets/iosWidgetSource';

const token = 'opaque-test-token';
const source = {
  baseUrl: 'https://example.invalid/nightscout',
  ownerUserId: 'synthetic-owner',
  accessToken: token,
};
const original = NativeModules.ShaniWidgets;
const configureSource = jest.fn();
const clearSnapshot = jest.fn();

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  clearSnapshot.mockReset().mockResolvedValue(undefined);
  configureSource.mockReset();
  NativeModules.ShaniWidgets = {configureSource, clearSnapshot};
  configureNightscoutInstance(source);
});

afterEach(() => {
  NativeModules.ShaniWidgets = original;
  jest.restoreAllMocks();
  clearNightscoutInstance();
});

it('passes an opaque scope and the active revision separately from the credential', () => {
  configureIOSWidgetSource(source);
  expect(configureSource).toHaveBeenCalledWith(
    source.baseUrl,
    token,
    expect.stringMatching(/^[a-f0-9]{40}$/),
    getNightscoutConfigurationRevision(),
  );
  const other = {...source, ownerUserId: 'other'};
  configureNightscoutInstance(other);
  configureIOSWidgetSource(other);
  expect(configureSource.mock.calls[0][2]).not.toBe(
    configureSource.mock.calls[1][2],
  );
  expect(configureSource.mock.calls[0][3]).not.toBe(
    configureSource.mock.calls[1][3],
  );
});

it('clears the widget for missing credentials and mismatched profiles', () => {
  configureIOSWidgetSource({...source, accessToken: null});
  configureIOSWidgetSource({...source, ownerUserId: 'other'});
  configureIOSWidgetSource({...source, baseUrl: 'https://other.invalid'});
  clearNightscoutInstance();
  configureIOSWidgetSource(source);
  expect(configureSource).not.toHaveBeenCalled();
  expect(clearSnapshot).toHaveBeenCalledTimes(4);
});

it('propagates deletion failures to account recovery', async () => {
  clearSnapshot.mockRejectedValueOnce(new Error('cleanup failed'));
  await expect(deleteIOSWidgetSource()).rejects.toThrow('cleanup failed');
  await deleteIOSWidgetSource();
  expect(clearSnapshot).toHaveBeenCalledTimes(2);
});
