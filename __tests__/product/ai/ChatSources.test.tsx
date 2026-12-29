import React from 'react';
import {StyleSheet} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import * as themeSettings from '../../../src/contexts/ThemeSettingsContext';
import {ChatSources} from '../../../src/product/ai/ChatSources';
import {MAX_CHAT_ENDPOINTS} from '../../../src/services/personalChat/external';

const source = {id: 'source-first', name: 'Food', url: 'https://example.org/food'};
const setup = (endpoints: readonly (typeof source)[] = [], locale: 'he' | 'en' = 'he') => {
  const onClose = jest.fn();
  const onSave = jest.fn(async () => undefined);
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <ChatSources
        locale={locale}
        webEnabled={false}
        endpoints={endpoints}
        onClose={onClose}
        onSave={onSave}
      />,
    );
  });
  const control = (testID: string) => tree.root.findByProps({testID}).props;
  const change = (id: string, value: string) => act(() => control(id).onChangeText(value));
  const press = (id: string) => act(() => control(id).onPress());
  return {tree, onClose, onSave, control, change, press};
};

describe('Chat sources', () => {
  it('requires explicit save and a public URL, then saves the same Hebrew source and switch together', async () => {
    const {tree, onClose, onSave, control, change, press} = setup();
    act(() => control('chat-sources-web').onValueChange(true));
    press('chat-source-add');
    change('chat-source-name-0', 'מזון');
    change('chat-source-url-0', 'https://example.org/data?key=private');
    await press('chat-sources-save');
    expect(control('chat-sources-error').children).not.toContain('private');
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    change('chat-source-url-0', 'https://example.org/data');
    await press('chat-sources-save');
    expect(onSave).toHaveBeenCalledWith(
      [{id: expect.stringMatching(/^source-/), name: 'מזון', url: 'https://example.org/data'}],
      true,
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('keeps edits after failure and preserves the source ID on retry', async () => {
    const {tree, onSave, onClose, control, change, press} = setup([source], 'en');
    onSave.mockRejectedValueOnce(new Error('server details'));
    change('chat-source-name-0', 'Nutrition');
    await press('chat-sources-save');
    expect(onClose).not.toHaveBeenCalled();
    expect(control('chat-sources-error').children).not.toContain('server details');
    expect(control('chat-source-name-0').value).toBe('Nutrition');
    await press('chat-sources-save');
    expect(onSave).toHaveBeenLastCalledWith([{...source, name: 'Nutrition'}], false);
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('limits entries and discards unsaved removal on cancel', () => {
    const endpoints = Array.from({length: MAX_CHAT_ENDPOINTS}, (_, index) => ({
      id: `source-${index}`, name: `Data ${index}`, url: `https://example.org/data/${index}`,
    }));
    const {tree, onSave, onClose, press, control} = setup(endpoints);
    expect(tree.root.findAllByProps({testID: 'chat-source-add'})).toHaveLength(0);
    press('chat-source-remove-0');
    expect(control('chat-source-name-0').value).toBe('Data 1');
    expect(control('chat-source-add').disabled).toBe(false);
    press('chat-sources-cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('follows the chat theme although it opens outside the chat', () => {
    const settings = themeSettings.useThemeSettings;
    const spy = jest
      .spyOn(themeSettings, 'useThemeSettings')
      .mockImplementation(() => ({...settings(), themeId: 'darkFocus'}));
    try {
      const {tree, control} = setup([source]);
      const style = StyleSheet.flatten(control('chat-source-name-0').style);
      expect(style.backgroundColor).not.toBe('#FFFFFF');
      expect(style.color).not.toBe('#163A38');
      act(() => tree.unmount());
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps every edit when several arrive in one update', () => {
    const {tree, control} = setup([source]);
    act(() => {
      control('chat-source-name-0').onChangeText('Meals');
      control('chat-source-add').onPress();
      control('chat-source-url-0').onChangeText('https://example.org/meals');
    });
    expect(control('chat-source-name-0').value).toBe('Meals');
    expect(control('chat-source-url-0').value).toBe('https://example.org/meals');
    expect(control('chat-source-name-1').value).toBe('');
    act(() => tree.unmount());
  });
});
