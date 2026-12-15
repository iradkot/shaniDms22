import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {
  MAX_MEMORY_NOTES,
  MAX_MEMORY_NOTE_LENGTH,
  type AiMemoryNote,
} from '../../../modules/ai';
import type {LocalAccountWorkspaceScope} from '../../../modules/privacy/localAccountCleanup';
import {sha256Hex} from '../../../modules/shared/sha256';
import {nativeSecureCredentialStore as vault} from '../../../services/secureCredentialStore';

const scopeHash = (id: string) => {
  if (!id.trim()) {
    throw new Error('Memory owner is missing.');
  }
  return sha256Hex(id).slice(0, 32);
};
const accountPrefix = (uid: string) => `shani.ai.notes.v1.${scopeHash(uid)}.`;
const workspacePrefix = (scope: LocalAccountWorkspaceScope) =>
  accountPrefix(scope.productUserId) + scopeHash(scope.workspaceId) + '.';

const readRefs = async (prefix: string): Promise<string[]> => {
  const index = await AsyncStorage.getItem(prefix + 'index');
  if (index === null) {
    return [];
  }
  const refs: unknown = JSON.parse(index);
  if (
    !Array.isArray(refs) ||
    refs.length > MAX_MEMORY_NOTES ||
    new Set(refs).size !== refs.length ||
    !refs.every(ref => typeof ref === 'string' && /^[a-f0-9]{64}$/.test(ref))
  ) {
    throw new Error('Invalid memory index.');
  }
  return refs;
};

// Includes orphaned writes interrupted before an index swap. Never inspect
// other services' values or prompt for their authentication.
const removeUnused = async (prefix: string, keep: readonly string[]) => {
  const services = await Keychain.getAllGenericPasswordServices({
    skipUIAuth: true,
  });
  for (const service of services) {
    if (
      service.startsWith(prefix) &&
      !keep.includes(service.slice(prefix.length))
    ) {
      if (!(await Keychain.resetGenericPassword({service}))) {
        throw new Error('Memory entry could not be removed.');
      }
    }
  }
};

export const purgeNativeMemoryNotes = async (uid: string): Promise<void> => {
  const prefix = accountPrefix(uid);
  const indexes = (await AsyncStorage.getAllKeys()).filter(key =>
    key.startsWith(prefix),
  );
  for (const key of indexes) {
    await AsyncStorage.removeItem(key);
  }
  await removeUnused(prefix, []);
};

/**
 * The caller serializes changes per workspace and owns the account write gate.
 * Each note is a small, immutable, device-only Keychain/Keystore entry.
 * AsyncStorage holds only hashes. Publish the new index after verifying writes
 * so a failed replacement cannot overwrite the last saved version on iOS.
 */
export const nativeMemoryNotes = {
  async read(
    scope: LocalAccountWorkspaceScope,
  ): Promise<readonly AiMemoryNote[]> {
    const prefix = workspacePrefix(scope);
    const refs = await readRefs(prefix);
    return Promise.all(
      refs.map(async ref => {
        const value = await vault.read(prefix + ref);
        if (!value || sha256Hex(prefix + value) !== ref) {
          throw new Error('Memory entry unavailable.');
        }
        return JSON.parse(value) as AiMemoryNote;
      }),
    );
  },
  async write(
    scope: LocalAccountWorkspaceScope,
    notes: readonly AiMemoryNote[],
  ): Promise<void> {
    const prefix = workspacePrefix(scope);
    if (!notes.length) {
      // Clearing must work even when a previous note or index is unreadable.
      await AsyncStorage.removeItem(prefix + 'index');
      await removeUnused(prefix, []);
      return;
    }
    if (
      notes.length > MAX_MEMORY_NOTES ||
      notes.some(
        note =>
          !note.text.trim() ||
          note.text.length > MAX_MEMORY_NOTE_LENGTH ||
          !/^[A-Za-z0-9_-]{1,80}$/.test(note.id),
      ) ||
      new Set(notes.map(note => note.id)).size !== notes.length
    ) {
      throw new Error('Invalid memory entries.');
    }
    const current = new Set(await readRefs(prefix));
    const next: string[] = [];
    try {
      for (const {id, text, category, updatedAt} of notes) {
        const value = JSON.stringify({id, text, category, updatedAt});
        const ref = sha256Hex(prefix + value);
        if (!current.has(ref)) {
          await vault.write(prefix + ref, value);
        }
        if ((await vault.read(prefix + ref)) !== value) {
          throw new Error('Memory could not be verified.');
        }
        next.push(ref);
      }
      await AsyncStorage.setItem(prefix + 'index', JSON.stringify(next));
    } finally {
      // The binding can fail even after committing. Preserve the actual index.
      await removeUnused(prefix, await readRefs(prefix));
    }
  },
};
