import {useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import type {
  JournalLifecycleState,
  JournalLiveObservation,
} from '../../modules/journal';
import type {JournalPresentationLocale} from './presentJournalError';

const PAGE_SIZE = 40;

export interface JournalListNotice {
  readonly tone: 'error' | 'success';
  readonly message: string;
}

export interface JournalListControls {
  readonly showTrash: boolean;
  readonly setShowTrash: (show: boolean) => void;
  readonly loadMore: (() => void) | undefined;
}

/** Share the live page and selection without coupling entry-specific actions. */
export function useJournalList<
  Id,
  Entry extends {readonly lifecycle: JournalLifecycleState},
>(
  workspace: JournalLiveObservation<Id, Entry>,
  locale: JournalPresentationLocale,
  focusedId?: Id,
  formatTime?: (timestamp: number) => string,
) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [showTrash, setShowTrash] = useState(false);
  const [selectedId, setSelectedId] = useState<Id | undefined>(focusedId);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<JournalListNotice>();
  const query = useMemo(() => ({limit, includeTrashed: true}), [limit]);
  const snapshot = () => workspace.getListSnapshot(query);
  const page = useSyncExternalStore(workspace.subscribe, snapshot, snapshot);
  const visible = useMemo(
    () =>
      page.items.filter(
        item => item.lifecycle.kind === (showTrash ? 'trashed' : 'active'),
      ),
    [page.items, showTrash],
  );
  const formatter = useMemo(() => {
    if (formatTime) {
      return formatTime;
    }
    const date = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return (timestamp: number) => date.format(new Date(timestamp));
  }, [formatTime, locale]);

  useEffect(() => {
    if (focusedId !== undefined) {
      setSelectedId(focusedId);
      if (workspace.getSnapshot(focusedId)?.lifecycle.kind === 'trashed') {
        setShowTrash(true);
      }
    }
  }, [focusedId, workspace]);

  const controls: JournalListControls = {
    showTrash,
    setShowTrash,
    loadMore: page.nextCursor
      ? () => setLimit(current => current + PAGE_SIZE)
      : undefined,
  };
  return {
    controls,
    page,
    visible,
    formatter,
    selected:
      selectedId === undefined ? undefined : workspace.getSnapshot(selectedId),
    selectedId,
    setSelectedId,
    creating,
    setCreating,
    notice,
    setNotice,
  };
}
