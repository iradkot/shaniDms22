import React, {useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {copyChatText} from './chatClipboard';
import {formatChatTranscript, type ChatTranscript} from './chatTranscript';
import {chatStyles} from './ChatTheme';

const labels = {
  he: {
    copy: 'העתקת כל השיחה',
    partial: 'העתקת השיחה השמורה',
    notice: 'כולל בדיקות ומקורות. התוכן עשוי לכלול מידע רפואי.',
    missing: 'תחילת השיחה לא נשמרה. יועתק החלק הזמין בלבד.',
    wait: 'אפשר להעתיק כשהתשובה תושלם.',
    copied: 'השיחה הועתקה',
    failed: 'ההעתקה נכשלה. אפשר לנסות שוב או לסמן את הטקסט למטה.',
  },
  en: {
    copy: 'Copy entire chat',
    partial: 'Copy saved conversation',
    notice: 'Includes checks and sources. May contain health information.',
    missing: 'Only the retained part of this conversation can be copied.',
    wait: 'Copy when the reply is complete.',
    copied: 'Chat copied',
    failed: 'Copy failed. Retry or select the text below.',
  },
};

export function CopyConversationAction({
  locale,
  transcript,
  busy = false,
}: {
  readonly locale: AiLocale;
  readonly transcript: ChatTranscript;
  readonly busy?: boolean;
}) {
  const {s, colors} = useStyles();
  const copy = labels[locale];
  const rtl = locale === 'he';
  const [status, setStatus] = useState<'copied' | 'failed'>();
  const {messages, truncated} = transcript;
  const showFallback = status === 'failed' && !busy;
  const fallback = useMemo(
    () => (showFallback ? formatChatTranscript(transcript, locale) : ''),
    [showFallback, transcript, locale],
  );
  useEffect(() => {
    setStatus(undefined);
  }, [messages]);
  useEffect(() => {
    if (status !== 'copied') {
      return;
    }
    const timer = setTimeout(() => setStatus(undefined), 2800);
    return () => clearTimeout(timer);
  }, [status]);

  if (!messages.length) {
    return null;
  }
  const label =
    status === 'copied' ? copy.copied : truncated ? copy.partial : copy.copy;
  const hint = busy
    ? copy.wait
    : status === 'failed'
    ? copy.failed
    : truncated
    ? copy.missing
    : copy.notice;
  const onCopy = async () => {
    if (busy) {
      return;
    }
    try {
      await copyChatText(formatChatTranscript(transcript, locale));
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };

  return (
    <View>
      <Pressable
        testID="ai-copy-conversation"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{disabled: busy}}
        onPress={onCopy}
        disabled={busy}
        style={({pressed}) => [
          s.row,
          rtl && s.reverse,
          busy && s.dim,
          pressed && s.pressed,
        ]}>
        <Icon
          name={status === 'copied' ? 'check' : 'content-copy'}
          color={colors.teal}
          size={22}
        />
        <View style={s.body}>
          <Text
            accessibilityLiveRegion="polite"
            style={[s.label, rtl && s.rtl]}>
            {label}
          </Text>
          <Text style={[s.hint, rtl && s.rtl]}>{hint}</Text>
        </View>
      </Pressable>
      {showFallback ? (
        <ScrollView nestedScrollEnabled style={s.fallbackBox}>
          <Text
            testID="ai-copy-fallback"
            selectable
            accessible
            style={[s.fallback, rtl && s.rtl]}>
            {fallback}
          </Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 6,
      paddingVertical: 10,
      borderRadius: 12,
      minHeight: 52,
    },
    reverse: {flexDirection: 'row-reverse'},
    body: {flex: 1, gap: 2},
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    label: {fontSize: 16, fontWeight: '600', color: colors.ink},
    hint: {fontSize: 13, lineHeight: 18, color: colors.muted},
    fallbackBox: {
      maxHeight: 240,
      borderRadius: 12,
      backgroundColor: colors.soft,
    },
    fallback: {
      padding: 12,
      fontSize: 15,
      lineHeight: 22,
      color: colors.ink,
    },
    dim: {opacity: 0.6},
    pressed: {backgroundColor: colors.soft},
  }),
);
