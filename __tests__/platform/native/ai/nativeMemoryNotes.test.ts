import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {
  MAX_MEMORY_NOTE_LENGTH,
  MAX_MEMORY_NOTES,
  type AiMemoryNote,
} from 'app/modules/ai';
import {
  nativeMemoryNotes,
  purgeNativeMemoryNotes,
} from 'app/platform/native/ai/nativeMemoryNotes';

const mockVault = new Map<string, string>();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly'},
  getAllGenericPasswordServices: jest.fn(async () => [...mockVault.keys()]),
  getGenericPassword: jest.fn(async ({service}) => {
    const password = mockVault.get(service);
    return password === undefined ? false : {password};
  }),
  setGenericPassword: jest.fn(async (_username, password, {service}) => {
    mockVault.set(service, password);
    return {service};
  }),
  resetGenericPassword: jest.fn(async ({service}) => {
    mockVault.delete(service);
    return true;
  }),
}));

const scope = {
  productUserId: 'private-owner',
  workspaceId: 'private-workspace',
};
const other = {...scope, productUserId: 'other-owner'};
const workspace = {...scope, workspaceId: 'another'};
const first: AiMemoryNote = {
  id: 'rec-123-test',
  category: 'routine',
  text: 'אני עושה פילאטיס בימי חמישי',
  updatedAt: 12345678,
};
const second: AiMemoryNote = {
  ...first,
  id: 'rec-2',
  text: 'I prefer short answers.',
};
const {read, write} = nativeMemoryNotes;

beforeEach(async () => {
  mockVault.clear();
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

it('stores small device-only entries and a hash-only index, without enumerating services on reads', async () => {
  await write(scope, [first, second]);
  expect(mockVault.size).toBe(2);
  for (const [service, value] of mockVault) {
    expect(service.length).toBeLessThanOrEqual(160);
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'credential',
      value,
      {
        service,
        accessible: 'WhenUnlockedThisDeviceOnly',
      },
    );
    expect(service).not.toMatch(/private-|rec-/);
  }
  const keys = await AsyncStorage.getAllKeys();
  expect(keys).toHaveLength(1);
  const index = await AsyncStorage.getItem(keys[0]!);
  expect(JSON.parse(index!)).toEqual([
    expect.stringMatching(/^[0-9a-f]{64}$/),
    expect.stringMatching(/^[0-9a-f]{64}$/),
  ]);
  expect(
    JSON.stringify(jest.mocked(AsyncStorage.setItem).mock.calls),
  ).not.toMatch(/private-|rec-|פילאטיס|short answers/);
  jest.clearAllMocks();
  await expect(read(scope)).resolves.toEqual([first, second]);
  await expect(read(workspace)).resolves.toEqual([]);
  await expect(read(other)).resolves.toEqual([]);
  expect(Keychain.getAllGenericPasswordServices).not.toHaveBeenCalled();
});

it('replaces only the edited version and deletes only the intended note', async () => {
  const edited = {...first, text: 'I do Pilates on Wednesdays.'};
  await write(scope, [first, second]);
  await write(scope, [edited, second]);
  expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(3);
  expect(mockVault.size).toBe(2);
  expect([...mockVault.values()].join('')).not.toContain(first.text);
  await expect(read(scope)).resolves.toEqual([edited, second]);
  await write(scope, [second]);
  await expect(read(scope)).resolves.toEqual([second]);
  expect(mockVault.size).toBe(1);
  await write(scope, []);
  expect(mockVault.size).toBe(0);
  expect(await AsyncStorage.getAllKeys()).toHaveLength(0);
});

it('retains the prior version if the native binding silently fails or the index cannot be committed', async () => {
  await write(scope, [first]);
  jest.mocked(Keychain.setGenericPassword).mockResolvedValueOnce(false);
  await expect(write(scope, [second])).rejects.toThrow();
  await expect(read(scope)).resolves.toEqual([first]);
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk'));
  await expect(write(scope, [second])).rejects.toThrow('disk');
  expect(mockVault.size).toBe(1);
  await expect(read(scope)).resolves.toEqual([first]);
});

it('rejects missing, corrupted and foreign entries and allows explicit reset without reading them', async () => {
  await write(scope, [first]);
  const index = (await AsyncStorage.getAllKeys())[0]!;
  await write(other, [second]);
  const [local, foreign] = [...mockVault.keys()];
  mockVault.set(local!, mockVault.get(foreign!)!);
  await expect(read(scope)).rejects.toThrow();
  mockVault.delete(local!);
  await expect(read(scope)).rejects.toThrow();
  await expect(write(scope, [first, second])).rejects.toThrow();
  await AsyncStorage.setItem(index, '["bad reference"]');
  await expect(read(scope)).rejects.toThrow();
  await write(scope, []);
  await expect(read(scope)).resolves.toEqual([]);
  await expect(read(other)).resolves.toEqual([second]);
});

it('purges all workspaces and leftover entries of just the deleted owner, supports retries', async () => {
  await write(scope, [first]);
  await write(workspace, [second]);
  await write(other, [first]);
  mockVault.set('not-a-note', 'unrelated');
  await AsyncStorage.setItem('unrelated', 'unchanged');
  jest.mocked(Keychain.resetGenericPassword).mockResolvedValueOnce(false);
  await expect(purgeNativeMemoryNotes(scope.productUserId)).rejects.toThrow();
  await purgeNativeMemoryNotes(scope.productUserId);
  await expect(read(scope)).resolves.toEqual([]);
  await expect(read(workspace)).resolves.toEqual([]);
  await expect(read(other)).resolves.toEqual([first]);
  expect(mockVault.size).toBe(2);
  expect(mockVault.get('not-a-note')).toBe('unrelated');
  expect(await AsyncStorage.getItem('unrelated')).toBe('unchanged');
  await expect(AsyncStorage.getAllKeys()).resolves.toHaveLength(2);
});

it('handles the full limit, rejects out-of-range IDs, duplicates, owners and oversized notes before storing', async () => {
  const full = Array.from({length: MAX_MEMORY_NOTES}, (_, i) => ({
    ...first,
    id: 'rec-' + i,
    text: 'א'.repeat(MAX_MEMORY_NOTE_LENGTH),
  }));
  await expect(write(scope, [...full, second])).rejects.toThrow();
  await expect(
    write(scope, [{...first, text: 'x'.repeat(321)}]),
  ).rejects.toThrow();
  await expect(write(scope, [first, first])).rejects.toThrow();
  await expect(write(scope, [{...first, id: '../foo'}])).rejects.toThrow();
  await expect(write({...scope, workspaceId: ''}, [first])).rejects.toThrow();
  expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  await write(scope, full);
  await expect(read(scope)).resolves.toEqual(full);
});
