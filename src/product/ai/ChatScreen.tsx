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

function SearchApproval({
  locale,
  query,
  decide,
}: {
  locale: AiLocale;
  query: string;
  decide: (allow: boolean) => void;
}) {
  const he = locale === 'he';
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
              {he ? 'לחפש באינטרנט?' : 'Search the web?'}
            </Text>
            <Text style={[styles.copy, he && styles.rtl]}>
              {he
                ? 'רק מילות החיפוש למטה יישלחו לחיפוש דרך OpenAI וספקי החיפוש שלה. כדאי לוודא שאין בהן פרטים אישיים.'
                : 'Only these keywords will be submitted for web research through OpenAI and its search providers. Check that they contain no personal details.'}
            </Text>
            <Text selectable testID="ai-search-query" style={styles.query}>
              {query}
            </Text>
            <RecommendationButton
              label={he ? 'חיפוש' : 'Search'}
              testID="ai-search-approve"
              onPress={() => decide(true)}
            />
            <RecommendationButton
              secondary
              label={he ? 'להמשיך בלי חיפוש' : 'Continue without search'}
              testID="ai-search-skip"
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
      {searchQuery && runtime.confirmSearch ? (
        <SearchApproval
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
