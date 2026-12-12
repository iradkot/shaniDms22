import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {
  JournalEditorFooter,
  JournalChoice,
  JournalChoiceRow,
  JournalField,
  journalDraftUpdater,
  type JournalEditorProps,
  journalStyles,
} from '../journal';
import type {ActivityDraft} from './formModel';

const CATEGORIES: readonly ActivityDraft['category'][] = [
  'walking',
  'running',
  'cycling',
  'strength',
  'swimming',
  'sport',
  'other',
];

const INTENSITIES = ['very_low', 'low', 'medium', 'high', 'very_high'] as const;

const COPY = {
  en: {
    category: 'Activity type',
    categories: {
      walking: 'Walking',
      running: 'Running',
      cycling: 'Cycling',
      strength: 'Strength',
      swimming: 'Swimming',
      sport: 'Sport',
      other: 'Other',
    },
    customName: 'Activity name',
    start: 'Start (YYYY-MM-DD HH:mm)',
    end: 'End (YYYY-MM-DD HH:mm)',
    state: 'Activity state',
    ongoing: 'Still in progress',
    completed: 'Completed',
    intensity: 'Intensity',
    none: 'Not set',
    intensities: {
      very_low: 'Very light',
      low: 'Light',
      medium: 'Medium',
      high: 'High',
      very_high: 'Very high',
    },
    save: 'Save activity',
  },
  he: {
    category: 'סוג פעילות',
    categories: {
      walking: 'הליכה',
      running: 'ריצה',
      cycling: 'רכיבה',
      strength: 'אימון כוח',
      swimming: 'שחייה',
      sport: 'ספורט',
      other: 'אחר',
    },
    customName: 'שם הפעילות',
    start: 'התחלה (YYYY-MM-DD HH:mm)',
    end: 'סיום (YYYY-MM-DD HH:mm)',
    state: 'מצב הפעילות',
    ongoing: 'עדיין בתהליך',
    completed: 'הסתיימה',
    intensity: 'עצימות',
    none: 'ללא בחירה',
    intensities: {
      very_low: 'קלילה מאוד',
      low: 'קלילה',
      medium: 'בינונית',
      high: 'גבוהה',
      very_high: 'גבוהה מאוד',
    },
    save: 'שמירת הפעילות',
  },
} as const;

export const ActivityEditor = ({
  draft,
  locale,
  mode,
  busy,
  onChange,
  onSave,
  onCancel,
}: JournalEditorProps<ActivityDraft>) => {
  const copy = COPY[locale];
  const prefix = 'activity-' + mode;
  const rtl = locale === 'he';
  const update = journalDraftUpdater(onChange);

  return (
    <View testID={`${prefix}-form`}>
      <Text style={[styles.label, rtl && journalStyles.rtlText]}>
        {copy.category}
      </Text>
      <JournalChoiceRow locale={locale}>
        {CATEGORIES.map(category => (
          <JournalChoice
            key={category}
            label={copy.categories[category]}
            onPress={() => update('category', category)}
            selected={draft.category === category}
            testID={`${prefix}-category-${category}`}
          />
        ))}
      </JournalChoiceRow>
      {draft.category === 'other' ? (
        <JournalField
          label={copy.customName}
          locale={locale}
          onChangeText={value => update('customName', value)}
          testID={`${prefix}-custom-name`}
          value={draft.customName}
        />
      ) : null}

      <View
        style={[journalStyles.editorColumns, rtl && journalStyles.rowReverse]}>
        <View style={styles.column}>
          <JournalField
            label={copy.start}
            locale={locale}
            onChangeText={value => update('startedAt', value)}
            testID={`${prefix}-start`}
            value={draft.startedAt}
          />
        </View>
        {!draft.ongoing ? (
          <View style={styles.column}>
            <JournalField
              label={copy.end}
              locale={locale}
              onChangeText={value => update('endedAt', value)}
              testID={`${prefix}-end`}
              value={draft.endedAt}
            />
          </View>
        ) : null}
      </View>

      <Text style={[styles.label, rtl && journalStyles.rtlText]}>
        {copy.state}
      </Text>
      <JournalChoiceRow locale={locale}>
        <JournalChoice
          label={copy.ongoing}
          onPress={() => update('ongoing', true)}
          selected={draft.ongoing}
          testID={`${prefix}-ongoing`}
        />
        <JournalChoice
          label={copy.completed}
          onPress={() => update('ongoing', false)}
          selected={!draft.ongoing}
          testID={`${prefix}-completed`}
        />
      </JournalChoiceRow>

      <Text style={[styles.label, rtl && journalStyles.rtlText]}>
        {copy.intensity}
      </Text>
      <JournalChoiceRow locale={locale}>
        <JournalChoice
          label={copy.none}
          onPress={() => update('intensity', undefined)}
          selected={draft.intensity === undefined}
          testID={`${prefix}-intensity-none`}
        />
        {INTENSITIES.map(intensity => (
          <JournalChoice
            key={intensity}
            label={copy.intensities[intensity]}
            onPress={() => update('intensity', intensity)}
            selected={draft.intensity === intensity}
            testID={`${prefix}-intensity-${intensity}`}
          />
        ))}
      </JournalChoiceRow>

      <JournalEditorFooter
        prefix={prefix}
        locale={locale}
        draft={draft}
        update={update}
        busy={busy}
        saveLabel={copy.save}
        onSave={onSave}
        onCancel={onCancel}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  label: {
    color: '#253444',
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 20,
    marginBottom: 7,
  },
  column: {flexGrow: 1, flexBasis: 250, paddingHorizontal: 5},
});
