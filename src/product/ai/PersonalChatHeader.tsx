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
import {recommendationColors as colors} from './RecommendationControls';
import {CopyConversationAction} from './CopyConversationAction';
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
    context: 'על מה התבססה התשובה האחרונה?',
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
    context: 'What informed the last answer?',
    close: 'Close',
  },
};

export interface PersonalChatProps {
  readonly locale: AiLocale;
  readonly runtime: AiAnalystModuleRuntime;
  readonly onOpenReports: () => void;
  readonly onManageSources?: () => void;
}

export function PersonalChatHeader({
  locale,
  runtime,
  onOpenReports,
  onManageSources,
}: PersonalChatProps) {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const afterDismiss = useRef<(() => void) | undefined>(undefined);
  const close = () => {
    setOpen(false);
    setExpanded(false);
  };
  const {snapshot} = runtime;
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
    <View style={[s.header, rtl && s.reverse]}>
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
                {snapshot.visibleContext ? (
                  <>
                    <Pressable
                      testID="ai-context-toggle"
                      accessibilityRole="button"
                      accessibilityState={{expanded}}
                      onPress={() => setExpanded(!expanded)}
                      style={[s.menuItem, rtl && s.reverse]}>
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
                      <Text
                        selectable
                        testID="ai-visible-context"
                        style={[s.context, rtl && s.rtl]}>
                        {snapshot.visibleContext}
                      </Text>
                    ) : null}
                  </>
                ) : null}
                <PatientMemoryControl locale={locale} runtime={runtime} />
              </ScrollView>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  reverse: {flexDirection: 'row-reverse'},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  title: {
    flex: 1,
    fontSize: 19,
    fontWeight: '700',
    color: colors.ink,
    paddingHorizontal: 8,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  pressed: {backgroundColor: colors.soft},
  overlay: {flex: 1, backgroundColor: 'rgba(7,32,29,0.35)'},
  alignBottom: {flex: 1, justifyContent: 'flex-end'},
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 540,
    maxHeight: '90%',
    backgroundColor: colors.page,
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
  },
  label: {flex: 1, color: colors.ink, fontSize: 16, fontWeight: '600'},
  context: {fontSize: 14, color: colors.muted, lineHeight: 21},
});
