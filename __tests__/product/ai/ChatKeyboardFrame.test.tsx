import React from 'react';
import {
  DeviceEventEmitter,
  Dimensions,
  Platform,
  StatusBar,
  StyleSheet,
  TextInput,
  type View,
} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {
  androidChatOverlap,
  ChatKeyboardFrame,
} from 'app/product/ai/ChatKeyboardFrame';

describe('chat keyboard frame', () => {
  it('counts only the area covered above bottom navigation on an edge-to-edge phone', () => {
    const bottom = 877 - 45;
    const frame = bottom - 76;
    const keyboard = {screenY: 516, height: 316};
    expect(androidChatOverlap(frame, bottom, keyboard)).toBe(240);
    // The visible window can still report its pre-keyboard height.
    expect(
      androidChatOverlap(frame, bottom, {...keyboard, screenY: bottom}),
    ).toBe(240);
    expect(androidChatOverlap(frame, bottom, {...keyboard, height: 0})).toBe(0);
  });

  it('does not double count a partial or complete system resize', () => {
    const keyboard = {screenY: 400, height: 350};
    expect(androidChatOverlap(450, 750, keyboard)).toBe(50);
    expect(androidChatOverlap(400, 750, keyboard)).toBe(0);
    expect(androidChatOverlap(324, 750, keyboard)).toBe(0);
    expect(androidChatOverlap(674, 750, undefined)).toBe(0);
  });

  it('responds to Android IME show, nested frame changes and hide without remounting the input', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      height: 850,
      width: 390,
      scale: 2,
      fontScale: 1,
    });
    let tree: renderer.ReactTestRenderer | undefined;
    try {
      act(() => {
        tree = renderer.create(
          <ChatKeyboardFrame>
            <TextInput testID="editor" multiline value={'שורה א׳\nשורה ב׳'} />
          </ChatKeyboardFrame>,
        );
      });
      const frame = () =>
        tree!.root.findByProps({testID: 'ai-chat-android-frame'});
      const editor = () => tree!.root.findByProps({testID: 'editor'});
      const original = editor().instance;
      const padding = () =>
        StyleSheet.flatten(frame().props.style).paddingBottom;
      const layout = (bottom: number) => {
        const offset = 56 + (StatusBar.currentHeight ?? 0);
        const view: View = frame().instance;
        jest
          .mocked(view.measureInWindow)
          .mockImplementationOnce(cb => cb(0, 56, 390, bottom - offset));
        act(() => frame().props.onLayout());
      };
      const show = (screenY: number) =>
        act(() => {
          DeviceEventEmitter.emit('keyboardDidShow', {
            endCoordinates: {screenY, height: 850 - screenY},
          });
        });

      layout(774);
      expect(padding()).toBe(0);
      show(510);
      expect(padding()).toBe(264);
      show(420);
      expect(padding()).toBe(354);
      layout(344);
      expect(padding()).toBe(0);
      layout(774);
      expect(padding()).toBe(354);
      act(() => {
        DeviceEventEmitter.emit('keyboardDidHide', {});
      });
      expect(padding()).toBe(0);
      expect(editor().instance).toBe(original);
    } finally {
      act(() => tree?.unmount());
      jest.restoreAllMocks();
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: originalOS,
      });
    }
  });
});
