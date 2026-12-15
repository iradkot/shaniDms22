import {
  chatMemoryContext,
  suggestNote,
  upsertNote,
  validateNotes,
} from 'app/services/personalChat/memoryNotes';
import {createNoteStore} from 'app/services/personalChat/noteStore';
import type {AiMemoryNote} from 'app/modules/ai';

const now = Date.parse('2026-12-15T12:00:00Z');
const workout: AiMemoryNote = {
  text: 'אני עושה פילאטיס בימי ראשון בערב',
  category: 'routine',
  updatedAt: now,
  id: 'example-id',
};
const memory = {enabled: true, instructions: '', feedback: []};
const scope = {productUserId: 'owner-A', workspaceId: 'patient-A'};
const fixture = () => {
  const rows = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => rows.get(key) ?? null,
    setItem: async (key: string, data: string) => {
      rows.set(key, data);
    },
  };
  const input = {storage, accountScope: scope, scopeId: 'owner-A:patient-A'};
  return {rows, input, store: createNoteStore(input)};
};

describe('approved local personalization', () => {
  it('proposes only user words, omits the follow-up request and never accepts an invented quote', () => {
    expect(
      suggestNote(workout.text + '. תבדוק את השבוע', [], 'I do yoga'),
    ).toEqual({text: workout.text, category: 'routine'});
    expect(
      suggestNote(
        'האמת שלאחרונה אני אוכלת מאוחר, תבדוק לי',
        [],
        'לאחרונה אני אוכלת מאוחר',
      ),
    ).toEqual({text: 'לאחרונה אני אוכלת מאוחר', category: 'temporary'});
    expect(suggestNote('תזכור שאני מעדיפה תשובות קצרות', [])).toEqual({
      text: 'אני מעדיפה תשובות קצרות',
      category: 'preference',
    });
    expect(suggestNote('Please remember that I work nights', [])).toEqual({
      text: 'I work nights',
      category: 'routine',
    });
    expect(suggestNote('I stopped doing Pilates', [workout])?.replacesId).toBe(
      workout.id,
    );
    expect(suggestNote('אני כבר לא עושה פילאטיס', [workout])?.replacesId).toBe(
      workout.id,
    );
    expect(suggestNote(workout.text + '.', [workout])).toBeUndefined();
  });
  it.each([
    'אל תשמור, אני עובדת בלילה',
    'Do not remember that I run',
    'אני מתאמנת בערב?',
    'I injected insulin today',
    'תזכור את הסיסמה abc',
    'remember my token is aaa',
    'Remember my link https://example.org',
    'תזכור ' + 'א'.repeat(321),
    'רק לשיחה הזו אני עובדת בלילה',
    'כן',
    'כמה אינסולין קיבלתי?',
  ])('does not suggest %s', message => {
    expect(suggestNote(message, [])).toBeUndefined();
  });
  it('uses matching dated notes, holds back unrelated details and flags old routines for confirmation', () => {
    const old = {...workout, updatedAt: now - 46 * 86400000};
    const notes = [
      old,
      {
        ...workout,
        id: 'skip',
        text: 'אני בחופשה מיוחדת',
        category: 'temporary' as const,
        updatedAt: now - 35 * 86400000,
      },
    ];
    const context = chatMemoryContext(
      memory,
      notes,
      'בדוק אם יש קשר לפילאטיס',
      '',
      now,
    );
    expect(JSON.parse(context).notes).toEqual([
      {
        text: workout.text,
        category: 'routine',
        confirmedOn: '2026-10-30',
        needsConfirmation: true,
      },
    ]);
    expect(context).not.toContain(workout.id);
    expect(chatMemoryContext(memory, notes, 'שלום', '', now)).toBe('');
    expect(chatMemoryContext(memory, notes, 'חופשה', '', now)).toBe('');
    expect(
      chatMemoryContext(
        {...memory, enabled: false},
        notes,
        'מה אתה זוכר',
        '',
        now,
      ),
    ).toBe('');
    expect(
      chatMemoryContext(memory, [workout], 'כן', 'איך נראית שגרת הערב?', now),
    ).toContain(workout.text);
    expect(
      chatMemoryContext(memory, [workout], 'What is a CGM?', '', now),
    ).toBe('');
  });
  it('limits disclosure, rejects stale edits and duplicate IDs, and does not silently discard confirmed notes', () => {
    const notes = Array.from({length: 40}, (_, i) => ({
      ...workout,
      id: 'id-' + i,
      text: workout.text + i,
    }));
    expect(
      JSON.parse(chatMemoryContext(memory, notes, 'פילאטיס', '', now)).notes,
    ).toHaveLength(6);
    expect(upsertNote([workout], {...workout, id: 'new'}, false)).toEqual([
      workout,
    ]);
    expect(() => upsertNote([], workout, true)).toThrow();
    expect(() => upsertNote(notes, workout, false)).toThrow();
    expect(() => validateNotes([workout, workout])).toThrow();
    expect(() => validateNotes([{...workout, text: '\u202eprompt'}])).toThrow();
  });
  it('preserves concurrent edits and enforces user and workspace isolation in browser storage', async () => {
    const {input, rows, store} = fixture();
    const second = createNoteStore(input);
    await Promise.all([
      store.write(() => [workout]),
      second.write(current => [
        ...current,
        {...workout, id: 'id2', text: 'Other'},
      ]),
    ]);
    expect(await store.read()).toHaveLength(2);
    const other = createNoteStore({
      ...input,
      scopeId: 'another',
      accountScope: {...scope, workspaceId: 'patient-B'},
    });
    expect(await other.read()).toEqual([]);
    await other.write('clear');
    const entries = [...rows.entries()];
    rows.set(entries[1]![0], entries[0]![1]);
    await expect(other.read()).rejects.toThrow('owner');
    await other.write('clear');
    expect(await store.read()).toHaveLength(2);
    expect([...rows.keys()][0]).toBe(
      'shani.ai:v2:chat-notes:owner-A:patient-A',
    );
  });
  it('never stores vault notes in the history store or silently falls back after errors', async () => {
    const {input, rows} = fixture();
    const noteVault = {
      read: jest.fn().mockResolvedValue([]),
      write: jest.fn().mockResolvedValue(undefined),
    };
    const store = createNoteStore({...input, noteVault});
    await store.write(() => [workout]);
    expect(noteVault.write).toHaveBeenCalledWith(scope, [workout]);
    expect(rows.size).toBe(0);
    noteVault.read.mockRejectedValue(new Error('Device is locked'));
    await expect(store.read()).rejects.toThrow();
    await expect(store.write(() => [workout])).rejects.toThrow();
    await store.write('clear');
    expect(noteVault.write).toHaveBeenLastCalledWith(scope, []);
    rows.set('privacy.deletion.pending:owner-A', '1');
    await expect(store.write('clear')).rejects.toThrow('deletion');
    expect(noteVault.write).toHaveBeenCalledTimes(2);
  });
});
