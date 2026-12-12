import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {
  JournalLifecycleState,
  JournalLiveObservation,
} from '../../../src/modules/journal';
import {useJournalList} from '../../../src/product/journal/useJournalList';

it('keeps the expanded page when switching between focused trash and live entries', () => {
  type Entry = {id: string; lifecycle: JournalLifecycleState};
  const active: Entry = {id: 'active', lifecycle: {kind: 'active'}};
  const trashed: Entry = {
    id: 'trash',
    lifecycle: {kind: 'trashed', trashedAt: 1, purgeAfter: 2},
  };
  const first = {items: [active], nextCursor: 'more'};
  let expanded = {items: [active, trashed]};
  let notify!: () => void;
  const unsubscribe = jest.fn();
  const workspace: JournalLiveObservation<string, Entry> = {
    subscribe: listener => {
      notify = listener;
      return unsubscribe;
    },
    getListSnapshot: query => {
      expect(query?.includeTrashed).toBe(true);
      return query?.limit === 40 ? first : expanded;
    },
    getSnapshot: id => expanded.items.find(item => item.id === id),
  };
  let list!: ReturnType<typeof useJournalList<string, Entry>>;
  function Probe() {
    list = useJournalList(workspace, 'he', trashed.id);
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<Probe />);
  });
  expect(list.selected).toBe(trashed);
  expect(list.visible).toEqual([]);
  act(() => list.controls.loadMore?.());
  expect(list.visible).toEqual([trashed]);
  expect(list.controls.loadMore).toBeUndefined();
  act(() => list.controls.setShowTrash(false));
  expect(list.visible).toEqual([active]);
  const restored: Entry = {...trashed, lifecycle: {kind: 'active'}};
  expanded = {items: [active, restored]};
  act(notify);
  expect(list.visible).toEqual([active, restored]);
  expect(list.selected).toBe(restored);
  act(() => tree.unmount());
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
