import React from 'react';
import {StyleSheet, View} from 'react-native';
import {
  JournalEditorFooter,
  JournalField,
  journalDraftUpdater,
  type JournalEditorProps,
  journalStyles,
} from '../journal';
import type {MealDraft} from './formModel';
import type {MealImageSnapshot} from '../../modules/journal';
import type {MealImagesRuntime} from '../../modules/mealMedia';
import {MealImageField} from './MealImageField';

const COPY = {
  en: {
    name: 'Meal name',
    carbohydrates: 'Meal carbohydrates (g)',
    start: 'Meal start (YYYY-MM-DD HH:mm)',
    save: 'Save meal',
  },
  he: {
    name: 'שם הארוחה',
    carbohydrates: 'פחמימות בארוחה (גרם)',
    start: 'תחילת הארוחה (YYYY-MM-DD HH:mm)',
    save: 'שמירת הארוחה',
  },
} as const;

export const MealEditor = ({
  draft,
  locale,
  mode,
  busy,
  onChange,
  onSave,
  onCancel,
  imagesRuntime,
  existingImage,
  additionalFields,
}: JournalEditorProps<MealDraft> & {
  readonly imagesRuntime?: MealImagesRuntime;
  readonly existingImage?: MealImageSnapshot;
  readonly additionalFields?: React.ReactNode;
}) => {
  const copy = COPY[locale];
  const prefix = 'meal-' + mode;
  const update = journalDraftUpdater(onChange);

  return (
    <View style={styles.form} testID={`${prefix}-form`}>
      <View
        style={[
          journalStyles.editorColumns,
          locale === 'he' && journalStyles.rowReverse,
        ]}>
        <View style={styles.flexField}>
          <JournalField
            label={copy.name}
            locale={locale}
            onChangeText={value => update('name', value)}
            testID={`${prefix}-name`}
            value={draft.name}
          />
        </View>
        <View style={styles.compactField}>
          <JournalField
            inputMode="decimal"
            label={copy.carbohydrates}
            locale={locale}
            onChangeText={value => update('mealCarbohydrates', value)}
            testID={`${prefix}-carbohydrates`}
            value={draft.mealCarbohydrates}
          />
        </View>
      </View>
      <JournalField
        label={copy.start}
        locale={locale}
        onChangeText={value => update('mealStart', value)}
        testID={`${prefix}-start`}
        value={draft.mealStart}
      />
      <JournalEditorFooter
        prefix={prefix}
        locale={locale}
        draft={draft}
        update={update}
        busy={busy}
        saveLabel={copy.save}
        onSave={onSave}
        onCancel={onCancel}>
        <MealImageField
          disabled={busy}
          locale={locale}
          onChange={value => update('image', value)}
          testIDPrefix={prefix}
          value={draft.image}
          {...(existingImage === undefined ? {} : {existing: existingImage})}
          {...(imagesRuntime === undefined ? {} : {runtime: imagesRuntime})}
        />
        {additionalFields}
      </JournalEditorFooter>
    </View>
  );
};

const styles = StyleSheet.create({
  form: {width: '100%'},
  flexField: {flexGrow: 2, flexBasis: 240, paddingHorizontal: 5},
  compactField: {flexGrow: 1, flexBasis: 180, paddingHorizontal: 5},
});
