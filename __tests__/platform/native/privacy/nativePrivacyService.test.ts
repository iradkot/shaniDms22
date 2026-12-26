import AsyncStorage from '@react-native-async-storage/async-storage';
import {PRIVACY_POLICY_VERSION, registerPrivacySession} from '../../../../src/modules/privacy';

const mockAuth: {currentUser: {uid: string} | null} = {currentUser: {uid: 'owner-A'}};
const mockRequest = jest.fn();
const mockPrepare = jest.fn();
const mockPurgeProfiles = jest.fn(async (..._args: unknown[]) => {});
const mockPurgeCaches = jest.fn(async (..._args: unknown[]) => {});
const mockBlockImages = jest.fn(async (..._args: unknown[]) => {});
const mockPurgeNotes = jest.fn(async (..._args: unknown[]) => {});
const mockRemoveSecret = jest.fn(async (..._args: unknown[]) => {});
const mockClearSource = jest.fn();
const mockNativeCleanup = jest.fn(async (..._args: unknown[]) => {});
const mockBlockLocal = jest.fn(async (..._args: unknown[]) => {});
const mockTerminate = jest.fn(async () => {});
const mockClearPersistence = jest.fn(async () => {});
const mockSignOut = jest.fn(async () => {mockAuth.currentUser = null;});
const sourceIdentity = 'c'.repeat(40);
const receipt = 'a'.repeat(64);
const cloudConsent = {policyVersion: PRIVACY_POLICY_VERSION, cloudSync: true, aiProcessing: true, updatedAtMs: 1};

jest.mock('@react-native-firebase/auth', () => ({getAuth: () => mockAuth, signOut: () => mockSignOut()}));
jest.mock('@react-native-firebase/firestore', () => ({getFirestore: () => ({}), terminate: () => mockTerminate(), clearPersistence: () => mockClearPersistence()}));
jest.mock('../../../../src/services/backend/nativeAuthenticatedBackendClient', () => ({nativeAuthenticatedBackendClient: {requestJson: (...args: unknown[]) => mockRequest(...args)}}));
jest.mock('../../../../src/platform/native/ai/nativeMemoryNotes', () => ({purgeNativeMemoryNotes: (...args: unknown[]) => mockPurgeNotes(...args)}));
jest.mock('../../../../src/services/secureCredentialStore', () => ({nativeSecureCredentialStore: {remove: (...args: unknown[]) => mockRemoveSecret(...args)}}));
jest.mock('../../../../src/services/nightscoutProfiles', () => ({prepareAccountNightscoutDeletionCacheSources: (...args: unknown[]) => mockPrepare(...args), purgeAccountNightscoutCredentials: (...args: unknown[]) => mockPurgeProfiles(...args)}));
jest.mock('../../../../src/services/nightscoutAccountCleanup', () => ({purgeAccountNightscoutCaches: (...args: unknown[]) => mockPurgeCaches(...args)}));
jest.mock('../../../../src/platform/native/mealMedia/reactNativeFsMealImageFileAdapter', () => ({blockNativeMealImageOwner: (...args: unknown[]) => mockBlockImages(...args), createReactNativeFsMealImageFileAdapter: () => ({remove: jest.fn(async () => {})})}));
jest.mock('../../../../src/api/shaniNightscoutInstances', () => ({clearNightscoutInstance: () => mockClearSource()}));
jest.mock('../../../../src/services/androidGlucoseLiveSurface', () => ({deleteAndroidGlucoseAccountData: (...args: unknown[]) => mockNativeCleanup(...args)}));
jest.mock('../../../../src/modules/privacy/localAccountCleanup', () => ({...jest.requireActual('../../../../src/modules/privacy/localAccountCleanup'), blockAndDrainLocalAccountWrites: (...args: unknown[]) => mockBlockLocal(...args)}));

import {nativePrivacyService} from '../../../../src/platform/native/privacy/nativePrivacyService';

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockRequest.mockReset();
  mockPrepare.mockReset().mockResolvedValue([sourceIdentity]);
  mockNativeCleanup.mockReset().mockResolvedValue(undefined);
  mockAuth.currentUser = {uid: 'owner-A'};
  registerPrivacySession('owner-A', cloudConsent);
});

const storePendingDeletion = async (status = 'requested') => {
  await AsyncStorage.setItem('privacy.deletion.receipt:owner-A', receipt);
  await AsyncStorage.setItem('privacy.deletion.recovery.v1', 'owner-A');
  await AsyncStorage.setItem('privacy.deletion.pending:owner-A', status);
  await AsyncStorage.setItem('privacy.deletion.sources:owner-A', JSON.stringify([sourceIdentity]));
};

test('failed withdrawal stays denied after restart and retries the server update', async () => {
  await AsyncStorage.setItem('privacy.consent.v1:owner-A', JSON.stringify(cloudConsent));
  mockRequest.mockRejectedValueOnce(new Error('offline'));
  await expect(nativePrivacyService.save('owner-A', false, false)).rejects.toThrow('offline');
  expect(await nativePrivacyService.load('owner-A')).toEqual({consent: null, deleting: false});
  mockRequest.mockResolvedValueOnce({version: 1, consent: {...cloudConsent, cloudSync: false, aiProcessing: false}});
  await nativePrivacyService.save('owner-A', false, false);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(mockRequest.mock.calls[1][0]).toBe('/v1/privacy/consent');
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBeNull();
});

test('a failed first cloud opt-in can continue locally without pretending the remote choice completed', async () => {
  mockRequest.mockRejectedValue(new Error('cloud service unavailable'));
  await expect(nativePrivacyService.save('owner-A', true, true)).rejects.toThrow(
    'cloud service unavailable',
  );
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBe(
    'requested',
  );

  await expect(nativePrivacyService.save('owner-A', false, false)).rejects.toThrow(
    'cloud service unavailable',
  );
  const localConsent = await nativePrivacyService.continueLocalOnly('owner-A');
  expect(localConsent).toMatchObject({
    policyVersion: PRIVACY_POLICY_VERSION,
    cloudSync: false,
    aiProcessing: false,
  });
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBe('requested');
  expect(JSON.parse((await AsyncStorage.getItem('privacy.consent.v1:owner-A'))!)).toEqual(localConsent);
  expect(await nativePrivacyService.load('owner-A')).toEqual({consent: localConsent, deleting: false});
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

test('explicit local continuation preserves a failed withdrawal until a later server acknowledgement', async () => {
  await AsyncStorage.setItem('privacy.consent.v1:owner-A', JSON.stringify(cloudConsent));
  mockRequest.mockRejectedValueOnce(new Error('offline'));
  await expect(nativePrivacyService.save('owner-A', false, false)).rejects.toThrow('offline');
  const localConsent = await nativePrivacyService.continueLocalOnly('owner-A');
  expect(localConsent).toMatchObject({cloudSync: false, aiProcessing: false});
  expect(await nativePrivacyService.load('owner-A')).toEqual({consent: localConsent, deleting: false});
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBe('requested');

  mockRequest.mockResolvedValueOnce({version: 1, consent: {...cloudConsent, cloudSync: false, aiProcessing: false}});
  await nativePrivacyService.save('owner-A', false, false);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBeNull();
});

test('a first explicit local choice survives reload without letting unknown server consent override it', async () => {
  mockRequest.mockResolvedValue({version: 1, consent: cloudConsent});
  const localConsent = await nativePrivacyService.continueLocalOnly('owner-A');
  expect(localConsent).toMatchObject({cloudSync: false, aiProcessing: false});
  expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBe('requested');
  expect(await nativePrivacyService.load('owner-A')).toEqual({consent: localConsent, deleting: false});
  expect(mockRequest).not.toHaveBeenCalled();
});

test('a pending remote update never restores cached cloud permission', async () => {
  await AsyncStorage.setItem('privacy.consent.pending:owner-A', 'requested');
  await AsyncStorage.setItem('privacy.consent.v1:owner-A', JSON.stringify(cloudConsent));
  expect(await nativePrivacyService.load('owner-A')).toEqual({consent: null, deleting: false});
  expect(mockRequest).not.toHaveBeenCalled();
});

test('local continuation cannot bypass an unfinished account deletion', async () => {
  await storePendingDeletion();
  await expect(nativePrivacyService.continueLocalOnly('owner-A')).rejects.toThrow();
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
  expect(await AsyncStorage.getItem('privacy.deletion.pending:owner-A')).toBe('requested');
  expect(await AsyncStorage.getItem('privacy.consent.v1:owner-A')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('local continuation cannot bypass deletion recovery belonging to another owner', async () => {
  await AsyncStorage.setItem('privacy.deletion.recovery.v1', 'owner-B');
  await expect(nativePrivacyService.continueLocalOnly('owner-A')).rejects.toThrow();
  expect(await AsyncStorage.getItem('privacy.deletion.recovery.v1')).toBe('owner-B');
  expect(await AsyncStorage.getItem('privacy.consent.v1:owner-A')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('local continuation rejects a different signed-in owner before granting any local choice', async () => {
  mockAuth.currentUser = {uid: 'owner-B'};
  await expect(nativePrivacyService.continueLocalOnly('owner-A')).rejects.toThrow();
  expect(await AsyncStorage.getItem('privacy.consent.v1:owner-A')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('local continuation rejects an A to B to A privacy-session change during storage lookup', async () => {
  const storageRead = jest.mocked(AsyncStorage.getItem);
  const read = storageRead.getMockImplementation()!;
  storageRead.mockImplementationOnce(async storageKey => {
    registerPrivacySession('owner-B', null);
    registerPrivacySession('owner-A', null);
    return read(storageKey);
  });
  try {
    await expect(nativePrivacyService.continueLocalOnly('owner-A')).rejects.toThrow();
    expect(await AsyncStorage.getItem('privacy.consent.v1:owner-A')).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  } finally {
    storageRead.mockReset().mockImplementation(read);
  }
});

test.each(['account deletion', 'another owner deletion recovery'] as const)(
  'local continuation cannot finish when %s begins during its durable write',
  async recovery => {
    const storageWrite = jest.mocked(AsyncStorage.setItem);
    const write = storageWrite.getMockImplementation()!;
    let releaseWrite!: () => void;
    let writeStarted!: () => void;
    const heldWrite = new Promise<void>(resolve => {releaseWrite = resolve;});
    const started = new Promise<void>(resolve => {writeStarted = resolve;});
    storageWrite.mockImplementation(async (storageKey, value, callback) => {
      if (storageKey === 'privacy.consent.v1:owner-A') {
        writeStarted();
        await heldWrite;
      }
      return write(storageKey, value, callback);
    });
    try {
      const pending = nativePrivacyService.continueLocalOnly('owner-A');
      await Promise.race([started, pending]);
      if (recovery === 'account deletion') {
        await storePendingDeletion();
      } else {
        await AsyncStorage.setItem('privacy.deletion.recovery.v1', 'owner-B');
      }
      releaseWrite();
      await expect(pending).rejects.toThrow();
      expect(await AsyncStorage.getItem('privacy.consent.pending:owner-A')).toBe('requested');
      expect(await nativePrivacyService.recoveryOwner()).toBe(
        recovery === 'account deletion' ? 'owner-A' : 'owner-B',
      );
      expect(mockRequest).not.toHaveBeenCalled();
    } finally {
      releaseWrite();
      storageWrite.mockReset().mockImplementation(write);
    }
  },
);

test('receipt and cache identities are durable before destructive request, even if response is lost', async () => {
  mockRequest.mockImplementation(async path => {
    if (path === '/v1/account/delete/receipt') {return {version: 1, receipt};}
    expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
    expect(await AsyncStorage.getItem('privacy.deletion.sources:owner-A')).toBe(JSON.stringify([sourceIdentity]));
    expect(mockNativeCleanup).toHaveBeenCalledWith('owner-A', []);
    expect(mockBlockLocal).toHaveBeenCalledWith('owner-A');
    throw new Error('lost response');
  });
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toThrow('lost response');
  expect(await AsyncStorage.getItem('privacy.deletion.receipt:owner-A')).toBe(receipt);
  expect(mockPurgeProfiles).not.toHaveBeenCalled();
  expect(mockPurgeCaches).not.toHaveBeenCalled();
  expect(mockClearPersistence).not.toHaveBeenCalled();
});

test('failed native teardown prevents cloud deletion and retains durable recovery for a retry', async () => {
  mockRequest.mockResolvedValueOnce({version: 1, receipt});
  mockNativeCleanup.mockRejectedValueOnce(new Error('native cancellation failed'));
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toThrow('native cancellation failed');
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
  expect(await AsyncStorage.getItem('privacy.deletion.pending:owner-A')).toBe('requested');
  expect(await AsyncStorage.getItem('privacy.deletion.receipt:owner-A')).toBe(receipt);
  expect(mockPurgeProfiles).not.toHaveBeenCalled();
  mockRequest.mockResolvedValueOnce({version: 1, deleted: true});
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockNativeCleanup).toHaveBeenCalledTimes(3);
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
});

test('native teardown still runs before a fallible source capture or cloud operation', async () => {
  mockRequest.mockResolvedValueOnce({version: 1, receipt});
  mockPrepare.mockRejectedValueOnce(new Error('source metadata failure'));
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toThrow('source metadata failure');
  expect(mockNativeCleanup).toHaveBeenCalledWith('owner-A', []);
  expect(mockNativeCleanup.mock.invocationCallOrder[0]).toBeLessThan(mockPrepare.mock.invocationCallOrder[0]!);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
});

test('signed-out startup resumes native cleanup without starting a cloud deletion', async () => {
  await storePendingDeletion();
  mockAuth.currentUser = null;
  await nativePrivacyService.resumeNativeDeletion('owner-A');
  expect(mockNativeCleanup).toHaveBeenCalledWith('owner-A', [sourceIdentity]);
  expect(mockBlockLocal).toHaveBeenCalledWith('owner-A');
  expect(mockRequest).not.toHaveBeenCalled();
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
});

test('authorized deletion completes while signed out and preserves the other account', async () => {
  await storePendingDeletion();
  await AsyncStorage.setItem('journal:v1:owner-A:workspace', '{}');
  await AsyncStorage.setItem('journal:v1:owner-B:workspace', '{}');
  mockAuth.currentUser = null;
  mockRequest.mockResolvedValueOnce({version: 1, deleted: true});
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0][0]).toBe('/v1/account/delete/finish');
  expect(mockPurgeCaches).toHaveBeenCalledWith([sourceIdentity]);
  expect(mockPurgeProfiles).toHaveBeenCalledWith('owner-A');
  expect(mockPurgeNotes).toHaveBeenCalledWith('owner-A');
  expect(mockBlockLocal.mock.invocationCallOrder[0]).toBeLessThan(mockPurgeNotes.mock.invocationCallOrder[0]!);
  expect(await AsyncStorage.getItem('journal:v1:owner-A:workspace')).toBeNull();
  expect(await AsyncStorage.getItem('journal:v1:owner-B:workspace')).toBe('{}');
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(mockClearPersistence).toHaveBeenCalledTimes(1);
});

test('an unused expired receipt renews through recent same-owner authentication', async () => {
  await storePendingDeletion();
  const expired = Object.assign(new Error('expired'), {code: 'invalid_deletion_receipt'});
  mockRequest.mockRejectedValueOnce(expired).mockRejectedValueOnce(expired)
    .mockResolvedValueOnce({version: 1, receipt: 'b'.repeat(64)})
    .mockResolvedValueOnce({version: 1, deleted: true});
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockRequest.mock.calls[2][0]).toBe('/v1/account/delete/receipt');
  expect(mockRequest.mock.calls[3][1].body.receipt).toBe('b'.repeat(64));
  expect(mockSignOut).toHaveBeenCalledTimes(1);
});

test('another signed-in owner blocks global cleanup until sign-out, with durable recovery', async () => {
  await storePendingDeletion('cloud-complete');
  await AsyncStorage.setItem('journal:v1:owner-B:workspace', '{}');
  mockAuth.currentUser = {uid: 'owner-B'};
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toMatchObject({code: 'local_cleanup_account_changed'});
  expect(mockClearSource).not.toHaveBeenCalled();
  expect(mockTerminate).not.toHaveBeenCalled();
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
  expect(await AsyncStorage.getItem('privacy.deletion.sources:owner-A')).toBe(JSON.stringify([sourceIdentity]));
  expect(await AsyncStorage.getItem('privacy.deletion.receipt:owner-A')).toBe(receipt);
  mockAuth.currentUser = null;
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockClearPersistence).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem('journal:v1:owner-B:workspace')).toBe('{}');
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
});

test('rejected recent authentication never creates a pending deletion or blocks profile writes', async () => {
  mockRequest.mockRejectedValueOnce(Object.assign(new Error('sign in again'), {code: 'recent_auth_required'}));
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toMatchObject({code: 'recent_auth_required'});
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
  expect(await AsyncStorage.getItem('privacy.deletion.pending:owner-A')).toBeNull();
  expect(mockPrepare).not.toHaveBeenCalled();
  expect(mockBlockImages).not.toHaveBeenCalled();
});

test('cloud-complete recovery rebuilds a missing source manifest before profile removal', async () => {
  await storePendingDeletion('cloud-complete');
  await AsyncStorage.removeItem('privacy.deletion.sources:owner-A');
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockPrepare).toHaveBeenCalledWith('owner-A');
  expect(mockPurgeCaches).toHaveBeenCalledWith([sourceIdentity]);
  expect(mockPrepare.mock.invocationCallOrder[0]).toBeLessThan(mockPurgeProfiles.mock.invocationCallOrder[0]!);
  expect(mockRequest).not.toHaveBeenCalled();
});

test('failed Firebase persistence clearing retains receipts and cache identities for retry', async () => {
  await storePendingDeletion('cloud-complete');
  mockClearPersistence.mockRejectedValueOnce(new Error('local cache busy'));
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toThrow('local cache busy');
  expect(await AsyncStorage.getItem('privacy.deletion.sources:owner-A')).toBe(JSON.stringify([sourceIdentity]));
  expect(await AsyncStorage.getItem('privacy.deletion.receipt:owner-A')).toBe(receipt);
  expect(await AsyncStorage.getItem('privacy.deletion.pending:owner-A')).toBe('cloud-complete');
  expect(mockSignOut).not.toHaveBeenCalled();
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockRequest).not.toHaveBeenCalled();
  expect(mockPurgeCaches).toHaveBeenNthCalledWith(2, [sourceIdentity]);
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
  expect(await AsyncStorage.getItem('privacy.deletion.sources:owner-A')).toBeNull();
});

test('failed memory cleanup keeps the local deletion receipt for retry', async () => {
  await storePendingDeletion('cloud-complete');
  mockPurgeNotes.mockRejectedValueOnce(new Error('notes locked'));
  await expect(nativePrivacyService.deleteAccount('owner-A')).rejects.toThrow('notes locked');
  expect(await nativePrivacyService.recoveryOwner()).toBe('owner-A');
  expect(mockClearPersistence).not.toHaveBeenCalled();
  await nativePrivacyService.deleteAccount('owner-A');
  expect(mockPurgeNotes).toHaveBeenCalledTimes(2);
  expect(await nativePrivacyService.recoveryOwner()).toBeNull();
});
