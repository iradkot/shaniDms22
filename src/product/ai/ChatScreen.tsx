import React, {useState} from 'react';
import {Modal, ScrollView, StyleSheet, Text, View} from 'react-native';
import type {AiConversationFocus, AiLocale} from '../../modules/ai';
import {ChatSources} from './ChatSources';
import {PersonalChat} from './PersonalChat';
import {
  RecommendationButton,
  recommendationColors as colors,
} from './RecommendationControls';
import {RecommendationLanding} from './RecommendationLanding';
import type {AiAnalystModuleRuntime} from './runtime';

function ChatApproval({
  locale,
  query,
  decide,
}: {
  locale: AiLocale;
  query?: string;
  decide: (allow: boolean) => void;
}) {
  const he = locale === 'he';
  const search = query !== undefined;
  const copy = search
    ? {
        title: he ? 'לחפש באינטרנט?' : 'Search the web?',
        details: he
          ? 'רק מילות החיפוש למטה יישלחו לחיפוש דרך OpenAI וספקי החיפוש שלה. כדאי לוודא שאין בהן פרטים אישיים.'
          : 'Only these keywords will be submitted for web research through OpenAI and its search providers. Check that they contain no personal details.',
        approve: he ? 'חיפוש' : 'Search',
        skip: he ? 'להמשיך בלי חיפוש' : 'Continue without search',
      }
    : {
        title: he ? 'לכלול את הפרופיל בניתוח?' : 'Include profile settings?',
        details: he
          ? 'באישור שלך, הצ׳אט יוכל לשלוח ל־OpenAI בשיחה הזו את הגדרות האינסולין שנרשמו ב־Nightscout ואת השינויים בהן. ייתכן שהן שונות מההגדרות הפעילות במשאבה. זהו דמו לניתוח נתוני עבר שעלול לטעות. אין להסתמך עליו לשינוי טיפול או מינון.'
          : 'With your permission, this chat can send recorded Nightscout insulin settings and changes to OpenAI. They may differ from active pump settings. This demo analyzes past data and can make mistakes. Do not use it to change treatment or dosing.',
        approve: he
          ? 'הבנתי, לכלול בשיחה הזו'
          : 'I understand, include in this chat',
        skip: he ? 'להמשיך בלי הפרופיל' : 'Continue without profile',
      };
  const id = search ? 'ai-search' : 'ai-profile';
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => decide(false)}>
      <View style={styles.backdrop}>
        <View
          style={styles.dialog}
          accessibilityViewIsModal
          onAccessibilityEscape={() => decide(false)}>
          <ScrollView contentContainerStyle={styles.body}>
            <Text
              accessibilityRole="header"
              style={[styles.title, he && styles.rtl]}>
              {copy.title}
            </Text>
            <Text style={[styles.copy, he && styles.rtl]}>{copy.details}</Text>
            {search ? (
              <Text selectable testID="ai-search-query" style={styles.query}>
                {query}
              </Text>
            ) : null}
            <RecommendationButton
              label={copy.approve}
              testID={id + '-approve'}
              onPress={() => decide(true)}
            />
            <RecommendationButton
              secondary
              label={copy.skip}
              testID={id + '-skip'}
              onPress={() => decide(false)}
            />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function ChatScreen({
  locale,
  runtime,
  focus,
}: {
  locale: AiLocale;
  runtime: AiAnalystModuleRuntime;
  focus?: AiConversationFocus | undefined;
}) {
  const {recommendationContextKey, chatSources, searchQuery} = runtime.snapshot;
  const [panel, setPanel] = useState<'reports' | 'sources'>();
  const close = () => setPanel(undefined);
  if (panel === 'reports') {
    return (
      <RecommendationLanding
        locale={locale}
        runtime={runtime}
        onBackToChat={close}
        {...(focus ? {focus} : {})}
      />
    );
  }
  return (
    <>
      <PersonalChat
        locale={locale}
        runtime={runtime}
        onOpenReports={() => {
          runtime.cancel();
          setPanel('reports');
        }}
        {...(runtime.saveChatSources && chatSources
          ? {onManageSources: () => setPanel('sources')}
          : {})}
      />
      {panel === 'sources' && chatSources && runtime.saveChatSources ? (
        <ChatSources
          key={recommendationContextKey}
          locale={locale}
          {...chatSources}
          onSave={runtime.saveChatSources}
          onClose={close}
        />
      ) : null}
      {runtime.confirmProfile ? (
        <ChatApproval locale={locale} decide={runtime.confirmProfile} />
      ) : null}
      {searchQuery && runtime.confirmSearch ? (
        <ChatApproval
          locale={locale}
          query={searchQuery}
          decide={runtime.confirmSearch}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  rtl: {writingDirection: 'rtl', textAlign: 'right'},
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(7,32,29,0.4)',
    padding: 20,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
    borderRadius: 24,
    backgroundColor: '#fff',
    overflow: 'hidden',
  },
  body: {padding: 20, gap: 12},
  title: {fontSize: 20, fontWeight: '700', color: colors.ink},
  copy: {fontSize: 15, lineHeight: 22, color: colors.muted},
  query: {
    backgroundColor: colors.soft,
    color: colors.ink,
    borderRadius: 12,
    fontWeight: '600',
    fontSize: 16,
    padding: 14,
  },
});
