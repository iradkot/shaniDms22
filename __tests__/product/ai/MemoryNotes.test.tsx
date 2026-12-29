import React from 'react';
import {StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {
  MAX_MEMORY_NOTE_LENGTH,
  MAX_MEMORY_NOTES,
  type AiMemoryNote,
} from 'app/modules/ai';
import {ChatThemeProvider} from 'app/product/ai/ChatTheme';
import {MemorySuggestion} from 'app/product/ai/MemoryNotes';
import {PersonalChat} from 'app/product/ai/PersonalChat';
import {PatientMemoryControl} from 'app/product/ai/RecommendationPersonalization';
import type {AiAnalystModuleRuntime} from 'app/product/ai/runtime';
import {formatDateTime} from 'app/product/time/formatEventTime';

let mockThemeId = 'calmBlue';
jest.mock('app/contexts/ThemeSettingsContext', () => ({
  ...jest.requireActual('app/contexts/ThemeSettingsContext'),
  useThemeSettings: () => ({themeId: mockThemeId}),
}));

const stored = {
  id: 'routine-a',
  text: 'I usually cook at home.',
  updatedAt: 1797316844992,
  category: 'routine',
} as const;
const suggestion = {
  text: 'אני יוצאת להליכה אחרי ארוחת הערב.',
  category: 'routine',
} as const;

const makeRuntime = (
  notes: readonly AiMemoryNote[] = [stored],
  enabled = true,
) => ({
  snapshot: {
    availability: 'ready',
    surface: {kind: 'conversation'},
    activeSpecialist: 'general-chat',
    visibleContext: undefined,
    busy: false,
    error: undefined,
    history: [],
    historyBusy: false,
    draft: 'Untouched draft',
    progress: '',
    messages: [
      {role: 'user', content: suggestion.text},
      {role: 'assistant', content: 'תודה על הפרטים.'},
    ],
    patientMemory: {
      notes,
      enabled,
      instructions: '',
      feedbackCount: 0,
      questionCount: 0,
    },
    memorySuggestion: suggestion,
  } satisfies AiAnalystModuleRuntime['snapshot'],
  saveMemoryNote: jest.fn(async () => undefined),
  deleteMemoryNote: jest.fn(async () => undefined),
  dismissMemorySuggestion: jest.fn(),
  savePatientMemory: jest.fn(async () => undefined),
  clearPatientMemory: jest.fn(async () => undefined),
  setDraft: jest.fn(),
  send: jest.fn(async () => undefined),
  start: jest.fn(async () => undefined),
  retry: jest.fn(async () => undefined),
  cancel: jest.fn(),
  openLanding: jest.fn(),
  openHistory: jest.fn(async () => undefined),
  openHistoryDetail: jest.fn(),
  resumeConversation: jest.fn(async () => undefined),
  deleteConversation: jest.fn(async () => undefined),
  clearHistory: jest.fn(async () => undefined),
  openSettings: jest.fn(),
});

describe('explicit chat memory', () => {
  let tree: renderer.ReactTestRenderer;
  const find = (testID: string) => tree.root.findByProps({testID});
  const absent = (testID: string) =>
    expect(tree.root.findAllByProps({testID})).toHaveLength(0);
  const tap = (testID: string) =>
    act(async () => {
      await find(testID).props.onPress();
    });
  const type = (value: string) =>
    act(() => find('ai-memory-note-input').props.onChangeText(value));
  const visible = () =>
    tree.root
      .findAllByType(Text)
      .map(t => t.props.children)
      .join(' ');
  function render(
    runtime: ReturnType<typeof makeRuntime>,
    panel = false,
    patch: Partial<AiAnalystModuleRuntime['snapshot']> = {},
  ) {
    const subject = {
      ...runtime,
      snapshot: {...runtime.snapshot, ...patch},
    } satisfies AiAnalystModuleRuntime;
    act(() => {
      tree = renderer.create(
        panel ? (
          <PatientMemoryControl locale="en" runtime={subject} />
        ) : (
          <PersonalChat
            locale="he"
            runtime={subject}
            onOpenReports={jest.fn()}
          />
        ),
      );
    });
  }
  afterEach(() => {
    act(() => tree.unmount());
    mockThemeId = 'calmBlue';
  });
  it('follows the dark chat theme and keeps 44pt touch targets', async () => {
    mockThemeId = 'darkFocus';
    act(() => {
      tree = renderer.create(
        <ChatThemeProvider>
          <MemorySuggestion locale="he" runtime={makeRuntime()} />
        </ChatThemeProvider>,
      );
    });
    expect(
      StyleSheet.flatten(find('ai-memory-suggestion').props.style),
    ).toMatchObject({backgroundColor: '#2B3648'});
    const hosts = tree.root.findAllByProps({testID: 'ai-memory-remember'});
    const {style} = hosts[hosts.length - 1]!.props;
    expect(StyleSheet.flatten(style)).toMatchObject({
      minHeight: 44,
      minWidth: 44,
    });
    await tap('ai-memory-edit');
    expect(
      StyleSheet.flatten(find('ai-memory-note-input').props.style)
        .backgroundColor,
    ).not.toBe('#FFFFFF');
    const label = find('ai-memory-note-save').findByType(Text);
    expect(StyleSheet.flatten(label.props.style).color).toBe('#111827');
  });
  it('renders an optional, local-only action row without sending or modifying a chat turn', async () => {
    const r = makeRuntime();
    render(r);
    expect(visible()).toContain('יישלח ל־AI');
    expect(r.saveMemoryNote).not.toHaveBeenCalled();
    await tap('ai-memory-dismiss');
    expect(r.dismissMemorySuggestion).toHaveBeenCalledTimes(1);
    expect(r.saveMemoryNote).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    expect(r.setDraft).not.toHaveBeenCalled();
    expect(find('ai-composer-input').props.value).toBe('Untouched draft');
  });
  it('shows the previous value and saves exactly the approved correction once', async () => {
    const r = makeRuntime();
    render(r, false, {
      memorySuggestion: {...suggestion, replacesId: stored.id},
    });
    expect(visible()).toContain(stored.text);
    const save = find('ai-memory-remember').props.onPress;
    await act(async () => {
      await Promise.all([save(), save()]);
    });
    expect(r.saveMemoryNote).toHaveBeenCalledTimes(1);
    expect(r.saveMemoryNote).toHaveBeenCalledWith({
      ...suggestion,
      id: stored.id,
    });
    expect(visible()).toContain('נשמר לשיחות הבאות');
    absent('ai-memory-suggestion');
  });
  it('allows edits and retries a failed write without exposing the exception', async () => {
    const r = makeRuntime();
    r.saveMemoryNote.mockRejectedValueOnce(new Error('sensitive data'));
    render(r);
    await tap('ai-memory-edit');
    const input = find('ai-memory-note-input').props;
    expect(input.value).toBe(suggestion.text);
    expect(input.maxLength).toBe(MAX_MEMORY_NOTE_LENGTH);
    expect(StyleSheet.flatten(input.style).writingDirection).toBe('rtl');
    type('  ');
    expect(find('ai-memory-note-save').props.disabled).toBe(true);
    type('https://example.org/private');
    expect(find('ai-memory-note-save').props.disabled).toBe(true);
    expect(visible()).toContain('בלי קישורים');
    type('  השבוע יש לי חופש  ');
    await tap('ai-memory-category-temporary');
    await tap('ai-memory-note-save');
    expect(visible()).toContain('השינוי לא נשמר');
    expect(visible()).not.toContain('sensitive data');
    expect(find('ai-memory-note-input').props.value.trim()).toBe(
      'השבוע יש לי חופש',
    );
    await tap('ai-memory-note-save');
    expect(r.saveMemoryNote).toHaveBeenLastCalledWith({
      text: 'השבוע יש לי חופש',
      category: 'temporary',
    });
    expect(r.send).not.toHaveBeenCalled();
    absent('ai-memory-suggestion');
  });
  it('does not suggest saving while disabled', () => {
    render(makeRuntime([], false));
    absent('ai-memory-suggestion');
  });
  it('drops stale suggestions that would recreate deleted details', () => {
    render(makeRuntime(), false, {
      memorySuggestion: {...suggestion, replacesId: 'deleted'},
    });
    absent('ai-memory-suggestion');
  });
  it('shows saved dates and supports adding, editing, canceling and deleting specific notes', async () => {
    const r = makeRuntime();
    render(r, true);
    await tap('ai-memory-toggle');
    expect(visible()).toContain('health information');
    expect(visible()).toContain(formatDateTime(stored.updatedAt, 'en'));
    await tap('ai-memory-add');
    type('Added by me');
    await tap('ai-memory-category-preference');
    await tap('ai-memory-note-save');
    expect(r.saveMemoryNote).toHaveBeenCalledWith({
      text: 'Added by me',
      category: 'preference',
    });
    await tap('ai-memory-note-edit-0');
    expect(find('ai-memory-note-input').props.value).toBe(stored.text);
    type('Changed');
    await tap('ai-memory-note-save');
    expect(r.saveMemoryNote).toHaveBeenLastCalledWith({
      id: stored.id,
      text: 'Changed',
      category: 'routine',
    });
    await tap('ai-memory-note-delete-0');
    await tap('ai-memory-note-cancel-0');
    expect(r.deleteMemoryNote).not.toHaveBeenCalled();
    await tap('ai-memory-note-delete-0');
    await tap('ai-memory-note-confirm-0');
    expect(r.deleteMemoryNote).toHaveBeenCalledWith(stored.id);
  });
  it('allows removal while disabled and confirms clearing all data', async () => {
    const r = makeRuntime([stored], false);
    render(r, true);
    await tap('ai-memory-toggle');
    absent('ai-memory-note-edit-0');
    absent('ai-memory-add');
    find('ai-memory-note-delete-0');
    await tap('ai-memory-clear');
    await tap('ai-memory-clear-cancel');
    expect(r.clearPatientMemory).not.toHaveBeenCalled();
    await tap('ai-memory-clear');
    await tap('ai-memory-clear-confirm');
    expect(r.clearPatientMemory).toHaveBeenCalledTimes(1);
  });
  it('prevents new saves at capacity without evicting existing entries', () => {
    const r = makeRuntime(
      Array.from({length: MAX_MEMORY_NOTES}, (_, index) => ({
        ...stored,
        id: String(index),
      })),
    );
    render(r);
    absent('ai-memory-remember');
    expect(visible()).toContain('למחוק אחד מהפרטים');
  });
});
