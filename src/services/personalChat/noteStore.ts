import type {AiMemoryNote} from '../../modules/ai/domain/recommendations';
import {
  assertLocalAccountActive,
  withLocalAccountWrite,
  type LocalAccountWorkspaceScope,
} from '../../modules/privacy/localAccountCleanup';
import {isRecord} from '../../modules/shared/values';
import type {RecommendationMemoryStorage} from '../aiRecommendations/recommendationMemory';
import {validateNotes} from './memoryNotes';

type Scope = LocalAccountWorkspaceScope;
type Notes = readonly AiMemoryNote[];
export interface NoteVault {
  read(scope: Scope): Promise<Notes>;
  write(scope: Scope, notes: Notes): Promise<void>;
}

const queues = new WeakMap<object, Map<string, Promise<void>>>();

/** A separate record means a normal chat save or a deletion of history can
 * never overwrite approved notes. A native vault error must fail closed. */
export function createNoteStore({
  storage,
  scopeId,
  accountScope,
  noteVault,
}: {
  storage: RecommendationMemoryStorage;
  scopeId: string;
  accountScope?: Scope | undefined;
  noteVault?: NoteVault | undefined;
}) {
  const uid = accountScope?.productUserId;
  const key = accountScope
    ? 'shani.ai:v2:chat-notes:' +
      encodeURIComponent(accountScope.productUserId) +
      ':' +
      encodeURIComponent(accountScope.workspaceId)
    : 'shani.ai.notes.v1:' + encodeURIComponent(scopeId);
  const owner = noteVault ?? storage;
  const queue = queues.get(owner) ?? new Map<string, Promise<void>>();
  queues.set(owner, queue);
  const check = async () => {
    if (!scopeId.trim() || (noteVault && !accountScope)) {
      throw new Error('No memory scope');
    }
    if (uid) {
      await assertLocalAccountActive(storage, uid);
    }
  };
  const load = async (): Promise<Notes> => {
    await check();
    let notes: Notes;
    if (noteVault && accountScope) {
      notes = validateNotes(await noteVault.read(accountScope));
    } else {
      const raw = await storage.getItem(key);
      if (raw === null) {
        return [];
      }
      const record: unknown = JSON.parse(raw);
      if (
        !isRecord(record) ||
        record.ownerScope !== scopeId ||
        record.ownerProductUserId !== uid ||
        record.schemaVersion !== 1
      ) {
        throw new Error('Invalid memory owner');
      }
      notes = validateNotes(record.notes);
    }
    await check();
    return notes;
  };
  const write = (change: ((current: Notes) => Notes) | 'clear') => {
    const task = (queue.get(key) ?? Promise.resolve()).then(() =>
      withLocalAccountWrite(storage, uid, async () => {
        await check();
        const notes =
          change === 'clear' ? [] : validateNotes(change(await load()));
        if (noteVault && accountScope) {
          await noteVault.write(accountScope, notes);
        } else {
          await storage.setItem(
            key,
            JSON.stringify({
              schemaVersion: 1,
              ownerScope: scopeId,
              ownerProductUserId: uid,
              notes,
            }),
          );
        }
        return notes;
      }),
    );
    const settled = task.then(
      () => undefined,
      () => undefined,
    );
    queue.set(key, settled);
    settled.then(() => {
      if (queue.get(key) === settled) {
        queue.delete(key);
      }
    });
    return task;
  };
  return {
    read: async () => {
      await queue.get(key);
      return load();
    },
    write,
  };
}
