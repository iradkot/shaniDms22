import React from 'react';
import {Keyboard, Pressable, StyleSheet, Text, View} from 'react-native';
import type {AiLocale} from '../../modules/ai';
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
  const {s} = useStyles();
  const {messages, busy, error, draft} = runtime.snapshot;
  const {sendQuestion} = runtime;
  const last = messages[messages.length - 1];
  // Never discard text the person has started to write.
  if (busy || error || draft || !sendQuestion || last?.followUp) {
    return null;
  }
  const suggestions = chatSuggestions(last, locale);
  if (!suggestions.length) {
    return null;
  }
  const he = locale === 'he';
  return (
    <View testID="ai-chat-suggestions" style={s.root}>
      <Text style={[s.title, he && s.rtl]}>
        {he ? 'אפשר להמשיך לבדוק' : 'Keep looking'}
      </Text>
      <View style={[s.row, he && s.reverse]}>
        {suggestions.map(({id, label, question}) => (
          <Pressable
            key={id}
            testID={'ai-chat-suggestion-' + id}
            accessibilityRole="button"
            accessibilityLabel={question}
            onPress={() => {
              Keyboard.dismiss();
              sendQuestion(question).catch(() => undefined);
            }}
            style={({pressed}) => [s.chip, pressed && s.pressed]}>
            <Text style={[s.label, he && s.rtl]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    root: {gap: 8},
    title: {fontSize: 13, fontWeight: '600', color: colors.muted},
    row: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {writingDirection: 'rtl', textAlign: 'right'},
    pressed: {opacity: 0.72},
    chip: {
      minHeight: 44,
      maxWidth: '100%',
      paddingHorizontal: 14,
      paddingVertical: 8,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 22,
      backgroundColor: colors.surface,
    },
    label: {
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '600',
      color: colors.teal,
    },
  }),
);
