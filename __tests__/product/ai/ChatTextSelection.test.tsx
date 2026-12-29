import React from 'react';
import {Keyboard, Platform, StyleSheet} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import type {AiConversationMessage} from 'app/modules/ai';
import {ChatTextSelection} from 'app/product/ai/ChatTextSelection';
import {copyChatText} from 'app/product/ai/chatClipboard';
import {PersonalChatMessage} from 'app/product/ai/PersonalChatMessage';
import type {AiAnalystModuleRuntime} from 'app/product/ai/runtime';

jest.mock('app/product/ai/chatClipboard', () => ({
  copyChatText: jest.fn(async () => undefined),
}));

describe('selecting part of a personal chat message', () => {
  const originalOS = Platform.OS;
  const runtime = {snapshot: {}} as AiAnalystModuleRuntime;
  let tree: renderer.ReactTestRenderer;
  const find = (testID: string) => tree.root.findByProps({testID});
  const render = (message: AiConversationMessage) =>
    act(() => {
      tree = renderer.create(
        <PersonalChatMessage
          locale="he"
          index={0}
          message={message}
          runtime={runtime}
        />,
      );
    });
  const open = () => act(() => find('ai-chat-select-0').props.onPress());
  const select = (start: number, end: number) =>
    act(() =>
      find('ai-chat-selection-text').props.onSelectionChange({
        nativeEvent: {selection: {start, end}},
      }),
    );
  const copy = () =>
    act(async () => {
      await find('ai-chat-selection-copy').props.onPress();
    });

  afterEach(() => {
    act(() => tree.unmount());
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalOS,
    });
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('keeps Android question selection enabled without showing a keyboard', async () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const content = 'בדיקה 👋\r\n**ABC** מה השתנה?';
    render({role: 'user', content});
    const text = find('ai-chat-text-0').props;
    expect(text).toMatchObject({accessible: true, selectable: true});
    expect(StyleSheet.flatten(text.style).userSelect).toBe('text');
    open();
    expect(dismiss).toHaveBeenCalled();
    expect(find('ai-chat-selection-text').props).toMatchObject({
      value: content.replace('\r\n', '\n'),
      multiline: true,
      readOnly: false,
      inputMode: 'none',
      showSoftInputOnFocus: false,
      contextMenuHidden: false,
    });
    expect(find('ai-chat-selection-copy').props.disabled).toBe(true);
    const range = '👋\n**ABC** ';
    const start = content.indexOf('👋');
    select(start, start + range.length);
    expect(copyChatText).not.toHaveBeenCalled();
    await copy();
    expect(copyChatText).toHaveBeenCalledWith(range);
    expect(copyChatText).toHaveBeenCalledTimes(1);
    act(() => find('ai-chat-selection-close').props.onPress());
    open();
    expect(find('ai-chat-selection-copy').props.disabled).toBe(true);
  });

  it('keeps literal markup in a saved message displayed as plain text', () => {
    const content = '## Summary\n* **Total**';
    act(() => {
      tree = renderer.create(
        <ChatTextSelection
          locale="en"
          index={0}
          message={{role: 'assistant', content}}
        />,
      );
    });
    open();
    expect(find('ai-chat-selection-text').props.value).toBe(content);
    act(() => find('ai-chat-selection-backdrop').props.onPress());
    expect(
      tree.root.findAllByProps({testID: 'ai-chat-selection-text'}),
    ).toHaveLength(0);
  });

  it('copies a single range across assistant formatting, newlines and citations', async () => {
    Object.defineProperty(Platform, 'OS', {configurable: true, value: 'ios'});
    render({
      role: 'assistant',
      content: '## נתונים\n- **סיכום** 32.4 [1] ליום',
      sources: [{title: 'Overview', url: 'https://example.org/overview'}],
    });
    expect(find('ai-chat-text-0').props).toMatchObject({
      accessible: true,
      selectable: true,
    });
    open();
    const visible = 'נתונים\n• סיכום 32.4 [1] ליום';
    expect(find('ai-chat-selection-text').props).toMatchObject({
      value: visible,
      readOnly: true,
    });
    const end = visible.indexOf(' ליום');
    select(2, end);
    jest.mocked(copyChatText).mockRejectedValueOnce(new Error('denied'));
    await copy();
    expect(
      tree.root.findAllByProps({
        children: 'ההעתקה נכשלה. אפשר להעתיק גם דרך תפריט הבחירה.',
      }),
    ).not.toHaveLength(0);
    await copy();
    expect(copyChatText).toHaveBeenLastCalledWith(visible.slice(2, end));
    select(end, end);
    expect(find('ai-chat-selection-copy').props.disabled).toBe(true);
    select(0, visible.length + 1);
    await copy();
    expect(copyChatText).toHaveBeenCalledTimes(2);
  });
});
