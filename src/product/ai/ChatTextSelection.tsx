import React, {useState} from 'react';
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import type {AiConversationMessage, AiLocale} from '../../modules/ai';
import {plainAnswer} from './chatAnswerBlocks';
import {chatStyles} from './ChatTheme';
import {RecommendationButton} from './RecommendationControls';
import {copyChatText} from './chatClipboard';

const COPY = {
  he: {
    user: 'בחירת טקסט מהשאלה',
    assistant: 'בחירת טקסט מהתשובה',
    hint: 'סמנו את הקטע שתרצו להעתיק.',
    close: 'סגירה',
    copy: 'העתקת הקטע המסומן',
    copied: 'הקטע הועתק',
    error: 'ההעתקה נכשלה. אפשר להעתיק גם דרך תפריט הבחירה.',
  },
  en: {
    user: 'Select text from question',
    assistant: 'Select text from answer',
    hint: 'Select the part you want to copy.',
    close: 'Close',
    copy: 'Copy selection',
    copied: 'Selection copied',
    error: 'Copy failed. You can also copy from the selection menu.',
  },
};

interface SelectionProps {
  locale: AiLocale;
  message: AiConversationMessage;
  index: number;
  formatted?: boolean;
}

/** Native selection on plain Text can be all-or-nothing. This separate field
 * supports a continuous range across formatting, citations and line breaks. */
export function ChatTextSelection({
  locale,
  message,
  index,
  formatted = false,
}: SelectionProps) {
  const {s, colors} = useStyles();
  const [open, setOpen] = useState(false);
  const title = COPY[locale][message.role];
  return (
    <>
      <Pressable
        testID={`ai-chat-select-${index}`}
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={({pressed}) => [s.icon, pressed && s.pressed]}>
        <Icon name="cursor-text" size={19} color={colors.muted} />
      </Pressable>
      {open ? (
        <SelectionDialog
          locale={locale}
          title={title}
          content={formatted ? plainAnswer(message.content) : message.content}
          close={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function SelectionDialog({
  locale,
  title,
  content,
  close,
}: {
  locale: AiLocale;
  title: string;
  content: string;
  close: () => void;
}) {
  const {s, colors} = useStyles();
  // A textarea uses LF offsets. Always slice the string shown in the field.
  const text = content.replace(/\r\n?/g, '\n');
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState<'copied' | 'error'>();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const copySelection = async () => {
    if (!selected) {
      return;
    }
    try {
      await copyChatText(selected);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <SafeAreaProvider style={s.overlay}>
        {/* A sibling, not a parent, so dragging a selection out of the panel
            on web does not count as a tap outside. */}
        <Pressable
          testID="ai-chat-selection-backdrop"
          accessible={false}
          focusable={false}
          onPress={close}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView style={s.center} pointerEvents="box-none">
          <View
            style={s.panel}
            accessibilityViewIsModal
            onAccessibilityEscape={close}>
            <View style={[s.header, rtl && s.reverse]}>
              <Text accessibilityRole="header" style={[s.title, rtl && s.rtl]}>
                {title}
              </Text>
              <Pressable
                testID="ai-chat-selection-close"
                accessibilityRole="button"
                accessibilityLabel={copy.close}
                onPress={close}
                style={({pressed}) => [s.icon, pressed && s.pressed]}>
                <Icon name="close" size={22} color={colors.teal} />
              </Pressable>
            </View>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                s.hint,
                rtl && s.rtl,
                status === 'copied' && s.copied,
                status === 'error' && s.error,
              ]}>
              {status ? copy[status] : copy.hint}
            </Text>
            {/* On Android RN maps readOnly to setEnabled(false), which also
                disables selection. Keep a controlled, keyboard-free copy. */}
            <TextInput
              testID="ai-chat-selection-text"
              accessibilityLabel={title}
              value={text}
              multiline
              readOnly={Platform.OS !== 'android'}
              showSoftInputOnFocus={false}
              inputMode="none"
              contextMenuHidden={false}
              autoCorrect={false}
              spellCheck={false}
              importantForAutofill="no"
              // Android paints this colour as is; iOS makes it translucent.
              selectionColor={
                Platform.OS === 'android' ? colors.teal + '55' : colors.teal
              }
              underlineColorAndroid="transparent"
              onSelectionChange={({
                nativeEvent: {
                  selection: {start, end},
                },
              }) => {
                setStatus(undefined);
                setSelected(
                  start >= 0 && end <= text.length && end > start
                    ? text.slice(start, end)
                    : '',
                );
              }}
              style={[s.field, rtl && s.rtl]}
            />
            <RecommendationButton
              testID="ai-chat-selection-copy"
              label={copy.copy}
              disabled={!selected}
              onPress={copySelection}
            />
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    icon: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pressed: {opacity: 0.55},
    overlay: {flex: 1, backgroundColor: colors.overlay},
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      margin: 16,
    },
    panel: {
      backgroundColor: colors.surface,
      width: '100%',
      maxWidth: 600,
      maxHeight: '94%',
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 22,
      gap: 10,
    },
    header: {flexDirection: 'row', alignItems: 'center', marginVertical: -5},
    title: {fontWeight: '700', fontSize: 18, color: colors.ink, flex: 1},
    hint: {fontSize: 14, lineHeight: 19, color: colors.muted},
    copied: {color: colors.teal, fontWeight: '600'},
    error: {color: colors.error, fontWeight: '600'},
    field: {
      fontSize: 17,
      lineHeight: 26,
      color: colors.ink,
      flexShrink: 1,
      minHeight: 76,
      backgroundColor: colors.page,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      textAlignVertical: 'top',
      ...(Platform.OS === 'web'
        ? {fieldSizing: 'content', userSelect: 'text'}
        : {}),
    },
  }),
);
