import React from 'react';
import {StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {useChatFollowUp} from 'app/product/ai/ChatFollowUp';
import {ChatThemeProvider} from 'app/product/ai/ChatTheme';
import type {AiAnalystModuleRuntime} from 'app/product/ai/runtime';

let mockThemeId = 'darkFocus';
jest.mock('app/contexts/ThemeSettingsContext', () => ({
  useThemeSettings: () => ({themeId: mockThemeId}),
}));

const messages = [
  {
    role: 'assistant',
    content: 'Answer',
    followUp: {
      startDate: '2026-12-08',
      endDate: '2026-12-14',
      hours: '12:00–16:00',
      questions: ['awareness'],
    },
  },
];

function Harness({draft}: {draft: string}) {
  const {form, count} = useChatFollowUp(
    {
      snapshot: {messages, draft, availability: 'ready'},
      sendQuestion: jest.fn(),
    } as unknown as AiAnalystModuleRuntime,
    'he',
  );
  return (
    <ChatThemeProvider>
      {form}
      <Text testID="count">{count}</Text>
    </ChatThemeProvider>
  );
}

describe('chat follow-up form', () => {
  let tree: renderer.ReactTestRenderer;
  const render = (themeId: string) => {
    mockThemeId = themeId;
    act(() => {
      tree = renderer.create(<Harness draft="" />);
    });
  };
  const find = (testID: string) => tree.root.findAllByProps({testID})[0]!;
  const chip = () => find('ai-chat-follow-up-awareness-0');
  const chipStyle = () =>
    StyleSheet.flatten(chip().props.style({pressed: false}));
  const labelStyle = () =>
    StyleSheet.flatten(chip().findByType(Text).props.style);

  afterEach(() => act(() => tree.unmount()));

  it.each([
    ['calmBlue', '#FFFFFF', '#FFFFFF'],
    ['darkFocus', undefined, '#111827'],
  ])('uses the %s palette', (themeId, surface, onSelected) => {
    render(themeId);
    const card = StyleSheet.flatten(find('ai-chat-follow-up').props.style);
    if (surface) {
      expect(card.backgroundColor).toBe(surface);
    } else {
      expect(card.backgroundColor).not.toBe('#FFFFFF');
    }
    expect(labelStyle()).toMatchObject({
      textAlign: 'center',
      writingDirection: 'rtl',
    });
    act(() => chip().props.onPress());
    expect(labelStyle().color).toBe(onSelected);
    expect(chipStyle().borderColor).toBe(chipStyle().backgroundColor);
  });

  it('keeps a selection while a draft is typed and hides when skipped', () => {
    render('darkFocus');
    act(() => chip().props.onPress());
    act(() => tree.update(<Harness draft="עוד פרט" />));
    expect(chip().props.accessibilityState).toEqual({selected: true});
    expect(tree.root.findByProps({testID: 'count'}).props.children).toBe(1);
    act(() => find('ai-chat-follow-up-dismiss').props.onPress());
    expect(
      tree.root.findAllByProps({testID: 'ai-chat-follow-up'}),
    ).toHaveLength(0);
  });
});
