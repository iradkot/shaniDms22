import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {
  CarbPurpose,
  MealEntryId,
  MealExternalCandidate,
  MealImageSnapshot,
  MealsWorkspace,
  SupportingTreatmentPurpose,
} from '../../modules/journal';
import type {MealImagesRuntime} from '../../modules/mealMedia';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import type {ComparableMealFacts} from '../../modules/eventOutcomes';
import {
  JournalCardHeader,
  JournalCardMetadata,
  JournalScreen,
  journalStyles,
  JournalList,
  JournalNotice,
  useJournalList,
  runPresentedJournalAction,
} from '../journal';
import {formatJournalDateTime} from '../journal/formValues';
import {
  MealCreateLinkPicker,
  type PendingMealExternalLink,
} from './MealCreateLinkPicker';
import {MealDetail, presentMealFormFailure} from './MealDetail';
import {MealEditor} from './MealEditor';
import {buildMealCapture, emptyMealDraft} from './formModel';
import type {MealDraft} from './formModel';
import {mealShortcutDraft, type MealShortcut} from './mealShortcut';
import type {MealCardViewModel, MealsLocale} from './selectors';
import {selectMealCards} from './selectors';
import {MealImagePreview} from './MealImageField';

const COPY = {
  en: {
    title: 'Meals',
    subtitle:
      'Capture what was eaten, then explicitly connect read-only Loop context when useful.',
    add: 'Add meal',
    active: 'Meals',
    empty: 'No meals yet. You can add one without a connection.',
    open: 'Open details',
    saved: 'Meal saved locally. Sync can happen later.',
    savedWithLinkFailure: (message: string) =>
      'The meal was saved locally, but at least one Loop link was not added. ' +
      message,
    createTitle: 'New meal',
    journalOnly:
      'Check the amount and time. Saving adds this meal to your app journal. It does not send carbs to Nightscout or Loop.',
  },
  he: {
    title: 'ארוחות',
    subtitle:
      'רושמים מה נאכל, ואז מקשרים במפורש הקשר לקריאה בלבד מהלופ כשצריך.',
    add: 'הוספת ארוחה',
    active: 'ארוחות',
    empty: 'עדיין אין ארוחות. אפשר להוסיף גם ללא חיבור.',
    open: 'פתיחת פרטים',
    saved: 'הארוחה נשמרה מקומית. הסנכרון יכול להתבצע אחר כך.',
    savedWithLinkFailure: (message: string) =>
      'הארוחה נשמרה מקומית, אבל לפחות קישור אחד ל־Loop לא נוסף. ' + message,
    createTitle: 'ארוחה חדשה',
    journalOnly:
      'כדאי לבדוק את הכמות והשעה. הארוחה תישמר ביומן האפליקציה בלבד. הפחמימות לא יישלחו ל־Nightscout או ל־Loop.',
  },
} as const;

export interface MealsViewProps {
  readonly workspace: MealsWorkspace;
  readonly locale: MealsLocale;
  readonly now?: () => number;
  readonly formatTime?: (timestamp: number) => string;
  /** Transient journal-entry navigation focus; never persisted by this Module. */
  readonly focusedMealId?: MealEntryId;
  readonly mealShortcut?: MealShortcut;
  readonly onOpenMeal?: (mealId: MealEntryId) => void;
  readonly imagesRuntime?: MealImagesRuntime;
  readonly outcomeDataSource?: DayGraphDataSource;
  readonly outcomeExpectedSampleIntervalMs?: number;
}

const MealCard = ({
  model,
  locale,
  openLabel,
  onOpen,
  image,
  imagesRuntime,
}: {
  readonly model: MealCardViewModel;
  readonly locale: MealsLocale;
  readonly openLabel: string;
  readonly onOpen: () => void;
  readonly image?: MealImageSnapshot;
  readonly imagesRuntime?: MealImagesRuntime;
}) => {
  const rtl = locale === 'he';
  return (
    <Pressable
      accessibilityLabel={`${model.title}. ${model.timeLabel}. ${openLabel}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={({pressed}) => [styles.card, pressed && styles.pressed]}
      testID={`meal-open-${model.id}`}>
      <JournalCardHeader model={model} locale={locale} />
      {image !== undefined ? (
        <MealImagePreview
          compact
          image={image}
          {...(imagesRuntime === undefined ? {} : {runtime: imagesRuntime})}
          testID={`meal-card-image-${model.id}`}
        />
      ) : null}
      {model.mealCarbohydratesLabel ? (
        <Text style={[journalStyles.fact, rtl && journalStyles.rtlText]}>
          {model.mealCarbohydratesLabel}
        </Text>
      ) : null}
      {model.reportedCarbohydratesLabel ? (
        <Text style={[styles.reported, rtl && journalStyles.rtlText]}>
          {model.reportedCarbohydratesLabel}
        </Text>
      ) : null}
      <JournalCardMetadata model={model} locale={locale} />
      <Text style={[styles.openLabel, rtl && journalStyles.rtlText]}>
        {openLabel}
      </Text>
    </Pressable>
  );
};

export const MealsView = ({
  workspace,
  locale,
  now = Date.now,
  formatTime,
  focusedMealId,
  mealShortcut,
  onOpenMeal,
  imagesRuntime,
  outcomeDataSource,
  outcomeExpectedSampleIntervalMs,
}: MealsViewProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {
    controls,
    visible: visibleMeals,
    formatter,
    selectedId,
    selected,
    setSelectedId,
    creating,
    setCreating,
    notice,
    setNotice,
  } = useJournalList(workspace, locale, focusedMealId, formatTime);
  // The whole Journal, not just the visible page: older meals still compare.
  const allMeals = workspace.getListSnapshot().items;
  const comparableMeals = useMemo<readonly ComparableMealFacts[]>(
    () =>
      allMeals
        .filter(meal => meal.lifecycle.kind === 'active')
        .map(meal => ({
          id: meal.id,
          mealStartMs: meal.mealStart,
          ...(meal.name === undefined ? {} : {name: meal.name}),
          tags: meal.tags,
          ...(meal.mealCarbohydrates === undefined
            ? {}
            : {carbohydratesGrams: meal.mealCarbohydrates.grams}),
        })),
    [allMeals],
  );
  const cards = useMemo(
    () => selectMealCards(visibleMeals, locale, formatter),
    [formatter, locale, visibleMeals],
  );
  const imagesById = useMemo(
    () =>
      visibleMeals.reduce<Map<MealEntryId, MealImageSnapshot>>(
        (images, meal) => {
          if (meal.image !== undefined) {
            images.set(meal.id, meal.image);
          }
          return images;
        },
        new Map(),
      ),
    [visibleMeals],
  );
  const [draft, setDraft] = useState<MealDraft>(() => emptyMealDraft(now()));
  const [pendingLinks, setPendingLinks] = useState<
    readonly PendingMealExternalLink[]
  >([]);
  const [saving, setSaving] = useState(false);

  const openCreate = useCallback(
    (shortcut?: MealShortcut): void => {
      setDraft(
        shortcut ? mealShortcutDraft(shortcut, locale, now()) : emptyMealDraft(now()),
      );
      setPendingLinks([]);
      setNotice(undefined);
      setCreating(true);
    },
    [locale, now, setCreating, setNotice],
  );

  useEffect(() => {
    // A second tap must never replace a draft the user is already editing.
    if (mealShortcut && !creating && !saving) {
      openCreate(mealShortcut);
    }
  }, [creating, mealShortcut, openCreate, saving]);

  const selectPendingLink = (
    candidate: MealExternalCandidate,
    purpose: CarbPurpose | SupportingTreatmentPurpose,
  ): void => {
    const selection: PendingMealExternalLink | undefined =
      candidate.kind === 'carbohydrate' &&
      (purpose === 'meal' ||
        purpose === 'low_treatment' ||
        purpose === 'unknown')
        ? {candidate, purpose}
        : candidate.kind === 'treatment' &&
          (purpose === 'bolus' ||
            purpose === 'correction' ||
            purpose === 'other')
        ? {candidate, purpose}
        : undefined;
    if (selection === undefined) {
      return;
    }
    const alreadyHasMealReport = pendingLinks.some(
      item => item.candidate.kind === 'carbohydrate' && item.purpose === 'meal',
    );
    setPendingLinks(current => {
      const withoutCurrent = current.filter(
        item => item.candidate.record.recordKey !== candidate.record.recordKey,
      );
      return withoutCurrent.length >= 2
        ? current
        : [...withoutCurrent, selection];
    });
    if (
      candidate.kind === 'carbohydrate' &&
      purpose === 'meal' &&
      !alreadyHasMealReport
    ) {
      setDraft(current => ({
        ...current,
        mealStart: formatJournalDateTime(candidate.snapshot.externalCarbTime),
        ...(current.mealCarbohydrates.trim().length === 0
          ? {mealCarbohydrates: String(candidate.snapshot.carbohydratesGrams)}
          : {}),
      }));
    }
  };

  const save = async (): Promise<void> => {
    const built = buildMealCapture(draft);
    if (!built.ok) {
      setNotice({
        tone: 'error',
        message: presentMealFormFailure(built.reason, locale),
      });
      return;
    }
    setSaving(true);
    setNotice(undefined);
    try {
      const result = await runPresentedJournalAction(
        () => workspace.capture(built.value),
        locale,
      );
      if (!result.ok) {
        setNotice({tone: 'error', message: result.message});
        return;
      }
      let latest = result.value;
      let linkFailure: string | undefined;
      for (const selectedLink of pendingLinks) {
        const candidate = selectedLink.candidate;
        const linked = await runPresentedJournalAction(
          () =>
            candidate.kind === 'carbohydrate'
              ? workspace.linkExternalEvent({
                  mealId: latest.id,
                  expectedRevision: latest.revision,
                  record: candidate.record,
                  snapshot: candidate.snapshot,
                  role: {
                    kind: 'reported_carbohydrate',
                    purpose: selectedLink.purpose as CarbPurpose,
                  },
                })
              : workspace.linkExternalEvent({
                  mealId: latest.id,
                  expectedRevision: latest.revision,
                  record: candidate.record,
                  snapshot: candidate.snapshot,
                  role: {
                    kind: 'supporting_treatment',
                    purpose: selectedLink.purpose as SupportingTreatmentPurpose,
                  },
                }),
          locale,
        );
        if (linked.ok) {
          latest = linked.value;
        } else {
          linkFailure ??= linked.message;
        }
      }
      setCreating(false);
      setPendingLinks([]);
      controls.setShowTrash(false);
      setSelectedId(latest.id);
      setNotice(
        linkFailure === undefined
          ? {tone: 'success', message: copy.saved}
          : {tone: 'error', message: copy.savedWithLinkFailure(linkFailure)},
      );
    } catch {
      setNotice({
        tone: 'error',
        message:
          locale === 'he'
            ? 'לא הצלחנו לשמור במכשיר. לא בוצע שינוי.'
            : 'Could not save on this device. Nothing changed.',
      });
    } finally {
      setSaving(false);
    }
  };

  const openMeal = (mealId: MealEntryId): void => {
    setSelectedId(mealId);
    setCreating(false);
    setNotice(undefined);
    onOpenMeal?.(mealId);
  };

  return (
    <JournalScreen
      kind="meal"
      locale={locale}
      copy={copy}
      notice={notice}
      onAdd={() => openCreate()}>
      {creating ? (
        <View style={styles.editorCard}>
          <Text
            accessibilityRole="header"
            style={[journalStyles.editorTitle, rtl && journalStyles.rtlText]}>
            {copy.createTitle}
          </Text>
          <Text style={[journalStyles.fact, rtl && journalStyles.rtlText]}>
            {copy.journalOnly}
          </Text>
          <MealEditor
            additionalFields={
              <MealCreateLinkPicker
                busy={saving}
                formatTime={formatter}
                locale={locale}
                mealStart={draft.mealStart}
                onRemove={recordKey =>
                  setPendingLinks(current =>
                    current.filter(
                      item => item.candidate.record.recordKey !== recordKey,
                    ),
                  )
                }
                onSelect={selectPendingLink}
                selected={pendingLinks}
                workspace={workspace}
              />
            }
            busy={saving}
            draft={draft}
            locale={locale}
            mode="create"
            onCancel={() => {
              setCreating(false);
              setPendingLinks([]);
              setNotice(undefined);
            }}
            onChange={setDraft}
            onSave={save}
            {...(imagesRuntime === undefined ? {} : {imagesRuntime})}
          />
        </View>
      ) : null}

      {selected ? (
        <MealDetail
          comparableMeals={comparableMeals}
          formatTime={formatter}
          locale={locale}
          meal={selected}
          now={now}
          onClose={() => setSelectedId(undefined)}
          workspace={workspace}
          {...(imagesRuntime === undefined ? {} : {imagesRuntime})}
          {...(outcomeDataSource === undefined ? {} : {outcomeDataSource})}
          {...(outcomeExpectedSampleIntervalMs === undefined
            ? {}
            : {outcomeExpectedSampleIntervalMs})}
        />
      ) : selectedId !== undefined ? (
        <JournalNotice
          locale={locale}
          message={
            locale === 'he'
              ? 'הארוחה המבוקשת כבר אינה זמינה.'
              : 'The requested meal is no longer available.'
          }
          testID="meal-focus-not-found"
        />
      ) : null}

      <JournalList
        cards={cards}
        controls={controls}
        locale={locale}
        copy={copy}
        testID="meals"
        renderCard={card => {
          const image = imagesById.get(card.id);
          return (
            <MealCard
              {...(image === undefined ? {} : {image})}
              {...(imagesRuntime === undefined ? {} : {imagesRuntime})}
              locale={locale}
              model={card}
              onOpen={() => openMeal(card.id)}
              openLabel={copy.open}
            />
          );
        }}
      />
    </JournalScreen>
  );
};

const styles = StyleSheet.create({
  editorCard: {...journalStyles.editorCard, borderColor: '#D6E1E9'},
  card: {...journalStyles.card, minHeight: 190},
  pressed: {opacity: 0.72},
  reported: {
    color: '#355268',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  openLabel: {
    color: '#1769AA',
    fontSize: 14,
    fontWeight: '800',
    marginTop: 'auto',
  },
});
