import React, {useRef, useState} from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {ChatLightTheme, chatStyles} from './ChatTheme';
import {chatCheckRows} from './chatTranscript';
import {CopyConversationAction} from './CopyConversationAction';
import {PersonalPatterns, PersonalPatternsEntry} from './PersonalPatterns';
import {PatientMemoryControl} from './RecommendationPersonalization';
import type {AiAnalystModuleRuntime} from './runtime';

const COPY = {
  he: {
    title: 'צ׳אט אישי',
    newChat: 'שיחה חדשה',
    history: 'שיחות קודמות',
    more: 'אפשרויות נוספות',
    settings: 'הגדרות AI',
    sources: 'מקורות מידע',
    reports: 'סיכומים וניתוח מעמיק',
    context: 'מה נבדק בתשובה האחרונה?',
    close: 'סגירה',
  },
  en: {
    title: 'Personal chat',
    newChat: 'New chat',
    history: 'Chat history',
    more: 'More options',
    settings: 'AI settings',
    sources: 'Data sources',
    reports: 'Reports and guided analysis',
    context: 'What was checked for the last answer?',
    close: 'Close',
  },
};

export interface PersonalChatProps {
  readonly locale: AiLocale;
  readonly runtime: AiAnalystModuleRuntime;
  readonly onOpenReports: () => void;
  readonly onManageSources?: () => void;
}

function AnswerChecks({
  checks,
  rtl,
}: {
  checks: readonly string[];
  rtl: boolean;
}) {
  const {s, colors} = useStyles();
  const [selected, setSelected] = useState<number>();
  // Keep adjacent Latin source names, ranges and numbers readable in RTL.
  // Clipboard transcripts retain the original units and exact values.
  const display = (value: string) =>
    rtl
      ? value
          .replace(/ · (\d{4}-\d\d-\d\d)(?= – )/g, ' · מ־$1')
          .replace(/ · (\d{4}-\d\d-\d\d)$/g, ' · ב־$1')
          .replace(/ · (\d+) ימים$/g, ' · תקופה של $1 ימים')
          .replace(/ – /g, ' עד ')
          .replace(
            /מדידות לדוגמה מתחת ל־70 (\d+)/g,
            'מספר דוגמאות מתחת ל־70 — $1',
          )
          .replace(/טווח (\d+)–(\d+) mg\/dL/g, 'טווח מ־$1 עד $2 מ״ג/ד״ל')
          .replace(/(\d) mg\/dL/g, '$1\u00a0מ״ג/ד״ל')
          .replace(/(\d) U\b/g, '$1\u00a0יח׳')
          .replace(/(\d) g\b/g, '$1\u00a0גרם')
      : value;
  return (
    <View testID="ai-visible-context" style={s.checks}>
      {chatCheckRows(checks).map(({heading, title, subtitle, details}, i) => {
        if (!details.length || !title || !subtitle) {
          return (
            <Text
              key={i}
              selectable
              style={[s.context, s.single, rtl && s.rtl]}>
              {display(heading)}
            </Text>
          );
        }
        const expanded = selected === i;
        const facts = details.map(value => {
          const text = display(value);
          return text.length > 34 ? text.replace(' · ', '\n') : text;
        });
        return (
          <View key={i} style={s.check}>
            <Pressable
              testID={'ai-check-toggle-' + i}
              accessibilityRole="button"
              accessibilityLabel={display(heading)}
              accessibilityState={{expanded}}
              onPress={() => setSelected(expanded ? undefined : i)}
              style={({pressed}) => [
                s.row,
                rtl && s.reverse,
                pressed && s.pressed,
              ]}>
              <View style={s.summary}>
                <Text style={[s.checkTitle, rtl && s.rtl]}>{title}</Text>
                <Text style={[s.meta, rtl && s.rtl]}>{display(subtitle)}</Text>
              </View>
              <Icon
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={colors.teal}
              />
            </Pressable>
            {expanded ? (
              <Text
                testID={'ai-check-details-' + i}
                selectable
                style={[s.context, s.facts, rtl && s.rtl]}>
                {facts.join('\n')}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function PersonalChatHeader({
  locale,
  runtime,
  onOpenReports,
  onManageSources,
}: PersonalChatProps) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [patternsOpen, setPatternsOpen] = useState(false);
  const afterDismiss = useRef<(() => void) | undefined>(undefined);
  const close = () => {
    setOpen(false);
    setExpanded(false);
  };
  const {snapshot} = runtime;
  const last = snapshot.messages[snapshot.messages.length - 1];
  const checks = last?.role === 'assistant' ? last.checks : undefined;
  const action = (
    icon: string,
    label: string,
    id: string,
    perform: () => void,
    withLabel = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={id}
      onPress={() => {
        Keyboard.dismiss();
        close();
        // iOS cannot present a second modal during dismissal of this one.
        if (Platform.OS === 'ios' && perform === onManageSources) {
          afterDismiss.current = perform;
        } else {
          perform();
        }
      }}
      style={({pressed}) => [
        withLabel ? s.menuItem : s.iconButton,
        rtl && s.reverse,
        pressed && s.pressed,
      ]}>
      <Icon name={icon} color={colors.teal} size={23} />
      {withLabel ? <Text style={[s.label, rtl && s.rtl]}>{label}</Text> : null}
    </Pressable>
  );
  return (
    <View style={[s.header, s.bar, rtl && s.reverse]}>
      <Text accessibilityRole="header" style={[s.title, rtl && s.rtl]}>
        {copy.title}
      </Text>
      {snapshot.availability === 'ready' ? (
        <>
          {action(
            'square-edit-outline',
            copy.newChat,
            'ai-new-chat',
            runtime.openLanding,
          )}
          {action('history', copy.history, 'ai-history-open', () =>
            runtime.openHistory().catch(() => undefined),
          )}
          {action('dots-horizontal', copy.more, 'ai-chat-more', () =>
            setOpen(true),
          )}
        </>
      ) : null}
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={close}
        onDismiss={() => {
          const next = afterDismiss.current;
          afterDismiss.current = undefined;
          next?.();
        }}>
        <SafeAreaProvider style={s.overlay}>
          <KeyboardAvoidingView
            style={s.alignBottom}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <Pressable
              accessible={false}
              style={StyleSheet.absoluteFill}
              onPress={close}
            />
            <SafeAreaView
              accessibilityViewIsModal
              onAccessibilityEscape={close}
              edges={['bottom', 'left', 'right']}
              style={s.sheet}>
              <View style={[s.header, rtl && s.reverse]}>
                <Text
                  accessibilityRole="header"
                  style={[s.title, rtl && s.rtl]}>
                  {copy.more}
                </Text>
                {action('close', copy.close, 'ai-chat-close', close)}
              </View>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={s.menu}>
                <CopyConversationAction
                  locale={locale}
                  transcript={snapshot.transcript ?? snapshot}
                  busy={snapshot.busy}
                />
                {onManageSources
                  ? action(
                      'database-outline',
                      copy.sources,
                      'ai-chat-sources',
                      onManageSources,
                      true,
                    )
                  : null}
                {action(
                  'file-chart-outline',
                  copy.reports,
                  'ai-chat-reports',
                  onOpenReports,
                  true,
                )}
                {action(
                  'cog-outline',
                  copy.settings,
                  'ai-open-settings-from-landing',
                  runtime.openSettings,
                  true,
                )}
                {checks?.length || snapshot.visibleContext ? (
                  <>
                    <Pressable
                      testID="ai-context-toggle"
                      accessibilityLabel={copy.context}
                      accessibilityRole="button"
                      accessibilityState={{expanded}}
                      onPress={() => setExpanded(!expanded)}
                      style={({pressed}) => [
                        s.menuItem,
                        rtl && s.reverse,
                        pressed && s.pressed,
                      ]}>
                      <Icon
                        name={expanded ? 'chevron-up' : 'chevron-down'}
                        size={23}
                        color={colors.teal}
                      />
                      <Text style={[s.label, rtl && s.rtl]}>
                        {copy.context}
                      </Text>
                    </Pressable>
                    {expanded ? (
                      checks?.length ? (
                        <AnswerChecks
                          checks={checks}
                          rtl={rtl}
                          key={last?.answeredAt}
                        />
                      ) : (
                        <Text
                          selectable
                          testID="ai-visible-context"
                          style={[s.context, rtl && s.rtl]}>
                          {snapshot.visibleContext}
                        </Text>
                      )
                    ) : null}
                  </>
                ) : null}
                {runtime.personalPatterns ? (
                  <PersonalPatternsEntry
                    locale={locale}
                    onPress={() => {
                      Keyboard.dismiss();
                      close();
                      const show = () => setPatternsOpen(true);
                      if (Platform.OS === 'ios') {
                        afterDismiss.current = show;
                      } else {
                        show();
                      }
                    }}
                  />
                ) : null}
                <ChatLightTheme>
                  <PatientMemoryControl locale={locale} runtime={runtime} />
                </ChatLightTheme>
              </ScrollView>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </SafeAreaProvider>
      </Modal>
      {runtime.personalPatterns ? (
        <PersonalPatterns
          locale={locale}
          view={runtime.personalPatterns}
          visible={patternsOpen}
          onClose={() => setPatternsOpen(false)}
        />
      ) : null}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    bar: {
      backgroundColor: colors.page,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    title: {
      flex: 1,
      fontSize: 19,
      fontWeight: '700',
      color: colors.ink,
      paddingHorizontal: 8,
    },
    iconButton: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 24,
    },
    pressed: {backgroundColor: colors.soft},
    overlay: {flex: 1, backgroundColor: colors.overlay},
    alignBottom: {flex: 1, justifyContent: 'flex-end'},
    sheet: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 540,
      maxHeight: '90%',
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderColor: colors.border,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 6,
    },
    menu: {paddingHorizontal: 16, paddingBottom: 20},
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 6,
      minHeight: 52,
      paddingVertical: 8,
      borderRadius: 12,
    },
    label: {flex: 1, color: colors.ink, fontSize: 16, fontWeight: '600'},
    context: {
      fontSize: 14,
      color: colors.muted,
      lineHeight: 21,
      userSelect: 'text',
    },
    checks: {
      borderRadius: 14,
      marginBottom: 12,
      overflow: 'hidden',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    check: {
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 10,
      minHeight: 48,
    },
    summary: {flex: 1, gap: 2},
    checkTitle: {fontWeight: '600', fontSize: 15, color: colors.ink},
    meta: {fontSize: 13, lineHeight: 19, color: colors.muted},
    single: {paddingVertical: 8, paddingHorizontal: 12},
    facts: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      lineHeight: 23,
      backgroundColor: colors.soft,
      color: colors.ink,
    },
  }),
);
