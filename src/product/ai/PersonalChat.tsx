import React, {useId, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Path, Stop} from 'react-native-svg';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  getReleaseSafetyPolicy,
  pilotAiNotice,
} from '../../modules/releaseSafety/policy';
import {RecommendationButton} from './RecommendationControls';
import {ChatSuggestions} from './ChatSuggestions';
import {
  ChatLightTheme,
  ChatThemeProvider,
  chatStyles,
  recommendationColors,
  useChatColors,
} from './ChatTheme';
import {
  isLowQuestion,
  lowFollowUp,
} from '../../services/personalChat/lowFollowUp';
import {MemorySuggestion} from './MemoryNotes';
import {useChatFollowUp} from './ChatFollowUp';
import {ChatKeyboardFrame} from './ChatKeyboardFrame';
import {PersonalChatHeader, type PersonalChatProps} from './PersonalChatHeader';
import {PersonalChatMessage} from './PersonalChatMessage';

const COPY = {
  he: {
    greeting: 'מה נבדוק יחד?',
    intro: 'אפשר לשאול על הסוכר, האינסולין וההרגלים שלך.',
    insulin: 'כמה אינסולין קיבלתי אתמול בסך הכול?',
    trend: 'איך השתנה הזמן שלי בטווח השבוע?',
    placeholder: 'כתבו הודעה…',
    choose: 'אפשר לבחור תשובות או לכתוב…',
    extra: 'עוד משהו להוסיף?',
    analyse: 'ניתוח',
    sendAnswers: 'שליחת התשובות לניתוח נוסף',
    long: 'צריך לקצר את ההודעה כדי לשלוח אותה עם התשובות.',
    send: 'שליחת הודעה',
    stop: 'עצירת התשובה',
    retry: 'ניסיון נוסף',
    working: 'בודק את הנתונים…',
    latest: 'גלילה להודעה האחרונה',
    disabled: 'כדי להתחיל שיחה, צריך להפעיל AI בהגדרות.',
    credentials: 'כדי להתחיל שיחה, צריך לחבר מפתח AI בהגדרות.',
    settings: 'פתיחת הגדרות AI',
    caution: 'אין להשתמש בתשובות לקבלת החלטות טיפול או מינון.',
  },
  en: {
    greeting: 'What can I check?',
    intro: 'Ask about your glucose, insulin, or routines.',
    insulin: 'What was my total insulin yesterday?',
    trend: 'How did my time in range change this week?',
    placeholder: 'Write a message…',
    choose: 'Pick answers or type…',
    extra: 'Anything to add?',
    analyse: 'Review',
    sendAnswers: 'Send answers for further analysis',
    long: 'Shorten your message to send it with your answers.',
    send: 'Send message',
    stop: 'Stop response',
    retry: 'Try again',
    working: 'Checking your data…',
    latest: 'Scroll to latest message',
    disabled: 'Enable AI in Settings to start a conversation.',
    credentials: 'Add your AI key in Settings to start a conversation.',
    settings: 'Open AI settings',
    caution: 'Do not use these answers for treatment or dosing decisions.',
  },
};

function ChatMark({compact}: {compact: boolean}) {
  const colors = useChatColors();
  const id = `chat-${useId().replace(/[^a-z0-9]/gi, '')}`;
  return (
    <Svg
      width={compact ? 60 : 92}
      height={compact ? 55 : 84}
      viewBox="0 0 92 84"
      {...(Platform.OS === 'web'
        ? {'aria-hidden': true}
        : {
            accessibilityElementsHidden: true,
            importantForAccessibility: 'no-hide-descendants' as const,
          })}>
      <Defs>
        <LinearGradient id={id} x1="0%" y1="0%" x2="94%" y2="95%">
          <Stop offset="0%" stopColor="#27B59B" />
          <Stop offset="100%" stopColor="#07534E" />
        </LinearGradient>
      </Defs>
      <Circle cx={44} cy={42} r={39} fill={colors.bubble} />
      <Path
        fill={`url(#${id})`}
        d="M14 40C14 25 26 15 43 15s30 10 30 25-13 25-30 25c-3 0-6-.3-9-1l-11 6c-2 1-4 0-3-3l3-9c-6-4-9-10-9-18Z"
      />
      <Path
        d="M24 41h9l6-12 8 23 6-14 3 3h7"
        stroke="white"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={3.4}
        fill="none"
      />
      <Path
        fill="#1F9F85"
        stroke={colors.page}
        strokeWidth={2}
        d="M72 1C74 11 76 13 86 15 76 17 74 19 72 29 70 19 68 17 58 15 68 13 70 11 72 1Z"
      />
      <Circle cx={11} cy={20} r={3} fill="#70D1B0" />
    </Svg>
  );
}

type ChatBodyProps = Pick<PersonalChatProps, 'locale' | 'runtime'>;
const run = (request: Promise<void>) => request.catch(() => undefined);

function Welcome({
  locale,
  runtime,
  compact,
}: ChatBodyProps & {compact: boolean}) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {availability, draft} = runtime.snapshot;
  const ready = availability === 'ready';
  return (
    <View style={s.welcome}>
      <ChatMark compact={compact} />
      <Text
        accessibilityRole="header"
        style={[s.greeting, rtl && s.rtlCentered]}>
        {copy.greeting}
      </Text>
      {compact && ready ? null : (
        <Text style={[s.intro, rtl && s.rtlCentered]}>
          {ready
            ? copy.intro
            : availability === 'disabled'
            ? copy.disabled
            : copy.credentials}
        </Text>
      )}
      {ready ? (
        [copy.insulin, copy.trend].map((question, index) => (
          <Pressable
            key={question}
            accessibilityRole="button"
            accessibilityLabel={question}
            disabled={!!draft.trim()}
            accessibilityState={{disabled: !!draft.trim()}}
            testID={`ai-chat-starter-${index}`}
            onPress={() => {
              Keyboard.dismiss();
              if (runtime.sendQuestion) {
                run(runtime.sendQuestion(question));
              } else {
                runtime.setDraft(question);
              }
            }}
            style={({pressed}) => [
              s.starter,
              rtl && s.reverse,
              pressed && s.pressed,
              !!draft.trim() && s.dim,
            ]}>
            <Icon
              name={index ? 'chart-line' : 'needle'}
              size={21}
              color={colors.teal}
            />
            <Text style={[s.starterText, rtl && s.rtl]}>{question}</Text>
            <Icon
              name={rtl ? 'arrow-top-left' : 'arrow-top-right'}
              size={18}
              color={colors.muted}
            />
          </Pressable>
        ))
      ) : (
        <RecommendationButton
          label={copy.settings}
          onPress={runtime.openSettings}
          testID="ai-open-settings"
        />
      )}
    </View>
  );
}

// These are editable replies to a single confirmation question. A tap never
// calls the model, changes a note or overwrites text already being composed.
// Without one, offer questions about the answer's chart instead. Only one row
// of chips is shown, to keep a single thread.
function ConfirmationReplies({
  locale,
  runtime,
  focus,
}: ChatBodyProps & {focus(): void}) {
  const {s} = useStyles();
  const {messages, draft, busy, error, patientMemory, memorySuggestion} =
    runtime.snapshot;
  const last = messages[messages.length - 1];
  if (
    busy ||
    draft ||
    error ||
    memorySuggestion ||
    last?.role !== 'assistant' ||
    last.followUp
  ) {
    return null;
  }
  const content = last.content.replace(/\*\*/g, '').trim();
  if ((content.match(/\?/g)?.length ?? 0) !== 1) {
    return <ChatSuggestions locale={locale} runtime={runtime} />;
  }
  const question =
    content
      .split(/[!.\n]/)
      .pop()
      ?.trim() ?? '';
  const rtl = locale === 'he';
  // Offer answers only for a direct awareness question. A general yes/no
  // (or a question about another person) must not prefill a symptom report.
  const awareness = isLowQuestion(question, rtl);
  const routine =
    patientMemory?.enabled &&
    patientMemory.notes?.length &&
    /(?:עדיין|עוד רלוונטי|still)[^?!.\n]{0,95}\?$/i.test(content) &&
    /^(?:האם |את |אתה |זה |גם היום |ה(?:שגרה|אימונים|הרגל|שעות) |עדיין |(?:is|are|do|does|have) )/i.test(
      question,
    );
  if (!awareness && !routine) {
    return <ChatSuggestions locale={locale} runtime={runtime} />;
  }
  const labels = awareness
    ? lowFollowUp[locale].replies
    : rtl
    ? ['כן, כרגיל', 'זה השתנה', 'אפשר לדלג']
    : ['Yes, as usual', 'That changed', 'Skip this'];
  return (
    <View style={[s.replies, rtl && s.reverse]}>
      {labels.map((label, index) => (
        <Pressable
          key={label}
          testID={'ai-chat-reply-' + index}
          accessibilityLabel={label}
          accessibilityRole="button"
          onPress={() => {
            runtime.setDraft(label + ' ');
            focus();
          }}
          style={({pressed}) => [s.reply, pressed && s.pressed]}>
          <Text style={s.replyText}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Composer({
  locale,
  runtime,
  inputRef,
  followUp,
}: ChatBodyProps & {
  inputRef: React.RefObject<TextInput | null>;
  followUp: ReturnType<typeof useChatFollowUp>;
}) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {draft, busy, availability} = runtime.snapshot;
  const [focused, setFocused] = useState(false);
  const {reply, count} = followUp;
  const tooLong = reply.length > 8000;
  const disabled = !busy && (tooLong || (!reply && !draft.trim()));
  const placeholder = count
    ? copy.extra
    : followUp.form
    ? copy.choose
    : copy.placeholder;
  const send = () => {
    if (!busy && !disabled) {
      Keyboard.dismiss();
      run(
        reply && runtime.sendQuestion
          ? runtime.sendQuestion(reply)
          : runtime.send(),
      );
    }
  };
  return (
    <View style={s.dock}>
      {tooLong ? (
        <Text accessibilityLiveRegion="polite" style={[s.error, rtl && s.rtl]}>
          {copy.long}
        </Text>
      ) : null}
      {availability === 'ready' ? (
        <View style={[s.composer, rtl && s.reverse, focused && s.focused]}>
          {/* Chromium can lose the caret when a multiline read-only field
              becomes editable. Never remount the native editor on IME events. */}
          <TextInput
            key={Platform.OS === 'web' && busy ? 'waiting' : 'editable'}
            ref={inputRef}
            testID="ai-composer-input"
            accessibilityLabel={placeholder}
            multiline
            maxLength={8000}
            readOnly={busy}
            value={draft}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            onChangeText={runtime.setDraft}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            {...(Platform.OS === 'web'
              ? {rows: 1, blurOnSubmit: true, onSubmitEditing: send}
              : {})}
            style={[s.input, rtl && s.rtl]}
          />
          <Pressable
            testID={busy ? 'ai-cancel' : 'ai-send'}
            accessibilityRole="button"
            accessibilityLabel={
              busy ? copy.stop : count ? copy.sendAnswers : copy.send
            }
            accessibilityState={{disabled}}
            disabled={disabled}
            onPress={busy ? runtime.cancel : send}
            style={({pressed}) => [
              s.send,
              !!count && s.sendAnswers,
              disabled && s.disabled,
              pressed && s.pressed,
            ]}>
            {count ? (
              <Text
                style={[
                  s.analyse,
                  rtl && s.rtlCentered,
                  disabled && s.dimText,
                ]}>
                {copy.analyse + ' (' + count + ')'}
              </Text>
            ) : (
              <Icon
                name={busy ? 'stop' : 'arrow-up'}
                size={24}
                color={disabled ? colors.muted : colors.onTeal}
              />
            )}
          </Pressable>
        </View>
      ) : null}
      <Text style={[s.notice, rtl && s.rtlCentered]}>
        {(Platform.OS === 'android' && focused) ||
        getReleaseSafetyPolicy().currentRecommendations
          ? copy.caution
          : pilotAiNotice(locale)}
      </Text>
    </View>
  );
}

export function PersonalChat(props: PersonalChatProps) {
  return (
    <ChatThemeProvider>
      <ChatSurface {...props} />
    </ChatThemeProvider>
  );
}

function ChatSurface(props: PersonalChatProps) {
  const {s, colors} = useStyles();
  const {locale, runtime} = props;
  const {snapshot} = runtime;
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const inputRef = useRef<TextInput>(null);
  const list = useRef<ScrollView>(null);
  const pinned = useRef(true);
  const lastHeight = useRef(0);
  const [showJump, setShowJump] = useState(false);
  const [compact, setCompact] = useState(false);
  const ready = snapshot.availability === 'ready';
  const empty =
    !ready || (!snapshot.messages.length && !snapshot.busy && !snapshot.error);
  const last = snapshot.messages[snapshot.messages.length - 1];
  const followUp = useChatFollowUp(runtime, locale);
  return (
    <ChatKeyboardFrame>
      <View style={s.canvas}>
        <View style={s.column} testID="ai-personal-chat">
          {/* The header draws dark text and has no palette of its own yet. */}
          <View style={s.header}>
            <ChatLightTheme>
              <PersonalChatHeader
                key={snapshot.recommendationContextKey}
                {...props}
              />
            </ChatLightTheme>
          </View>
          <View style={s.grow}>
            <ScrollView
              ref={list}
              testID="ai-chat-thread"
              keyboardShouldPersistTaps="handled"
              // RN Web treats every scroll as a drag, including viewport changes
              // while editing a memory. Do not blur the active input on resize.
              keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
              style={s.grow}
              contentContainerStyle={[s.thread, empty && s.empty]}
              scrollEventThrottle={80}
              onScroll={({
                nativeEvent: {layoutMeasurement, contentOffset, contentSize},
              }) => {
                const away =
                  contentSize.height -
                    contentOffset.y -
                    layoutMeasurement.height >
                  96;
                pinned.current = !away;
                setShowJump(away);
              }}
              onLayout={event => {
                setCompact(event.nativeEvent.layout.height < 370);
                if (!empty && pinned.current) {
                  list.current?.scrollToEnd({animated: false});
                }
              }}
              onContentSizeChange={(_, height) => {
                const previous = lastHeight.current;
                lastHeight.current = empty ? 0 : height;
                if (empty) {
                  pinned.current = true;
                  setShowJump(false);
                } else if (
                  last?.role === 'user' ||
                  snapshot.error ||
                  pinned.current
                ) {
                  // Reveal the beginning of a long answer without skipping past it.
                  if (
                    previous &&
                    last?.role === 'assistant' &&
                    height > previous
                  ) {
                    list.current?.scrollTo({
                      y: Math.max(0, previous - 84),
                      animated: true,
                    });
                  } else {
                    list.current?.scrollToEnd({animated: false});
                  }
                }
              }}>
              {empty ? (
                <Welcome locale={locale} runtime={runtime} compact={compact} />
              ) : null}
              {ready
                ? snapshot.messages.map((message, index) => (
                    <PersonalChatMessage
                      key={`${snapshot.recommendationContextKey}-${index}`}
                      message={message}
                      index={index}
                      locale={locale}
                      runtime={runtime}
                    />
                  ))
                : null}
              {ready &&
              !snapshot.busy &&
              !snapshot.error &&
              last?.role === 'assistant' ? (
                <MemorySuggestion
                  key={snapshot.recommendationContextKey}
                  locale={locale}
                  runtime={runtime}
                />
              ) : null}
              {followUp.form}
              {ready ? (
                <ConfirmationReplies
                  locale={locale}
                  runtime={runtime}
                  focus={() => inputRef.current?.focus()}
                />
              ) : null}
              {ready && snapshot.busy ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={[s.status, rtl && s.reverse]}
                  testID="ai-chat-progress">
                  <ActivityIndicator color={colors.teal} size="small" />
                  <Text style={[s.progress, rtl && s.rtl]}>
                    {snapshot.progress || copy.working}
                  </Text>
                </View>
              ) : null}
              {ready && snapshot.error ? (
                <View accessibilityLiveRegion="assertive" style={s.errorBox}>
                  <Text style={[s.error, rtl && s.rtl]}>{snapshot.error}</Text>
                  <RecommendationButton
                    secondary
                    label={copy.retry}
                    onPress={() => run(runtime.retry())}
                    testID="ai-retry"
                  />
                </View>
              ) : null}
              {snapshot.memoryError ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[s.error, rtl && s.rtl]}>
                  {snapshot.memoryError}
                </Text>
              ) : null}
            </ScrollView>
            {showJump && !empty ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.latest}
                testID="ai-chat-jump"
                onPress={() => list.current?.scrollToEnd({animated: true})}
                style={s.jump}>
                <Icon name="arrow-down" size={22} color={colors.teal} />
              </Pressable>
            ) : null}
          </View>
          <Composer
            locale={locale}
            runtime={runtime}
            inputRef={inputRef}
            followUp={followUp}
          />
        </View>
      </View>
    </ChatKeyboardFrame>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    replies: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
    reply: {
      minHeight: 40,
      paddingHorizontal: 10,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 20,
      backgroundColor: colors.surface,
    },
    replyText: {fontSize: 14, color: colors.teal, fontWeight: '600'},
    canvas: {flex: 1, backgroundColor: colors.page},
    column: {flex: 1, width: '100%', maxWidth: 780, alignSelf: 'center'},
    header: {backgroundColor: recommendationColors.page},
    grow: {flex: 1},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    rtlCentered: {writingDirection: 'rtl'},
    pressed: {opacity: 0.72},
    dim: {opacity: 0.6},
    thread: {paddingHorizontal: 18, paddingTop: 16, paddingBottom: 8, gap: 18},
    empty: {flexGrow: 1, justifyContent: 'center', paddingVertical: 18},
    welcome: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 418,
      alignItems: 'center',
      gap: 10,
    },
    greeting: {
      fontSize: 28,
      lineHeight: 36,
      color: colors.ink,
      fontWeight: '700',
      textAlign: 'center',
      marginTop: 6,
    },
    intro: {
      textAlign: 'center',
      fontSize: 15,
      lineHeight: 22,
      color: colors.muted,
      marginBottom: 14,
    },
    starter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      width: '100%',
      minHeight: 54,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: 18,
    },
    starterText: {
      flex: 1,
      fontSize: 15,
      fontWeight: '500',
      lineHeight: 21,
      color: colors.ink,
    },
    dock: {paddingHorizontal: 14, paddingVertical: 10, gap: 8},
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      padding: 6,
      gap: 4,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: colors.control,
      backgroundColor: colors.surface,
    },
    focused: {borderColor: colors.teal},
    input: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      maxHeight: 132,
      paddingVertical: 11,
      paddingHorizontal: 10,
      color: colors.ink,
      fontSize: 16,
      lineHeight: 22,
      textAlignVertical: 'center',
      ...(Platform.OS === 'web'
        ? {
            fieldSizing: 'content',
            outlineStyle: 'solid' as const,
            outlineWidth: 0,
          }
        : {}),
    },
    send: {
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 44,
      minHeight: 44,
      borderRadius: 22,
      backgroundColor: colors.teal,
    },
    sendAnswers: {maxWidth: '45%', paddingHorizontal: 12, paddingVertical: 6},
    analyse: {fontSize: 14, fontWeight: '600', color: colors.onTeal},
    dimText: {color: colors.muted},
    disabled: {backgroundColor: colors.soft},
    notice: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 16,
      textAlign: 'center',
      paddingHorizontal: 3,
    },
    status: {
      flexDirection: 'row',
      gap: 10,
      alignItems: 'center',
      minHeight: 36,
    },
    progress: {flex: 1, color: colors.teal, fontSize: 14, lineHeight: 21},
    errorBox: {
      backgroundColor: colors.errorSoft,
      padding: 16,
      gap: 12,
      borderRadius: 18,
    },
    error: {color: colors.error, fontSize: 15, lineHeight: 22},
    jump: {
      alignSelf: 'center',
      position: 'absolute',
      bottom: 4,
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
  }),
);
