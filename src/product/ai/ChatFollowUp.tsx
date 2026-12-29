import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {AiLocale, ChatFollowUp} from '../../modules/ai';
import {
  followUpPrompts,
  formatFollowUpReply,
  parseFollowUpReply,
} from '../../services/personalChat/followUp';
import {chatStyles} from './ChatTheme';
import type {AiAnalystModuleRuntime} from './runtime';

type Answers = Readonly<Record<string, string>>;
const NO_ANSWERS: Answers = {};

const ChatFollowUpForm = React.memo(function ChatFollowUpForm({
  value,
  locale,
  answers,
  onChange,
}: {
  value: ChatFollowUp;
  locale: AiLocale;
  answers: Answers;
  onChange(next: Answers | undefined): void;
}) {
  const {s} = useStyles();
  const prompts = useMemo(
    () => followUpPrompts(value, locale),
    [value, locale],
  );
  const he = locale === 'he';
  const rtl = he && s.rtl;
  // Centred labels need the direction without right alignment.
  const rtlDir = he && s.rtlDir;
  const reverse = he && s.reverse;
  return (
    <View testID="ai-chat-follow-up" style={s.card}>
      <View style={[s.heading, reverse]}>
        <Text accessibilityRole="header" style={[s.title, rtl]}>
          {he ? 'מה עוד כדאי לדעת?' : 'What else should I know?'}
        </Text>
        <Pressable
          accessibilityRole="button"
          testID="ai-chat-follow-up-dismiss"
          onPress={() => onChange(undefined)}
          style={({pressed}) => [s.dismiss, pressed && s.pressed]}>
          <Text style={[s.dismissText, rtlDir]}>{he ? 'דילוג' : 'Skip'}</Text>
        </Pressable>
      </View>
      <Text style={[s.hint, rtl]}>
        {he
          ? 'אפשר לבחור רק מה שמתאים ולהוסיף פרטים בהודעה.'
          : 'Answer any that apply and add details in your message.'}
      </Text>
      {prompts.map(({id, question, choices}) => (
        <View key={id} style={s.group}>
          <Text selectable style={[s.question, rtl]}>
            {question}
          </Text>
          <View style={[s.choices, reverse]}>
            {choices.map((choice, index) => {
              const selected = answers[id] === choice;
              return (
                <Pressable
                  key={choice}
                  accessibilityRole="button"
                  accessibilityLabel={question + ' ' + choice}
                  accessibilityState={{selected}}
                  aria-pressed={selected}
                  testID={`ai-chat-follow-up-${id}-${index}`}
                  onPress={() => {
                    const next = {...answers};
                    if (selected) {
                      delete next[id];
                    } else {
                      next[id] = choice;
                    }
                    onChange(next);
                  }}
                  style={({pressed}) => [
                    s.chip,
                    choices.length === 4 && s.pair,
                    selected && s.selected,
                    pressed && s.pressed,
                  ]}>
                  <Text style={[s.label, rtlDir, selected && s.selectedLabel]}>
                    {choice}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
});

// Selections are local to this answer. The existing keyboard-aware composer
// remains the only editor and the only action that can send a message.
export function useChatFollowUp(
  runtime: AiAnalystModuleRuntime,
  locale: AiLocale,
) {
  const {messages, busy, error, recommendationContextKey, draft, availability} =
    runtime.snapshot;
  const last = messages[messages.length - 1];
  const value = last?.role === 'assistant' && last.followUp;
  // Typing a draft must not serialise the follow-up again.
  const key = useMemo(
    () =>
      JSON.stringify([
        recommendationContextKey,
        locale,
        messages.length,
        last?.answeredAt,
        value,
        busy,
        availability,
      ]),
    [
      recommendationContextKey,
      locale,
      messages.length,
      last?.answeredAt,
      value,
      busy,
      availability,
    ],
  );
  const [selection, setSelection] = useState<{
    key: string;
    answers: Answers | undefined;
  }>();
  const current = selection?.key === key ? selection : undefined;
  // Drop unsent selections when switching threads or sending a message, even
  // if a cancellation later brings the same answer back into view.
  useEffect(() => setSelection(undefined), [key]);
  const onChange = useCallback(
    (next: Answers | undefined) => setSelection({key, answers: next}),
    [key],
  );
  if (
    !value ||
    !runtime.sendQuestion ||
    busy ||
    error ||
    availability !== 'ready' ||
    (current && !current.answers) ||
    // Cancellation restores the full message, including any selected answers.
    parseFollowUpReply(value, locale, draft)
  ) {
    return {form: null, count: 0, reply: ''};
  }
  const answers = current?.answers ?? NO_ANSWERS;
  const count = Object.keys(answers).length;
  return {
    form: (
      <ChatFollowUpForm
        value={value}
        locale={locale}
        answers={answers}
        onChange={onChange}
      />
    ),
    count,
    reply: count ? formatFollowUpReply(value, locale, answers, draft) : '',
  };
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    card: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingHorizontal: 14,
      paddingTop: 4,
      paddingBottom: 14,
    },
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    rtlDir: {writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    pressed: {opacity: 0.7},
    heading: {flexDirection: 'row', alignItems: 'center', gap: 8},
    title: {flex: 1, color: colors.ink, fontSize: 17, fontWeight: '700'},
    dismiss: {minWidth: 44, minHeight: 44, justifyContent: 'center'},
    dismissText: {
      color: colors.teal,
      fontSize: 14,
      fontWeight: '600',
      textAlign: 'center',
    },
    hint: {color: colors.muted, fontSize: 14, lineHeight: 20},
    group: {gap: 8, paddingTop: 14},
    question: {
      color: colors.ink,
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '600',
      userSelect: 'text',
    },
    choices: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
    chip: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.soft,
      minHeight: 44,
      minWidth: 48,
      maxWidth: '100%',
      paddingHorizontal: 14,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pair: {flexBasis: '48%', flexGrow: 1, paddingHorizontal: 10},
    label: {
      color: colors.teal,
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '600',
      textAlign: 'center',
    },
    selected: {backgroundColor: colors.teal, borderColor: colors.teal},
    selectedLabel: {color: colors.onTeal},
  }),
);
