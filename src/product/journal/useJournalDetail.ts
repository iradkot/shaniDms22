import {useEffect, useState, useMemo} from 'react';
import type {
  JournalLiveObservation,
  Revision,
  JournalResult,
  JournalConflictId,
  JournalConflictDecision,
  MealSnapshot,
  ActivitySnapshot,
  ExternalRecordReference,
} from '../../modules/journal';
import type {JournalDetailConflict} from './JournalDetail';
import type {JournalListNotice} from './useJournalList';
import {
  type JournalPresentationLocale,
  type PresentedJournalActionResult,
  runPresentedJournalAction,
} from './presentJournalError';

export const recordIdentity = (record: ExternalRecordReference): string =>
  record.identifiers._id ??
  record.identifiers.identifier ??
  record.identifiers.syncIdentifier ??
  'record';

export const testIdentity = (candidate: {
  readonly record: ExternalRecordReference;
}): string => recordIdentity(candidate.record).replace(/[^A-Za-z0-9_-]/g, '-');

export function useJournalDetail<
  Entry extends MealSnapshot | ActivitySnapshot,
  Draft,
  Input,
  Failure extends string,
>({
  entry,
  locale,
  copy,
  workspace,
  inspect,
  resolveConflict,
  draftFromSnapshot,
  buildRevision,
  revise,
}: {
  readonly entry: Entry;
  readonly locale: JournalPresentationLocale;
  readonly copy: Record<Failure, string> & {
    saved: string;
    conflictResolved: string;
  };
  readonly workspace: JournalLiveObservation<Entry['id'], Entry>;
  readonly inspect: () => Promise<
    JournalResult<readonly JournalDetailConflict[]>
  >;
  readonly resolveConflict: (
    entry: Entry,
    id: JournalConflictId,
    decision: JournalConflictDecision,
  ) => Promise<JournalResult<Entry>>;
  readonly draftFromSnapshot: (entry: Entry) => Draft;
  readonly buildRevision: (
    entry: Entry,
    revision: Revision,
    draft: Draft,
  ) => {ok: true; value: Input} | {ok: false; reason: Failure};
  readonly revise: (input: Input) => Promise<JournalResult<Entry>>;
}) {
  const [editing, setEditing] = useState(false);
  const [editSource, setEditSource] = useState(entry);
  const [draft, setDraft] = useState<Draft>(() => draftFromSnapshot(entry));
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<JournalListNotice>();
  const [conflicts, setConflicts] = useState<readonly JournalDetailConflict[]>(
    [],
  );
  const currentEntry = () => workspace.getSnapshot(entry.id) ?? entry;
  const loadConflicts = async (): Promise<void> => {
    const result = await runPresentedJournalAction(() => inspect(), locale);
    if (result.ok) {
      setConflicts(result.value);
    } else {
      setNotice({tone: 'error', message: result.message});
    }
  };

  useEffect(() => {
    if (entry.syncState.kind === 'conflict') {
      loadConflicts().catch(() =>
        setNotice({
          tone: 'error',
          message:
            locale === 'he'
              ? 'לא הצלחנו לטעון את פרטי ההתנגשות.'
              : 'Could not load conflict details.',
        }),
      );
    } else {
      setConflicts([]);
    }
    // The revision is the stable notification that conflict state changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id, entry.revision, entry.syncState.kind]);

  const beginEditing = (): void => {
    const current = currentEntry();
    setEditSource(current);
    setDraft(draftFromSnapshot(current));

    setNotice(undefined);
    setEditing(true);
  };

  const save = async (): Promise<void> => {
    const built = buildRevision(editSource, editSource.revision, draft);
    if (!built.ok) {
      setNotice({tone: 'error', message: copy[built.reason]});
      return;
    }
    setBusy('save');
    setNotice(undefined);
    try {
      const result = await runPresentedJournalAction(
        () => revise(built.value),
        locale,
      );
      if (!result.ok) {
        setNotice({tone: 'error', message: result.message});
        if (result.error?.code === 'journal.revision_conflict') {
          await loadConflicts();
        }
        return;
      }
      setEditing(false);
      setEditSource(result.value);
      setDraft(draftFromSnapshot(result.value));

      setNotice({tone: 'success', message: copy.saved});
    } finally {
      setBusy(undefined);
    }
  };

  const resolve = async (
    conflict: JournalDetailConflict,
    decision: JournalConflictDecision,
  ): Promise<void> => {
    const current = currentEntry();
    setBusy(`conflict-${conflict.conflictId}`);
    const result = await runPresentedJournalAction(
      () => resolveConflict(current, conflict.conflictId, decision),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      await loadConflicts();
      return;
    }
    setEditing(false);
    setEditSource(result.value);
    setDraft(draftFromSnapshot(result.value));

    setNotice({tone: 'success', message: copy.conflictResolved});
    await loadConflicts();
  };

  const linkedKeys = useMemo(
    () => new Set(entry.externalLinks.map(link => link.record.recordKey)),
    [entry.externalLinks],
  );
  const linkedOwner = (candidate: {
    readonly record: ExternalRecordReference;
  }): Entry | undefined =>
    workspace
      .getListSnapshot({includeTrashed: false, limit: 500})
      .items.find(
        item =>
          item.id !== entry.id &&
          item.externalLinks.some(
            link => link.record.recordKey === candidate.record.recordKey,
          ),
      );
  return {
    editing,
    setEditing,
    draft,
    setDraft,
    busy,
    setBusy,
    notice,
    setNotice,
    editSource,
    currentEntry,
    loadConflicts,
    beginEditing,
    save,
    resolve,
    conflicts,
    linkedOwner,
    linkedKeys,
  };
}

export function useJournalLinks<
  Candidate extends {readonly record: ExternalRecordReference},
  Receipt,
>({
  find,
  undo,
  setBusy,
  setNotice,
  locale,
  copy,
  linkedKeys,
}: {
  readonly find: (window: {
    readonly beforeMs: number;
    readonly afterMs: number;
  }) => Promise<JournalResult<readonly Candidate[]>>;
  readonly undo: (receipt: Receipt) => Promise<JournalResult<unknown>>;
  readonly setBusy: (name: string | undefined) => void;
  readonly setNotice: (notice: JournalListNotice) => void;
  readonly locale: JournalPresentationLocale;
  readonly copy: {readonly moved: string; readonly undone: string};
  readonly linkedKeys: ReadonlySet<ExternalRecordReference['recordKey']>;
}) {
  const [candidates, setCandidates] = useState<readonly Candidate[]>();
  const [candidateError, setCandidateError] = useState<string>();
  const [undoTransfer, setUndoTransfer] = useState<Receipt>();
  const findCandidates = async (): Promise<void> => {
    setBusy('find');
    setCandidateError(undefined);
    const result = await runPresentedJournalAction(
      () =>
        find({
          beforeMs: 3 * 60 * 60_000,
          afterMs: 6 * 60 * 60_000,
        }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setCandidates(undefined);
      setCandidateError(result.message);
      return;
    }
    setCandidates(result.value);
  };

  const undoLastTransfer = async (): Promise<void> => {
    if (undoTransfer === undefined) {
      return;
    }
    setBusy('undo-transfer');
    const result = await runPresentedJournalAction(
      () => undo(undoTransfer),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setUndoTransfer(undefined);
    setNotice({tone: 'success', message: copy.undone});
  };

  const completeTransfer = (
    result: PresentedJournalActionResult<{readonly undo: Receipt}>,
  ) => {
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setUndoTransfer(result.value.undo);
    setNotice({tone: 'success', message: copy.moved});
  };
  return {
    availableCandidates: candidates?.filter(
      candidate => !linkedKeys.has(candidate.record.recordKey),
    ),
    empty: candidates?.length === 0,
    findCandidates,
    candidateError,
    completeTransfer,
    undoLastTransfer: undoTransfer === undefined ? undefined : undoLastTransfer,
  };
}
