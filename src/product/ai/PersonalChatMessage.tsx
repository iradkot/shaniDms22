import React, {memo, useEffect, useState} from 'react';
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiConversationMessage, AiLocale} from '../../modules/ai';
import {ChatComparisonCard} from './ChatComparisonCard';
import {copyChatText} from './chatClipboard';
import {ChatAnswerBody} from './ChatAnswerBody';
import {ChatEvidenceChips} from './ChatEvidenceChips';
import {ChatTextSelection} from './ChatTextSelection';
import {chatStyles} from './ChatTheme';
import {isPublicCitationUrl} from '../../services/personalChat/search';
import type {AiAnalystModuleRuntime} from './runtime';

const COPY = {
  he: {
    copy: 'העתקת התשובה',
    copied: 'הועתק',
    copyFailed: 'אפשר לסמן את הטקסט ולהעתיק ידנית.',
    helpful: 'התשובה עזרה לי',
    unhelpful: 'התשובה לא עזרה לי',
    sources: 'מקורות ברשת',
    openFailed: 'לא הצלחנו לפתוח את הקישור.',
  },
  en: {
    copy: 'Copy answer',
    copied: 'Copied',
    copyFailed: 'Select the text to copy it manually.',
    helpful: 'Helpful answer',
    unhelpful: 'Unhelpful answer',
    sources: 'Web sources',
    openFailed: 'Could not open this link.',
  },
};

export function PersonalChatSources({
  locale,
  sources,
}: {
  readonly locale: AiLocale;
  readonly sources: AiConversationMessage['sources'];
}) {
  const {s, colors} = useStyles();
  const [failed, setFailed] = useState(false);
  const links = sources
    ?.map((source, index) => ({...source, index}))
    .filter(source => isPublicCitationUrl(source.url));
  if (!links?.length) {
    return null;
  }
  const rtl = locale === 'he';
  return (
    <View style={s.sources}>
      <Text style={[s.label, rtl && s.rtl]}>{COPY[locale].sources}</Text>
      {links.map(({title, url, index}) => (
        <Pressable
          key={index}
          accessibilityRole="link"
          testID={`ai-source-${index}`}
          style={({pressed}) => [
            s.link,
            rtl && s.reverse,
            pressed && s.pressed,
          ]}
          onPress={() => {
            setFailed(false);
            Linking.openURL(url).catch(() => setFailed(true));
          }}>
          <Icon name="open-in-new" color={colors.teal} size={17} />
          <View style={s.grow}>
            <Text numberOfLines={2} style={[s.title, rtl && s.rtl]}>
              {`[${index + 1}] ${title}`}
            </Text>
            <Text numberOfLines={1} style={[s.domain, rtl && s.right]}>
              {new URL(url).hostname}
            </Text>
          </View>
        </Pressable>
      ))}
      {failed ? (
        <Text accessibilityLiveRegion="polite" style={[s.label, rtl && s.rtl]}>
          {COPY[locale].openFailed}
        </Text>
      ) : null}
    </View>
  );
}

// Model text never loads media. Only verified citation indices can open URLs.
export const PersonalChatAnswer = memo(function PersonalChatAnswer({
  message,
  locale,
  index: messageIndex,
}: {
  message: AiConversationMessage;
  locale: AiLocale;
  index: number;
}) {
  const {s} = useStyles();
  const [failed, setFailed] = useState(false);
  const withCitations = (text: string) =>
    text.split(/(\[[1-9]\])/g).map((part, index) => {
      if (index % 2 === 0) {
        return part;
      }
      const source = message.sources?.[Number(part[1]) - 1];
      if (!source || !isPublicCitationUrl(source.url)) {
        return part;
      }
      return (
        <Text
          key={index}
          accessibilityRole="link"
          accessibilityLabel={source.title}
          style={s.citation}
          onPress={() => {
            setFailed(false);
            Linking.openURL(source.url).catch(() => setFailed(true));
          }}>
          {part}
        </Text>
      );
    });
  // Keep the one follow-up adjacent to its quick replies. The full message
  // stays intact for copying, text selection and the next turn.
  const question =
    message.comparison && message.content.match(/\n+([^\n?]{1,150}\?)$/)?.[1];
  const body = question
    ? message.content.slice(0, -question.length).trimEnd()
    : message.content;
  return (
    <>
      <ChatAnswerBody
        accessible
        selectable
        testID={`ai-chat-text-${messageIndex}`}
        content={body}
        locale={locale}
        renderText={withCitations}
      />
      {message.comparison ? (
        <ChatComparisonCard
          value={message.comparison}
          locale={locale}
          index={messageIndex}
        />
      ) : null}
      {question ? (
        <Text
          accessible
          selectable
          testID={`ai-chat-question-${messageIndex}`}
          style={[s.text, s.followUp, locale === 'he' && s.rtl]}>
          {question}
        </Text>
      ) : null}
      <ChatEvidenceChips
        checks={message.checks}
        locale={locale}
        index={messageIndex}
      />
      {failed ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[s.label, locale === 'he' && s.rtl]}>
          {COPY[locale].openFailed}
        </Text>
      ) : null}
    </>
  );
});

export function PersonalChatMessage({
  locale,
  message,
  index,
  runtime,
}: {
  readonly locale: AiLocale;
  readonly message: AiConversationMessage;
  readonly index: number;
  readonly runtime: AiAnalystModuleRuntime;
}) {
  const rtl = locale === 'he';
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const [status, setStatus] = useState<'copied' | 'copyFailed'>();
  const rating = runtime.snapshot.messageFeedback?.[index]?.rating;
  useEffect(() => {
    if (status) {
      const timer = setTimeout(() => setStatus(undefined), 2500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [status]);
  const select = (
    <ChatTextSelection
      locale={locale}
      message={message}
      index={index}
      formatted={message.role === 'assistant'}
    />
  );
  if (message.role === 'user') {
    return (
      <View style={[s.question, !rtl && s.reverse]}>
        <View style={[s.bubble, rtl && s.bubbleRtl]}>
          <Text
            accessible
            selectable
            testID={`ai-chat-text-${index}`}
            style={[s.text, rtl && s.right]}>
            {message.content}
          </Text>
        </View>
        {select}
      </View>
    );
  }

  const copyAnswer = async () => {
    try {
      await copyChatText(message.content);
      setStatus('copied');
    } catch {
      setStatus('copyFailed');
    }
  };
  return (
    <View>
      <PersonalChatAnswer message={message} locale={locale} index={index} />
      <PersonalChatSources locale={locale} sources={message.sources} />
      <View style={[s.actions, rtl && s.reverse]}>
        <Pressable
          testID={`ai-chat-copy-${index}`}
          accessibilityLabel={copy.copy}
          accessibilityRole="button"
          onPress={copyAnswer}
          style={({pressed}) => [s.action, pressed && s.pressed]}>
          <Icon
            name={status === 'copied' ? 'check' : 'content-copy'}
            color={colors.muted}
            size={17}
          />
        </Pressable>
        {select}
        {runtime.saveFeedback && runtime.snapshot.patientMemory?.enabled
          ? (['helpful', 'not-helpful'] as const).map(value => {
              const positive = value === 'helpful';
              const active = value === rating;
              const name = positive ? 'thumb-up' : 'thumb-down';
              const disabled =
                active ||
                runtime.snapshot.busy ||
                !!runtime.snapshot.memoryBusy;
              return (
                <Pressable
                  key={value}
                  testID={`ai-chat-${value}-${index}`}
                  accessibilityLabel={positive ? copy.helpful : copy.unhelpful}
                  accessibilityRole="button"
                  accessibilityState={{selected: active, disabled}}
                  disabled={disabled}
                  onPress={() =>
                    runtime
                      .saveFeedback?.({
                        messageIndex: index,
                        rating: value,
                        reasons: [],
                      })
                      .catch(() => undefined)
                  }
                  style={({pressed}) => [s.action, pressed && s.pressed]}>
                  <Icon
                    name={active ? name : `${name}-outline`}
                    color={active ? colors.teal : colors.muted}
                    size={18}
                  />
                </Pressable>
              );
            })
          : null}
        {status ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[s.label, s.grow, rtl && s.rtl]}>
            {copy[status]}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    right: {textAlign: 'right'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1},
    pressed: {opacity: 0.55},
    question: {flexDirection: 'row', alignItems: 'center'},
    bubble: {
      flexShrink: 1,
      maxWidth: '88%',
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.bubble,
      borderRadius: 21,
      borderBottomRightRadius: 6,
    },
    bubbleRtl: {
      borderBottomLeftRadius: 6,
      borderBottomRightRadius: 21,
    },
    text: {
      userSelect: 'text',
      fontSize: 16,
      lineHeight: 25,
      color: colors.ink,
      // Resolve punctuation independently for each Hebrew or English paragraph.
      ...(Platform.OS === 'web' ? {unicodeBidi: 'plaintext'} : {}),
    },
    followUp: {marginTop: 12, fontWeight: '600'},
    citation: {
      fontWeight: '700',
      color: colors.teal,
      textDecorationLine: 'underline',
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: -10,
      marginTop: 2,
    },
    action: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    label: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      color: colors.muted,
    },
    sources: {marginTop: 14, gap: 6},
    link: {
      flexDirection: 'row',
      gap: 10,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      backgroundColor: colors.surface,
      paddingVertical: 9,
      paddingHorizontal: 12,
    },
    title: {
      fontSize: 14,
      fontWeight: '600',
      lineHeight: 19,
      color: colors.teal,
    },
    domain: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.muted,
      writingDirection: 'ltr',
    },
  }),
);
