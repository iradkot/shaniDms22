import React, {useCallback, useMemo} from 'react';
import {Keyboard, Pressable, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {settingsChips} from '../../services/personalChat/settingsAdvice';
import {chatSuggestions} from '../../services/personalChat/suggestions';
import {chatStyles} from './ChatTheme';
import type {AiAnalystModuleRuntime} from './runtime';

/** Tappable follow-ups on the last answer's own chart. Unlike the editable
 * replies, these are complete questions and are sent as they are. */
export function ChatSuggestions({
  locale,
  runtime,
}: {
  locale: AiLocale;
  runtime: AiAnalystModuleRuntime;
}) {
  const {s, colors} = useStyles();
  const {messages, busy, error, draft, settingsAdvice} = runtime.snapshot;
  const {sendQuestion} = runtime;
  const last = messages[messages.length - 1];
  // Never discard text the person has started to write.
  const hidden = Boolean(
    busy || error || draft || !sendQuestion || last?.followUp,
  );
  const suggestions = useMemo(
    () =>
      hidden
        ? []
        : [
            ...chatSuggestions(last, locale),
            // Built from the computed card, and only while the opt-in is on.
            ...(settingsAdvice && last?.role === 'assistant'
              ? settingsChips(
                  last.settingsSuggestion,
                  locale,
                  last.settingsSuggestion?.simulation,
                )
              : []),
          ],
    [hidden, last, locale, settingsAdvice],
  );
  const send = useCallback(
    (question: string) => {
      Keyboard.dismiss();
      sendQuestion?.(question).catch(() => undefined);
    },
    [sendQuestion],
  );
  if (!suggestions.length) {
    return null;
  }
  const he = locale === 'he';
  return (
    <View testID="ai-chat-suggestions" style={s.root}>
      <Text style={[s.title, he && s.rtl]}>
        {he ? 'אפשר להמשיך לבדוק' : 'Keep looking'}
      </Text>
      <View style={s.list}>
        {suggestions.map(({id, label, question}) => (
          <Pressable
            key={id}
            testID={'ai-chat-suggestion-' + id}
            accessibilityRole="button"
            accessibilityLabel={question}
            android_ripple={{color: colors.soft}}
            onPress={() => send(question)}
            style={({pressed}) => [
              s.chip,
              he && s.reverse,
              pressed && s.pressed,
            ]}>
            <Text style={[s.label, he && s.rtl]}>{label}</Text>
            <Icon
              name={he ? 'chevron-left' : 'chevron-right'}
              size={18}
              color={colors.muted}
            />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    root: {gap: 8},
    title: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
      color: colors.muted,
    },
    // Full-width rows: Hebrew labels never fit two to a line.
    list: {gap: 6},
    rtl: {writingDirection: 'rtl', textAlign: 'right'},
    chip: {
      minHeight: 44,
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      backgroundColor: colors.surface,
    },
    reverse: {flexDirection: 'row-reverse'},
    pressed: {backgroundColor: colors.soft},
    label: {
      flexShrink: 1,
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '600',
      color: colors.teal,
    },
  }),
);
