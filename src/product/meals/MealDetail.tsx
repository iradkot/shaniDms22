import React, {useEffect, useMemo, useState} from 'react';
import {Text, View} from 'react-native';
import type {
  CarbPurpose,
  MealExternalCandidate,
  MealExternalTransferUndoReceipt,
  MealSnapshot,
  MealsWorkspace,
  SupportingTreatmentPurpose,
} from '../../modules/journal';
import type {MealImagesRuntime} from '../../modules/mealMedia';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import {
  isMealInProgress,
  matchComparableMealFacts,
  MEAL_OBSERVATION_MS,
  type ComparableMealFacts,
} from '../../modules/eventOutcomes';
import {
  JournalButton,
  JournalFormActions,
  runPresentedJournalAction,
} from '../journal';
import {buildMealRevision, mealDraftFromSnapshot} from './formModel';
import type {MealFormFailure} from './formModel';
import {JournalLinks} from '../journal/JournalLinks';
import {
  JournalDetailHeader,
  JournalDetailNotes,
  journalDetailCopy,
  mealDetailStyles as styles,
} from '../journal/JournalDetail';
import {
  testIdentity,
  useJournalDetail,
  useJournalLinks,
} from '../journal/useJournalDetail';
import {MealEditor} from './MealEditor';
import type {MealsLocale} from './selectors';
import {MealImagePreview} from './MealImageField';
import {EventOutcomeCard, type MealOutcomeDataSource} from '../eventOutcomes';
import {MealHistoryCard, MealInProgressCard} from './MealHistoryCard';
import {linkedRecordIds, MAXIMUM_HISTORY_MEALS} from './mealHistoryLoader';

const COPY = {
  en: {
    ...journalDetailCopy.en,
    details: 'Meal details',
    saved: 'Meal saved on this device.',
    trashed: 'Meal moved to Trash. It can be restored for 30 days.',
    restored: 'Meal restored.',
    mealCarbs: (grams: number) => `Meal carbohydrates: ${grams} g`,
    noMealCarbs: 'Meal carbohydrates: not recorded',
    reportedCarbs: (grams: number | null, count: number) =>
      grams === null
        ? `Reported carbohydrates: incomplete (${count} records)`
        : `${grams} g recorded in Nightscout (${count} records)`,
    noReportedCarbs: 'Reported carbohydrates: no linked records',
    image: 'Meal photo',
    findLinks: 'Find records near this meal',
    confirmMove: (source: string) =>
      `Move this read-only link from “${source}” to this meal?`,
    moved: 'Link moved between meals. Nightscout was not changed.',
    invalid_time: 'Use a valid date and time in YYYY-MM-DD HH:mm format.',
    invalid_carbohydrates: 'Carbohydrates must be a positive number.',
    meal_required: 'Add a name or Meal Carbohydrates.',
  },
  he: {
    ...journalDetailCopy.he,
    details: 'פרטי הארוחה',
    saved: 'הארוחה נשמרה במכשיר.',
    trashed: 'הארוחה הועברה לסל המחזור. אפשר לשחזר אותה במשך 30 יום.',
    restored: 'הארוחה שוחזרה.',
    mealCarbs: (grams: number) => `פחמימות בארוחה: ${grams} גר׳`,
    noMealCarbs: 'פחמימות בארוחה: לא נרשמו',
    reportedCarbs: (grams: number | null, count: number) =>
      grams === null
        ? `פחמימות שדווחו: מידע חלקי (${count} רשומות)`
        : `ב־Nightscout נרשמו ${grams} גר׳ (${count} רשומות)`,
    noReportedCarbs: 'פחמימות שדווחו: אין רשומות מקושרות',
    image: 'תמונת הארוחה',
    findLinks: 'חיפוש רשומות ליד הארוחה',
    confirmMove: (source: string) =>
      `להעביר את הקישור לקריאה בלבד מ״${source}״ לארוחה הזו?`,
    moved: 'הקישור הועבר בין הארוחות. Nightscout לא השתנה.',
    invalid_time: 'צריך תאריך ושעה תקינים בפורמט YYYY-MM-DD HH:mm.',
    invalid_carbohydrates: 'כמות הפחמימות צריכה להיות מספר חיובי.',
    meal_required: 'צריך להוסיף שם או פחמימות בארוחה.',
  },
} as const;

type PendingMealTransfer = {
  readonly candidate: MealExternalCandidate;
  readonly purpose: CarbPurpose | SupportingTreatmentPurpose;
  readonly source: MealSnapshot;
};

export interface MealDetailProps {
  readonly meal: MealSnapshot;
  readonly workspace: MealsWorkspace;
  readonly locale: MealsLocale;
  readonly formatTime: (timestamp: number) => string;
  readonly onClose: () => void;
  readonly imagesRuntime?: MealImagesRuntime;
  readonly outcomeDataSource?: DayGraphDataSource;
  readonly outcomeExpectedSampleIntervalMs?: number;
  readonly comparableMeals?: readonly ComparableMealFacts[];
  readonly now?: () => number;
}

const MAXIMUM_TIMER_MS = 2_147_483_647;

export const MealDetail = ({
  meal,
  workspace,
  locale,
  formatTime,
  onClose,
  imagesRuntime,
  outcomeDataSource,
  outcomeExpectedSampleIntervalMs,
  comparableMeals,
  now = Date.now,
}: MealDetailProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const nowMs = now();
  const inProgress = isMealInProgress(meal.mealStart, nowMs);
  const [, refreshProgress] = useState(0);
  useEffect(() => {
    if (!inProgress || outcomeDataSource === undefined) {
      return undefined;
    }
    const timer = setTimeout(
      () => refreshProgress(current => current + 1),
      Math.min(
        meal.mealStart + MEAL_OBSERVATION_MS - now() + 1000,
        MAXIMUM_TIMER_MS,
      ),
    );
    return () => clearTimeout(timer);
  }, [inProgress, meal.mealStart, now, outcomeDataSource]);

  const ownLinks = linkedRecordIds(meal).join('|');
  const mealOutcomeSource = useMemo<MealOutcomeDataSource | undefined>(
    () =>
      outcomeDataSource === undefined
        ? undefined
        : {
            loadDayGraph: (period, options) =>
              outcomeDataSource.loadDayGraph(period, options),
            linkedRecordIdsFor: mealId =>
              mealId === meal.id
                ? ownLinks.split('|').filter(Boolean)
                : linkedRecordIds(
                    workspace
                      .getListSnapshot()
                      .items.find(item => item.id === mealId),
                  ),
          },
    [meal.id, outcomeDataSource, ownLinks, workspace],
  );
  const anchor = useMemo<ComparableMealFacts>(
    () => ({
      id: meal.id,
      mealStartMs: meal.mealStart,
      ...(meal.name === undefined ? {} : {name: meal.name}),
      tags: meal.tags,
      ...(meal.mealCarbohydrates === undefined
        ? {}
        : {carbohydratesGrams: meal.mealCarbohydrates.grams}),
    }),
    [meal],
  );
  // Matching on facts first keeps both cards from loading unrelated meals.
  const similarMeals = useMemo(
    () =>
      matchComparableMealFacts({anchor, candidates: comparableMeals ?? []})
        .map(match => match.meal)
        .filter(candidate => !isMealInProgress(candidate.mealStartMs, now()))
        .slice(0, MAXIMUM_HISTORY_MEALS),
    [anchor, comparableMeals, now],
  );
  const cardMeals = useMemo(
    () => [anchor, ...similarMeals],
    [anchor, similarMeals],
  );
  const {
    editing,
    setEditing,
    draft,
    setDraft,
    busy,
    setBusy,
    notice,
    setNotice,
    editSource,
    loadConflicts,
    currentEntry: activeMeal,
    beginEditing,
    save,
    resolve,
    conflicts,
    linkedOwner,
    linkedKeys,
  } = useJournalDetail({
    entry: meal,
    locale,
    copy,
    workspace,
    inspect: () => workspace.inspectConflicts(meal.id),
    resolveConflict: (current, conflictId, decision) =>
      workspace.resolveConflict({
        mealId: current.id,
        expectedRevision: current.revision,
        conflictId,
        decision,
      }),
    draftFromSnapshot: mealDraftFromSnapshot,
    buildRevision: buildMealRevision,
    revise: input => workspace.revise(input),
  });
  const {completeTransfer, undoLastTransfer, ...linkSearch} = useJournalLinks<
    MealExternalCandidate,
    MealExternalTransferUndoReceipt
  >({
    locale,
    copy,
    setBusy,
    setNotice,
    linkedKeys,
    find: window =>
      workspace.findLinkCandidates({
        ...window,
        nearMealStart: activeMeal().mealStart,
      }),
    undo: receipt => workspace.undoExternalEventTransfer(receipt),
  });
  const [pendingTransfer, setPendingTransfer] = useState<PendingMealTransfer>();

  const changeLifecycle = async (
    action: 'trash' | 'restore',
  ): Promise<void> => {
    const current = activeMeal();
    setBusy(action);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        action === 'trash'
          ? workspace.trash({
              mealId: current.id,
              expectedRevision: current.revision,
            })
          : workspace.restore({
              mealId: current.id,
              expectedRevision: current.revision,
            }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      if (result.error?.code === 'journal.revision_conflict') {
        await loadConflicts();
      }
      return;
    }
    setNotice({
      tone: 'success',
      message: action === 'trash' ? copy.trashed : copy.restored,
    });
  };

  const linkCandidate = async (
    candidate: MealExternalCandidate,
    purpose: CarbPurpose | SupportingTreatmentPurpose,
  ): Promise<void> => {
    const current = activeMeal();
    const id = testIdentity(candidate);
    setBusy(`link-${id}`);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        candidate.kind === 'carbohydrate'
          ? workspace.linkExternalEvent({
              mealId: current.id,
              expectedRevision: current.revision,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'reported_carbohydrate',
                purpose: purpose as CarbPurpose,
              },
            })
          : workspace.linkExternalEvent({
              mealId: current.id,
              expectedRevision: current.revision,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'supporting_treatment',
                purpose: purpose as SupportingTreatmentPurpose,
              },
            }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      if (result.error?.code === 'journal.revision_conflict') {
        await loadConflicts();
      }
      return;
    }
    setNotice({tone: 'success', message: copy.linked});
  };

  const unlink = async (
    record: MealSnapshot['externalLinks'][number]['record'],
  ) => {
    const current = activeMeal();
    const id = testIdentity({record});
    setBusy(`unlink-${id}`);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        workspace.unlinkExternalEvent({
          mealId: current.id,
          expectedRevision: current.revision,
          record,
        }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setNotice({tone: 'success', message: copy.unlinked});
  };

  const refreshLink = async (
    record: MealSnapshot['externalLinks'][number]['record'],
  ): Promise<void> => {
    const current = activeMeal();
    const id = testIdentity({record});
    setBusy(`refresh-${id}`);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        workspace.refreshExternalEvent({
          mealId: current.id,
          expectedRevision: current.revision,
          record,
        }),
      locale,
    );
    setBusy(undefined);
    setNotice(
      result.ok
        ? {tone: 'success', message: copy.refreshed}
        : {tone: 'error', message: result.message},
    );
  };

  const chooseLinkAction = (
    candidate: MealExternalCandidate,
    purpose: CarbPurpose | SupportingTreatmentPurpose,
  ): void => {
    const source = linkedOwner(candidate);
    if (source === undefined) {
      linkCandidate(candidate, purpose).catch(() => undefined);
      return;
    }
    setPendingTransfer({candidate, purpose, source});
    setNotice(undefined);
  };

  const confirmTransfer = async (): Promise<void> => {
    if (pendingTransfer === undefined) {
      return;
    }
    const destination = activeMeal();
    const source =
      workspace.getSnapshot(pendingTransfer.source.id) ??
      pendingTransfer.source;
    const {candidate, purpose} = pendingTransfer;
    const id = testIdentity(candidate);
    setBusy(`transfer-${id}`);
    const result = await runPresentedJournalAction(
      () =>
        candidate.kind === 'carbohydrate'
          ? workspace.transferExternalEvent({
              mealId: destination.id,
              expectedRevision: destination.revision,
              sourceMealId: source.id,
              sourceExpectedRevision: source.revision,
              confirmed: true,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'reported_carbohydrate',
                purpose: purpose as CarbPurpose,
              },
            })
          : workspace.transferExternalEvent({
              mealId: destination.id,
              expectedRevision: destination.revision,
              sourceMealId: source.id,
              sourceExpectedRevision: source.revision,
              confirmed: true,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'supporting_treatment',
                purpose: purpose as SupportingTreatmentPurpose,
              },
            }),
      locale,
    );
    setPendingTransfer(undefined);
    completeTransfer(result);
  };

  return (
    <View style={styles.detail} testID="meal-detail">
      <JournalDetailHeader
        kind="meal"
        locale={locale}
        busy={busy}
        notice={notice}
        onClose={onClose}
        title={meal.name ?? copy.details}
        time={formatTime(meal.mealStart)}
        undoLastTransfer={undoLastTransfer}
        conflicts={conflicts}
        resolve={resolve}
      />
      {editing ? (
        <MealEditor
          busy={busy === 'save'}
          draft={draft}
          locale={locale}
          mode="edit"
          onCancel={() => {
            setEditing(false);
            setNotice(undefined);
          }}
          onChange={setDraft}
          onSave={save}
          {...(imagesRuntime === undefined ? {} : {imagesRuntime})}
          {...(editSource.image === undefined
            ? {}
            : {existingImage: editSource.image})}
        />
      ) : (
        <>
          <View style={styles.facts}>
            {meal.image !== undefined ? (
              <View style={styles.imageBlock}>
                <Text style={[styles.label, rtl && styles.rtlText]}>
                  {copy.image}
                </Text>
                <MealImagePreview
                  image={meal.image}
                  {...(imagesRuntime === undefined
                    ? {}
                    : {runtime: imagesRuntime})}
                  testID={`meal-detail-image-${meal.id}`}
                />
              </View>
            ) : null}
            <Text style={[styles.fact, rtl && styles.rtlText]}>
              {meal.mealCarbohydrates === undefined
                ? copy.noMealCarbs
                : copy.mealCarbs(meal.mealCarbohydrates.grams)}
            </Text>
            <Text style={[styles.reportedFact, rtl && styles.rtlText]}>
              {meal.reportedCarbohydrates === undefined
                ? copy.noReportedCarbs
                : copy.reportedCarbs(
                    meal.reportedCarbohydrates.totalGrams,
                    meal.reportedCarbohydrates.componentCount,
                  )}
            </Text>
            <JournalDetailNotes locale={locale} entry={meal} />
          </View>
          {outcomeDataSource === undefined ||
          mealOutcomeSource === undefined ? null : (
            <>
              {inProgress ? (
                <MealInProgressCard
                  locale={locale}
                  windowEndLabel={formatTime(
                    meal.mealStart + MEAL_OBSERVATION_MS,
                  )}
                />
              ) : (
                <EventOutcomeCard
                  {...(comparableMeals === undefined
                    ? {}
                    : {comparableMeals: cardMeals})}
                  dataSource={mealOutcomeSource}
                  {...(outcomeExpectedSampleIntervalMs === undefined
                    ? {}
                    : {
                        expectedSampleIntervalMs:
                          outcomeExpectedSampleIntervalMs,
                      })}
                  locale={locale}
                  subject={{
                    kind: 'meal',
                    id: meal.id,
                    startedAtMs: meal.mealStart,
                  }}
                />
              )}
              {comparableMeals === undefined ? null : (
                <MealHistoryCard
                  cacheOwner={outcomeDataSource}
                  dataSource={mealOutcomeSource}
                  {...(outcomeExpectedSampleIntervalMs === undefined
                    ? {}
                    : {
                        expectedSampleIntervalMs:
                          outcomeExpectedSampleIntervalMs,
                      })}
                  key={meal.id}
                  locale={locale}
                  matchedByName={(meal.name ?? '').trim().length > 0}
                  meals={similarMeals}
                  nowMs={nowMs}
                />
              )}
            </>
          )}
          <JournalFormActions locale={locale}>
            {meal.lifecycle.kind === 'active' ? (
              <>
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.edit}
                  onPress={beginEditing}
                  testID={`meal-edit-${meal.id}`}
                  tone="primary"
                />
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.trash}
                  onPress={() => changeLifecycle('trash')}
                  testID={`meal-trash-${meal.id}`}
                  tone="danger"
                />
              </>
            ) : (
              <JournalButton
                disabled={busy !== undefined}
                label={copy.restore}
                onPress={() => changeLifecycle('restore')}
                testID={`meal-restore-${meal.id}`}
                tone="primary"
              />
            )}
          </JournalFormActions>
        </>
      )}

      <JournalLinks
        kind="meal"
        entry={meal}
        locale={locale}
        copy={copy}
        busy={busy}
        formatTime={formatTime}
        refreshLink={refreshLink}
        unlink={unlink}
        {...linkSearch}
        linkedOwner={linkedOwner}
        chooseLinkAction={chooseLinkAction}
        pendingRecordKey={pendingTransfer?.candidate.record.recordKey}
        confirmTransfer={confirmTransfer}
        cancelTransfer={() => setPendingTransfer(undefined)}
      />
    </View>
  );
};

export const presentMealFormFailure = (
  reason: MealFormFailure,
  locale: MealsLocale,
): string => COPY[locale][reason];
