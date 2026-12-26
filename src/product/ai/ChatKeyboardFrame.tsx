import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StyleSheet,
  View,
  type KeyboardEvent,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {recommendationColors as colors} from './RecommendationControls';

type KeyboardBounds = Pick<
  KeyboardEvent['endCoordinates'],
  'screenY' | 'height'
>;

/** Only displace the part of this chat actually covered by the keyboard.
 * Some Android windows already shrink via adjustResize. On edge-to-edge
 * windows the IME can instead cover the shell navigation and then the chat.
 */
export function androidChatOverlap(
  frameBottom: number,
  screenBottom: number,
  keyboard?: KeyboardBounds,
) {
  if (!keyboard || keyboard.height <= 0) {
    return 0;
  }
  // Android reports IME height excluding the navigation bar. Use it when
  // the reported visible window still extends behind the keyboard.
  const topFromHeight = screenBottom - keyboard.height;
  const keyboardTop =
    keyboard.screenY > 0
      ? Math.min(keyboard.screenY, topFromHeight)
      : topFromHeight;
  return Math.max(0, frameBottom - keyboardTop);
}

function AndroidFrame({children}: React.PropsWithChildren) {
  const insets = useSafeAreaInsets();
  const view = useRef<View>(null);
  const [frameBottom, setFrameBottom] = useState(0);
  const [keyboard, setKeyboard] = useState<KeyboardBounds | undefined>(() =>
    Keyboard.metrics(),
  );

  const measureFrame = useCallback(() => {
    // Paper's measureInWindow subtracts the visible status bar. Keyboard
    // screenY includes it. Measure the outer frame, never the padded child.
    view.current?.measureInWindow((_x, y, _width, height) => {
      if (height > 0) {
        setFrameBottom(
          y + height + Math.max(StatusBar.currentHeight ?? 0, insets.top),
        );
      }
    });
  }, [insets.top]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => {
      setKeyboard(event.endCoordinates);
      measureFrame();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboard(undefined),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measureFrame]);

  const paddingBottom = androidChatOverlap(
    frameBottom,
    Dimensions.get('screen').height - insets.bottom,
    keyboard,
  );
  return (
    <View
      ref={view}
      collapsable={false}
      testID="ai-chat-android-frame"
      onLayout={measureFrame}
      style={[styles.frame, {paddingBottom}]}>
      {children}
    </View>
  );
}

function AppleFrame({children}: React.PropsWithChildren) {
  const {top} = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={top}
      style={styles.frame}>
      {children}
    </KeyboardAvoidingView>
  );
}

export function ChatKeyboardFrame({children}: React.PropsWithChildren) {
  if (Platform.OS === 'android') {
    return <AndroidFrame>{children}</AndroidFrame>;
  }
  if (Platform.OS === 'ios') {
    return <AppleFrame>{children}</AppleFrame>;
  }
  return <View style={styles.frame}>{children}</View>;
}

const styles = StyleSheet.create({
  frame: {flex: 1, backgroundColor: colors.page},
});
