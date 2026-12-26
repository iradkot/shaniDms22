import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {AiMemoryNote} from '../../modules/ai';
import {createNoteStore} from '../../services/personalChat/noteStore';
import {upsertNote} from '../../services/personalChat/memoryNotes';
import type {RecommendationRuntimePorts} from './useRecommendationRuntime';

type Notes = readonly AiMemoryNote[];
const empty: Notes = [];

/** Stale callbacks from an earlier workspace must not be able to save a
 * suggestion after navigation, even after a switch back to that account. */
export function useMemoryNotes(
  ports: RecommendationRuntimePorts,
  enabled: boolean,
) {
  const {scopeId, storage, noteVault, accountScope} = ports;
  const uid = accountScope?.productUserId;
  const workspaceId = accountScope?.workspaceId;
  const store = useMemo(
    () =>
      scopeId
        ? createNoteStore({
            storage,
            scopeId,
            noteVault,
            accountScope:
              uid && workspaceId
                ? {productUserId: uid, workspaceId}
                : undefined,
          })
        : undefined,
    [scopeId, storage, uid, workspaceId, noteVault],
  );
  const identity = JSON.stringify([scopeId, uid, workspaceId]);
  const [state, setState] = useState<{scope: string; notes: Notes}>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(store);
  const revision = useRef(0);
  const notes = enabled && state?.scope === identity ? state.notes : empty;
  useLayoutEffect(() => {
    revision.current += 1;
    active.current = store;
    return () => {
      active.current = undefined;
    };
  }, [store, enabled]);

  useLayoutEffect(() => {
    setState(undefined);
    setFailed(false);
    setBusy(false);
  }, [identity, enabled]);

  const load = useCallback(async () => {
    if (!store || active.current !== store) {
      return empty;
    }
    const ticket = revision.current;
    try {
      const value = await store.read();
      if (active.current !== store || ticket !== revision.current) {
        return empty;
      }
      setState(current => {
        if (!value.length) {
          return undefined;
        }
        return current?.scope === identity &&
          JSON.stringify(current.notes) === JSON.stringify(value)
          ? current
          : {scope: identity, notes: value};
      });
      setFailed(false);
      return value;
    } catch {
      if (active.current === store && ticket === revision.current) {
        setState(undefined);
        setFailed(true);
      }
      // A locked or unavailable vault must not prevent an unpersonalized chat.
      return empty;
    }
  }, [store, identity]);
  useEffect(() => {
    if (enabled) {
      load().catch(() => undefined);
    }
  }, [enabled, load]);

  const write = async (change: ((items: Notes) => Notes) | 'clear') => {
    if (
      !store ||
      active.current !== store ||
      (!enabled && change !== 'clear')
    ) {
      throw new Error('Memory unavailable');
    }
    const ticket = ++revision.current;
    setBusy(true);
    try {
      const saved = await store.write(change);
      if (active.current === store && ticket === revision.current) {
        setState({scope: identity, notes: saved});
        setFailed(false);
      }
    } catch (error) {
      if (active.current === store && ticket === revision.current) {
        setFailed(true);
      }
      throw error;
    } finally {
      if (active.current === store && ticket === revision.current) {
        setBusy(false);
      }
    }
  };
  const checkVersion = (current: Notes, id: string) => {
    const prior = notes.find(n => n.id === id);
    const item = current.find(n => n.id === id);
    if (
      !prior ||
      !item ||
      prior.updatedAt !== item.updatedAt ||
      prior.text !== item.text ||
      prior.category !== item.category
    ) {
      throw new Error('Memory item changed');
    }
  };
  return {
    notes,
    busy,
    failed,
    load,
    save: (note: AiMemoryNote, editing: boolean) =>
      write(current => {
        if (editing) {
          checkVersion(current, note.id);
        }
        return upsertNote(current, note, editing);
      }),
    remove: (id: string) =>
      write(current => {
        checkVersion(current, id);
        return current.filter(n => n.id !== id);
      }),
    clear: () => write('clear'),
  };
}
