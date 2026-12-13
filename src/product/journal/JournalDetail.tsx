import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {
  MealSnapshot,
  ActivitySnapshot,
  JournalEntityKind,
  JournalConflictDecision,
  MealConflictInspection,
  ActivityConflictInspection,
} from '../../modules/journal';
import {
  JournalButton,
  JournalFormActions,
  JournalNotice,
} from './JournalControls';
import type {JournalPresentationLocale} from './presentJournalError';
import type {JournalListNotice} from './useJournalList';

export const journalDetailCopy = {
  en: {
    edit: 'Edit',
    close: 'Close details',
    trash: 'Move to Trash',
    restore: 'Restore',
    notes: 'Notes',
    noNotes: 'No notes',
    tags: 'Tags',
    noTags: 'No tags',
    linksTitle: 'Nightscout links',
    linksReadOnly: 'Links are read-only. Only records you select are linked.',
    findingLinks: 'Looking in Nightscout…',
    noCandidates: 'No linkable records were found in this time window.',
    candidateTreatment: (units: number | undefined) =>
      units === undefined ? 'Treatment record' : `${units} U treatment record`,
    unlink: 'Unlink',
    linked: 'Record linked locally.',
    unlinked: 'Record unlinked locally. Nightscout was not changed.',
    refresh: 'Refresh link',
    refreshed: 'Linked facts refreshed from Nightscout.',
    confirm: 'Confirm move',
    cancel: 'Cancel',
    undo: 'Undo link move',
    undone: 'Link move undone.',
    unavailable: 'Last known record; Nightscout is unavailable.',
    conflicts: 'Concurrent edit needs a decision',
    conflictHelp:
      'Both versions are preserved. Choose the current version or apply the saved proposal.',
    conflictFields: (fields: readonly string[]) =>
      `Conflicting fields: ${fields.join(', ')}`,
    keepCurrent: 'Keep current',
    applyProposed: 'Apply other edit',
    conflictResolved: 'Conflict resolved.',
    no_changes: 'Nothing changed.',
  },
  he: {
    edit: 'עריכה',
    close: 'סגירת הפרטים',
    trash: 'העברה לסל המחזור',
    restore: 'שחזור',
    notes: 'הערות',
    noNotes: 'אין הערות',
    tags: 'תגיות',
    noTags: 'אין תגיות',
    linksTitle: 'קישורים ל־Nightscout',
    linksReadOnly: 'הקישורים לקריאה בלבד. רק רשומות שבחרת יקושרו ליומן.',
    findingLinks: 'מחפש ב־Nightscout…',
    noCandidates: 'לא נמצאו רשומות שאפשר לקשר בחלון הזמן הזה.',
    candidateTreatment: (units: number | undefined) =>
      units === undefined ? 'רשומת טיפול' : `רשומת טיפול של ${units} יח׳`,
    unlink: 'הסרת קישור',
    linked: 'הרשומה קושרה מקומית.',
    unlinked: 'הקישור המקומי הוסר. Nightscout לא השתנה.',
    refresh: 'רענון הקישור',
    refreshed: 'פרטי הקישור רועננו מ־Nightscout.',
    confirm: 'אישור העברה',
    cancel: 'ביטול',
    undo: 'ביטול העברת הקישור',
    undone: 'העברת הקישור בוטלה.',
    unavailable: 'הרשומה האחרונה הידועה; Nightscout לא זמין.',
    conflicts: 'עריכה מקבילה דורשת החלטה',
    conflictHelp:
      'שתי הגרסאות נשמרו. אפשר להשאיר את הגרסה הנוכחית או להחיל את ההצעה השמורה.',
    conflictFields: (fields: readonly string[]) =>
      `שדות מתנגשים: ${fields.join(', ')}`,
    keepCurrent: 'השארת הנוכחי',
    applyProposed: 'החלת העריכה השנייה',
    conflictResolved: 'ההתנגשות נפתרה.',
    no_changes: 'לא השתנה דבר.',
  },
} as const;

export type JournalDetailConflict =
  | MealConflictInspection
  | ActivityConflictInspection;

export function JournalDetailHeader({
  kind,
  title,
  time,
  onClose,
  locale,
  busy,
  notice,
  undoLastTransfer,
  conflicts,
  resolve,
}: {
  readonly kind: JournalEntityKind;
  readonly title: string;
  readonly time: string;
  readonly onClose: () => void;
  readonly locale: JournalPresentationLocale;
  readonly busy: string | undefined;
  readonly notice: JournalListNotice | undefined;
  readonly undoLastTransfer: (() => void) | undefined;
  readonly conflicts: readonly JournalDetailConflict[];
  readonly resolve: (
    conflict: JournalDetailConflict,
    decision: JournalConflictDecision,
  ) => void;
}) {
  const rtl = locale === 'he';
  const copy = journalDetailCopy[locale];
  return (
    <>
      <View style={[styles.header, rtl && styles.rowReverse]}>
        <View style={styles.titleBlock}>
          <Text
            accessibilityRole="header"
            style={[styles.title, rtl && styles.rtlText]}>
            {title}
          </Text>
          <Text style={[styles.time, rtl && styles.rtlText]}>{time}</Text>
        </View>
        <JournalButton
          label={copy.close}
          onPress={onClose}
          testID={kind + '-close-detail'}
          tone="quiet"
        />
      </View>

      {notice ? (
        <JournalNotice
          locale={locale}
          message={notice.message}
          tone={notice.tone}
          testID={kind + '-action-notice'}
        />
      ) : null}
      {undoLastTransfer === undefined ? null : (
        <JournalButton
          disabled={busy !== undefined}
          label={copy.undo}
          onPress={undoLastTransfer}
          testID={kind + '-undo-transfer'}
          tone="secondary"
        />
      )}

      {conflicts.length > 0 ? (
        <View style={styles.conflict} testID={kind + '-conflict-panel'}>
          <Text style={[styles.sectionTitle, rtl && styles.rtlText]}>
            {copy.conflicts}
          </Text>
          <Text style={[styles.body, rtl && styles.rtlText]}>
            {copy.conflictHelp}
          </Text>
          {conflicts.map(conflict => (
            <View key={conflict.conflictId} style={styles.conflictItem}>
              <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                {copy.conflictFields(conflict.conflictingFields)}
              </Text>
              <JournalFormActions locale={locale}>
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.keepCurrent}
                  onPress={() => resolve(conflict, 'keep_current')}
                  testID={`${kind}-conflict-${conflict.conflictId}-keep`}
                />
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.applyProposed}
                  onPress={() => resolve(conflict, 'apply_proposed')}
                  testID={`${kind}-conflict-${conflict.conflictId}-apply`}
                  tone="primary"
                />
              </JournalFormActions>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

export function JournalDetailNotes({
  entry,
  locale,
}: {
  readonly entry: MealSnapshot | ActivitySnapshot;
  readonly locale: JournalPresentationLocale;
}) {
  const rtl = locale === 'he';
  const copy = journalDetailCopy[locale];
  return (
    <>
      <Text style={[styles.label, rtl && styles.rtlText]}>{copy.notes}</Text>
      <Text style={[styles.body, rtl && styles.rtlText]}>
        {entry.notes ?? copy.noNotes}
      </Text>
      <Text style={[styles.label, rtl && styles.rtlText]}>{copy.tags}</Text>
      <Text style={[styles.body, rtl && styles.rtlText]}>
        {entry.tags.length === 0 ? copy.noTags : entry.tags.join(' · ')}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  detail: {
    backgroundColor: '#FFFFFF',
    borderColor: '#BFD4E6',
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    marginBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  rowReverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  titleBlock: {flex: 1},
  title: {color: '#17202A', fontSize: 23, fontWeight: '800', lineHeight: 30},
  time: {color: '#5C6875', fontSize: 14, marginTop: 3},
  facts: {marginBottom: 10},
  imageBlock: {marginBottom: 10},
  fact: {color: '#17202A', fontSize: 17, fontWeight: '700', lineHeight: 24},
  reportedFact: {
    color: '#355268',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
    marginTop: 4,
    marginBottom: 12,
  },
  label: {color: '#526170', fontSize: 12, fontWeight: '800', marginTop: 9},
  body: {color: '#425466', fontSize: 14, lineHeight: 21},
  bodyStrong: {
    color: '#253444',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 21,
  },
  meta: {color: '#6B7785', fontSize: 12, lineHeight: 18},
  linksSection: {
    borderTopColor: '#E1E7EC',
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 14,
    paddingTop: 16,
  },
  sectionTitle: {
    color: '#17202A',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 5,
  },
  linkItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomColor: '#E8EDF1',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  linkText: {flex: 1, marginEnd: 8},
  candidate: {
    backgroundColor: '#F7FAFC',
    borderRadius: 12,
    marginTop: 10,
    padding: 12,
  },
  transferConfirmation: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 10,
    padding: 12,
  },
  conflict: {
    backgroundColor: '#FFF3E1',
    borderColor: '#E6B35A',
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 14,
    padding: 12,
  },
  conflictItem: {marginTop: 10},
});

export const mealDetailStyles = styles;
export const activityDetailStyles = {
  ...styles,
  detail: {...styles.detail, borderColor: '#BFD9D0'},
  candidate: {...styles.candidate, backgroundColor: '#F5FAF8'},
};
