import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import type {JournalEntityKind} from '../../modules/journal';
import {JournalButton, JournalNotice} from './JournalControls';
import type {JournalPresentationLocale} from './presentJournalError';
import type {JournalListNotice} from './useJournalList';
import type {JournalCardStatus} from './journalCard';

export function JournalScreen({
  kind,
  copy,
  locale,
  notice,
  onAdd,
  children,
}: {
  readonly kind: JournalEntityKind;
  readonly copy: {
    readonly title: string;
    readonly subtitle: string;
    readonly add: string;
  };
  readonly locale: JournalPresentationLocale;
  readonly notice: JournalListNotice | undefined;
  readonly onAdd: () => void;
  readonly children: React.ReactNode;
}) {
  const rtl = locale === 'he';
  const prefix = kind === 'meal' ? 'meals' : 'activities';
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      style={styles.screen}
      testID={prefix + '-view'}>
      <View style={[styles.header, rtl && journalStyles.rowReverse]}>
        <View style={styles.headingBlock}>
          <Text
            accessibilityRole="header"
            style={[styles.title, rtl && journalStyles.rtlText]}>
            {copy.title}
          </Text>
          <Text style={[styles.subtitle, rtl && journalStyles.rtlText]}>
            {copy.subtitle}
          </Text>
        </View>
        <JournalButton
          label={copy.add}
          onPress={onAdd}
          testID={prefix + '-add-toggle'}
          tone="primary"
        />
      </View>

      <Text
        style={[
          styles.offlineHint,
          kind === 'meal' ? styles.mealHint : styles.activityHint,
          rtl && journalStyles.rtlText,
        ]}>
        {rtl
          ? 'שינויים מקומיים נשארים זמינים גם כשהסנכרון ממתין.'
          : 'Local changes stay available while sync is pending.'}
      </Text>
      {notice ? (
        <JournalNotice
          locale={locale}
          message={notice.message}
          tone={notice.tone}
          testID={kind + '-list-notice'}
        />
      ) : null}
      {children}
    </ScrollView>
  );
}

export function JournalCardMetadata({
  model,
  locale,
}: {
  readonly model: Pick<JournalCardStatus, 'linkedRecordsLabel'> & {
    readonly source: {readonly kind: JournalEntityKind};
    readonly tags: readonly string[];
  };
  readonly locale: JournalPresentationLocale;
}) {
  const rtl = locale === 'he';
  const meal = model.source.kind === 'meal';
  return (
    <>
      {model.linkedRecordsLabel ? (
        <Text
          style={[
            meal ? styles.mealSecondary : journalStyles.activitySecondary,
            rtl && journalStyles.rtlText,
          ]}>
          {model.linkedRecordsLabel}
        </Text>
      ) : null}
      {model.tags.length > 0 ? (
        <View style={[styles.tags, rtl && journalStyles.rowReverse]}>
          {model.tags.slice(0, 4).map(tag => (
            <Text
              key={tag}
              style={[styles.tag, meal ? styles.mealTag : styles.activityTag]}>
              {tag}
            </Text>
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#F4F7FA'},
  content: {
    width: '100%',
    maxWidth: 1080,
    alignSelf: 'center',
    padding: 20,
    paddingBottom: 64,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  headingBlock: {flex: 1, marginEnd: 14},
  title: {color: '#17202A', fontSize: 30, fontWeight: '800', lineHeight: 38},
  subtitle: {color: '#526170', fontSize: 15, lineHeight: 22, marginTop: 4},
  offlineHint: {
    borderRadius: 10,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 18,
    padding: 10,
  },
  mealHint: {color: '#47657A', backgroundColor: '#E8F2F8'},
  activityHint: {color: '#35665B', backgroundColor: '#E7F4EF'},
  mealSecondary: {color: '#697784', fontSize: 13, lineHeight: 19, marginTop: 5},
  mealTag: {color: '#1769AA', backgroundColor: '#E7F1FA'},
  activityTag: {color: '#28715F', backgroundColor: '#E7F4EF'},
  tags: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 10},
  tag: {
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginEnd: 6,
    marginBottom: 6,
  },
});

export const journalStyles = StyleSheet.create({
  rowReverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  activitySecondary: {
    color: '#556675',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 3,
  },
  editorColumns: {flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5},
  editorCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    marginBottom: 20,
  },
  editorTitle: {
    color: '#17202A',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 14,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#DCE5EC',
    borderWidth: 1,
    borderRadius: 17,
    padding: 16,
    marginBottom: 14,
  },
  fact: {color: '#17202A', fontSize: 15, lineHeight: 22, marginBottom: 4},
});
