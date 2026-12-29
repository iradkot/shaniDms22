import React from 'react';
import {Linking, Modal, Platform, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import Clipboard from '@react-native-clipboard/clipboard';
import {PersonalChat} from 'app/product/ai/PersonalChat';
import type {AiAnalystModuleRuntime} from 'app/product/ai/runtime';
import {pilotAiNotice} from 'app/modules/releaseSafety/policy';

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {setString: jest.fn()},
}));

const fixture = (
  overrides: Partial<AiAnalystModuleRuntime['snapshot']> = {},
): AiAnalystModuleRuntime => ({
  snapshot: {
    availability: 'ready',
    surface: {kind: 'landing'},
    activeSpecialist: 'general-chat',
    visibleContext: undefined,
    messages: [],
    draft: '',
    busy: false,
    progress: '',
    error: undefined,
    history: [],
    historyBusy: false,
    patientMemory: {
      enabled: true,
      instructions: '',
      feedbackCount: 0,
      questionCount: 0,
    },
    ...overrides,
  },
  setDraft: jest.fn(),
  start: jest.fn(async () => undefined),
  send: jest.fn(async () => undefined),
  sendQuestion: jest.fn(async () => undefined),
  retry: jest.fn(async () => undefined),
  cancel: jest.fn(),
  openLanding: jest.fn(),
  openHistory: jest.fn(async () => undefined),
  openHistoryDetail: jest.fn(),
  resumeConversation: jest.fn(async () => undefined),
  deleteConversation: jest.fn(async () => undefined),
  clearHistory: jest.fn(async () => undefined),
  openSettings: jest.fn(),
  saveFeedback: jest.fn(async () => undefined),
  savePatientMemory: jest.fn(async () => undefined),
  clearPatientMemory: jest.fn(async () => undefined),
});

describe('PersonalChat', () => {
  let tree: renderer.ReactTestRenderer;
  const find = (testID: string) => tree.root.findByProps({testID});
  const press = (testID: string) =>
    act(() => {
      find(testID).props.onPress();
    });
  const absent = (testID: string) =>
    expect(tree.root.findAllByProps({testID})).toHaveLength(0);
  const previousChannel = globalThis.__SHANI_RELEASE_CHANNEL__;
  beforeEach(() => {
    globalThis.__SHANI_RELEASE_CHANNEL__ = 'pilot';
  });
  afterEach(() => {
    act(() => tree.unmount());
    globalThis.__SHANI_RELEASE_CHANNEL__ = previousChannel;
    jest.restoreAllMocks();
  });

  it('opens an empty Hebrew composer with starter questions about past data and no automatic requests', () => {
    const runtime = fixture();
    act(() => {
      tree = renderer.create(
        <PersonalChat
          locale="he"
          runtime={runtime}
          onOpenReports={jest.fn()}
        />,
      );
    });
    expect(runtime.send).not.toHaveBeenCalled();
    expect(runtime.sendQuestion).not.toHaveBeenCalled();
    expect(
      tree.root
        .findAllByType(Text)
        .filter(item => item.props.children === pilotAiNotice('he')),
    ).toHaveLength(1);
    const input = find('ai-composer-input').props;
    expect(StyleSheet.flatten(input.style).writingDirection).toBe('rtl');
    expect(input.multiline).toBe(true);
    expect(input.maxLength).toBe(8000);
    expect(find('ai-send').props.disabled).toBe(true);
    expect(find('ai-chat-starter-1').props.accessibilityLabel).toContain(
      'בטווח',
    );
    ['בלילות', 'ארוחה', 'נמוכים'].forEach((topic, index) =>
      expect(
        find(`ai-chat-starter-${index + 2}`).props.accessibilityLabel,
      ).toContain(topic),
    );
    absent('ai-chat-starter-5');
    absent('ai-patient-memory');
    press('ai-chat-starter-0');
    expect(runtime.sendQuestion).toHaveBeenCalledWith(
      expect.stringContaining('אינסולין'),
    );
    press('ai-new-chat');
    press('ai-history-open');
    expect(runtime.openLanding).toHaveBeenCalled();
    expect(runtime.openHistory).toHaveBeenCalled();
  });

  it('keeps previous reports, AI settings, data sources and memory behind one menu', () => {
    const runtime = fixture({visibleContext: 'Recorded data'});
    const reports = jest.fn();
    const sources = jest.fn();
    act(() => {
      tree = renderer.create(
        <PersonalChat
          locale="en"
          runtime={runtime}
          onOpenReports={reports}
          onManageSources={sources}
        />,
      );
    });
    press('ai-chat-more');
    absent('ai-copy-conversation');
    find('ai-patient-memory');
    absent('ai-visible-context');
    press('ai-context-toggle');
    expect(find('ai-visible-context').props.children).toBe('Recorded data');
    press('ai-chat-reports');
    expect(reports).toHaveBeenCalled();
    press('ai-chat-more');
    press('ai-open-settings-from-landing');
    expect(runtime.openSettings).toHaveBeenCalled();
    press('ai-chat-more');
    press('ai-chat-sources');
    if (Platform.OS === 'ios') {
      expect(sources).not.toHaveBeenCalled();
      act(() => tree.root.findByType(Modal).props.onDismiss());
    }
    expect(sources).toHaveBeenCalledTimes(1);
  });

  it('opens one source at a time and keeps the details selectable and scoped to the last answer', () => {
    const checks = [
      'Nightscout · השוואה לפי שעות · 2026-01-08 – 2026-01-14 · מתחת ל־70 5% · מול 2026-01-01 – 2026-01-07 · מתחת ל־70 6%',
      'בדיקת המשך · Nightscout · סוכר לפי שעה · 2026-01-11 · מינימום 50 mg/dL · תיעוד חלקי',
      'מודל התשובה · fixture',
      'token=secret',
    ];
    const runtime = fixture({
      visibleContext: 'private context',
      messages: [{role: 'assistant', content: 'data', checks}],
    });
    act(() => {
      tree = renderer.create(
        <PersonalChat
          locale="he"
          runtime={runtime}
          onOpenReports={jest.fn()}
        />,
      );
    });
    press('ai-chat-more');
    absent('ai-visible-context');
    press('ai-context-toggle');
    expect(find('ai-check-toggle-0').props.accessibilityLabel).toContain(
      '2026-01-08 עד 2026-01-14',
    );
    absent('ai-check-details-0');
    absent('ai-check-toggle-2');
    expect(JSON.stringify(tree.toJSON())).not.toMatch(
      /private context|token=secret/,
    );
    press('ai-check-toggle-0');
    expect(find('ai-check-toggle-0').props.accessibilityState.expanded).toBe(
      true,
    );
    expect(find('ai-check-details-0').props).toMatchObject({
      selectable: true,
      children: 'מתחת ל־70 5%\nמול 2026-01-01 עד 2026-01-07\nמתחת ל־70 6%',
    });
    press('ai-check-toggle-1');
    absent('ai-check-details-0');
    expect(find('ai-check-details-1').props.children).toContain('תיעוד חלקי');
    press('ai-context-toggle');
    press('ai-context-toggle');
    absent('ai-check-details-1');
  });

  it('copies the full thread from the menu only on demand and offers a selectable fallback', async () => {
    const messages = [
      {role: 'user', content: 'אתמול?'},
      {
        role: 'assistant',
        content: 'תוצאה',
        checks: ['Nightscout · 2026-12-12'],
      },
    ] as const;
    const render = (busy: boolean) => (
      <PersonalChat
        locale="he"
        runtime={fixture({
          busy,
          messages: messages.slice(1),
          transcript: {messages},
          visibleContext: 'Private context',
          draft: 'Unsent draft',
        })}
        onOpenReports={jest.fn()}
      />
    );
    const setString = jest.mocked(Clipboard.setString);
    setString.mockClear();
    act(() => {
      tree = renderer.create(render(true));
    });
    press('ai-chat-more');
    const copy = () =>
      act(async () => {
        await find('ai-copy-conversation').props.onPress();
      });
    expect(find('ai-copy-conversation').props.disabled).toBe(true);
    await copy();
    expect(setString).not.toHaveBeenCalled();
    act(() => tree.update(render(false)));
    setString.mockImplementationOnce(() => {
      throw new Error('Private failure');
    });
    await copy();
    const fallback = find('ai-copy-fallback').props;
    expect(fallback.selectable).toBe(true);
    expect(fallback.children).toContain('שאלה 1\nאתמול?');
    expect(fallback.children).toContain('תשובה 1\nתוצאה');
    expect(fallback.children).toContain('Nightscout · 2026-12-12');
    expect(fallback.children).not.toMatch(/Private|Unsent/);
    await copy();
    expect(setString).toHaveBeenLastCalledWith(fallback.children);
    expect(find('ai-copy-conversation').props.accessibilityLabel).toBe(
      'השיחה הועתקה',
    );
    absent('ai-copy-fallback');
  });

  it('offers one editable reply path for a memory check without sending a turn or replacing a draft', () => {
    const runtime = fixture({
      messages: [{role: 'assistant', content: 'את עדיין עושה פילאטיס בערב?'}],
      patientMemory: {
        enabled: true,
        instructions: '',
        feedbackCount: 0,
        questionCount: 0,
        notes: [
          {
            id: 'note',
            text: 'פילאטיס בערב',
            category: 'routine',
            updatedAt: 10,
          },
        ],
      },
    });
    const render = (value: AiAnalystModuleRuntime) => (
      <PersonalChat locale="he" runtime={value} onOpenReports={jest.fn()} />
    );
    act(() => {
      tree = renderer.create(render(runtime));
    });
    press('ai-chat-reply-1');
    expect(runtime.setDraft).toHaveBeenCalledWith('זה השתנה ');
    expect(runtime.send).not.toHaveBeenCalled();
    act(() =>
      tree.update(
        render({
          ...runtime,
          snapshot: {...runtime.snapshot, draft: 'זה השתנה'},
        }),
      ),
    );
    absent('ai-chat-reply-1');
    act(() =>
      tree.update(
        render({
          ...runtime,
          snapshot: {
            ...runtime.snapshot,
            messages: [{role: 'assistant', content: 'איך נראה הערב שלך?'}],
          },
        }),
      ),
    );
    absent('ai-chat-reply-1');
  });

  const followUp = {
    role: 'assistant',
    content: 'Observed a pattern',
    answeredAt: 123,
    followUp: {
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      hours: '12:00–16:00',
      questions: ['awareness', 'meal', 'activity'],
    },
  } as const;

  it('sends selected answers once with the existing draft, without treating a skipped question as a negative', () => {
    const runtime = fixture({messages: [followUp], draft: 'הייתי בבית'});
    act(() => {
      tree = renderer.create(
        <PersonalChat
          locale="he"
          runtime={runtime}
          onOpenReports={jest.fn()}
        />,
      );
    });
    press('ai-chat-follow-up-awareness-0');
    press('ai-chat-follow-up-awareness-1');
    press('ai-chat-follow-up-meal-2');
    press('ai-chat-follow-up-activity-1');
    press('ai-chat-follow-up-activity-1');
    expect(
      find('ai-chat-follow-up-awareness-0').props.accessibilityState.selected,
    ).toBe(false);
    expect(
      find('ai-chat-follow-up-awareness-1').props.accessibilityState.selected,
    ).toBe(true);
    expect(find('ai-composer-input').props.value).toBe('הייתי בבית');
    expect(runtime.setDraft).not.toHaveBeenCalled();
    expect(runtime.sendQuestion).not.toHaveBeenCalled();
    press('ai-send');
    expect(runtime.send).not.toHaveBeenCalled();
    expect(runtime.sendQuestion).toHaveBeenCalledTimes(1);
    const text = jest.mocked(runtime.sendQuestion!).mock.calls[0]![0];
    expect(text).toContain('לא הרגשתי אותן');
    expect(text).toContain('אכלתי מאוחר יותר');
    expect(text).toContain('הייתי בבית');
    expect(text).not.toMatch(/כן, הרגשתי|פעילות/);
  });

  it('keeps selections local to one answer and lets the user dismiss or bypass them without losing text', () => {
    const runtime = fixture({messages: [followUp]});
    const render = (scope: string, draft = '', busy = false) => (
      <PersonalChat
        locale="en"
        runtime={{
          ...runtime,
          snapshot: {
            ...runtime.snapshot,
            recommendationContextKey: scope,
            draft,
            busy,
          },
        }}
        onOpenReports={jest.fn()}
      />
    );
    act(() => {
      tree = renderer.create(render('first'));
    });
    expect(find('ai-send').props.disabled).toBe(true);
    press('ai-chat-follow-up-activity-0');
    expect(find('ai-send').props.disabled).toBe(false);
    press('ai-send');
    const sent = jest.mocked(runtime.sendQuestion!).mock.calls[0]![0];
    expect(sent).toContain('Yes');
    act(() => tree.update(render('first', '', true)));
    absent('ai-chat-follow-up');
    // Cancelling a turn puts the submitted text back into the editor.
    act(() => tree.update(render('first', sent)));
    absent('ai-chat-follow-up');
    expect(find('ai-composer-input').props.value).toBe(sent);
    act(() => tree.update(render('first')));
    expect(find('ai-send').props.disabled).toBe(true);
    press('ai-chat-follow-up-activity-0');
    act(() => tree.update(render('second')));
    expect(find('ai-send').props.disabled).toBe(true);
    press('ai-chat-follow-up-meal-1');
    act(() => tree.update(render('second', 'a'.repeat(8000))));
    expect(find('ai-send').props.disabled).toBe(true);
    act(() => tree.update(render('second', 'Another question')));
    press('ai-chat-follow-up-dismiss');
    absent('ai-chat-follow-up');
    expect(find('ai-composer-input').props.value).toBe('Another question');
    press('ai-send');
    expect(runtime.send).toHaveBeenCalledTimes(1);
    expect(runtime.sendQuestion).toHaveBeenCalledTimes(1);
    expect(runtime.setDraft).not.toHaveBeenCalled();
  });

  it('submits the draft, exposes accessible stop and retry, then restores editing', () => {
    const draft = fixture({draft: 'Yesterday?'});
    const render = (runtime: AiAnalystModuleRuntime) => (
      <PersonalChat locale="en" runtime={runtime} onOpenReports={jest.fn()} />
    );
    act(() => {
      tree = renderer.create(render(draft));
    });
    find('ai-composer-input').props.onChangeText('Yesterday?');
    expect(draft.setDraft).toHaveBeenCalledWith('Yesterday?');
    press('ai-send');
    expect(draft.send).toHaveBeenCalledTimes(1);
    const pending = fixture({busy: true, progress: 'Reading history…'});
    act(() => tree.update(render(pending)));
    expect(find('ai-chat-progress').props.accessibilityLiveRegion).toBe(
      'polite',
    );
    expect(find('ai-composer-input').props.readOnly).toBe(true);
    absent('ai-send');
    press('ai-cancel');
    expect(pending.cancel).toHaveBeenCalledTimes(1);
    const failed = fixture({error: 'Try again', draft: 'Yesterday?'});
    act(() => tree.update(render(failed)));
    expect(find('ai-composer-input').props.readOnly).toBe(false);
    expect(find('ai-composer-input').props.value).toBe('Yesterday?');
    press('ai-retry');
    expect(failed.retry).toHaveBeenCalledTimes(1);
  });

  it('only opens verified HTTPS citations, copies the answer on demand and records feedback', async () => {
    const url = 'https://example.org/overview';
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const content = '**Summary** [1] [2] [3] [4]\n- recorded values';
    const runtime = fixture({
      messages: [
        {role: 'user', content: 'Show the source'},
        {
          role: 'assistant',
          content,
          sources: [
            {title: 'Overview', url},
            {title: 'Private', url: 'https://localhost/forbidden'},
            {title: 'Untrusted', url: 'file:///not-allowed'},
          ],
        },
      ],
    });
    act(() => {
      tree = renderer.create(
        <PersonalChat
          locale="en"
          runtime={runtime}
          onOpenReports={jest.fn()}
        />,
      );
    });
    expect(open).not.toHaveBeenCalled();
    absent('ai-source-1');
    absent('ai-source-2');
    const inline = tree.root
      .findAllByType(Text)
      .filter(node => node.props.accessibilityRole === 'link');
    expect(inline).toHaveLength(1);
    act(() => inline[0]!.props.onPress());
    press('ai-source-0');
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith(url);
    await act(async () => {
      await find('ai-chat-copy-1').props.onPress();
    });
    expect(Clipboard.setString).toHaveBeenCalledWith(content);
    press('ai-chat-helpful-1');
    expect(runtime.saveFeedback).toHaveBeenCalledWith({
      messageIndex: 1,
      rating: 'helpful',
      reasons: [],
    });
  });

  it('saves feedback through the latest runtime after typing, and refreshes the rating', () => {
    const messages = [
      {role: 'user' as const, content: 'Yesterday?'},
      {role: 'assistant' as const, content: 'Recorded values'},
    ];
    const show = (runtime: AiAnalystModuleRuntime) => (
      <PersonalChat locale="en" runtime={runtime} onOpenReports={jest.fn()} />
    );
    const first = fixture({messages});
    act(() => {
      tree = renderer.create(show(first));
    });
    const typed = fixture({messages, draft: 'More'});
    act(() => tree.update(show(typed)));
    press('ai-chat-helpful-1');
    expect(first.saveFeedback).not.toHaveBeenCalled();
    expect(typed.saveFeedback).toHaveBeenCalledTimes(1);
    act(() =>
      tree.update(
        show(
          fixture({
            messages,
            messageFeedback: {1: {rating: 'helpful', reasons: []}},
          }),
        ),
      ),
    );
    expect(find('ai-chat-helpful-1').props.disabled).toBe(true);
    act(() => tree.update(show(fixture({messages, busy: true}))));
    expect(find('ai-chat-not-helpful-1').props.disabled).toBe(true);
  });

  it.each(['disabled', 'missing-credentials'] as const)(
    'offers setup instead of a dead composer for %s',
    availability => {
      const runtime = fixture({availability});
      act(() => {
        tree = renderer.create(
          <PersonalChat
            locale="en"
            runtime={runtime}
            onOpenReports={jest.fn()}
          />,
        );
      });
      absent('ai-composer-input');
      absent('ai-chat-starter-0');
      press('ai-open-settings');
      expect(runtime.openSettings).toHaveBeenCalled();
    },
  );
});
