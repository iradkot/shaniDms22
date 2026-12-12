import React, {useState} from 'react';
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
import type {ComparableMealFacts} from '../../modules/eventOutcomes';
import {
  JournalButton,
  JournalFormActions,
  JournalNotice,
  runPresentedJournalAction,
} from '../journal';
import {buildMealRevision, mealDraftFromSnapshot} from './formModel';
import type {MealFormFailure} from './formModel';
import {
  JournalDetailHeader,
  JournalDetailNotes,
  journalDetailCopy,
  mealDetailStyles as styles,
} from '../journal/JournalDetail';
import {
  recordIdentity,
  testIdentity,
  useJournalDetail,
  useJournalLinks,
} from '../journal/useJournalDetail';
import {MealEditor} from './MealEditor';
import type {MealsLocale} from './selectors';
import {MealImagePreview} from './MealImageField';
import {EventOutcomeCard} from '../eventOutcomes';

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
        : `Reported to Loop: ${grams} g across ${count} distinct records`,
    noReportedCarbs: 'Reported carbohydrates: no linked records',
    image: 'Meal photo',
    linksReadOnly:
      'Links are read-only. ShaniDms never edits Nightscout, and nearby records are never linked automatically.',
    findLinks: 'Find records near this meal',
    moveAs: (purpose: string) => `Move here · ${purpose}`,
    confirmMove: (source: string) =>
      `Move this read-only link from “${source}” to this meal?`,
    moved: 'Link moved between meals. Nightscout was not changed.',
    candidateCarb: (grams: number) => `${grams} g carbohydrate record`,
    purposes: {
      meal: 'Link as meal report',
      low_treatment: 'Link as low treatment',
      unknown: 'Link, purpose unknown',
      bolus: 'Link as bolus context',
      correction: 'Link as correction context',
      other: 'Link as other treatment',
    },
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
        : `דווח ללופ: ${grams} גר׳ ב־${count} רשומות נפרדות`,
    noReportedCarbs: 'פחמימות שדווחו: אין רשומות מקושרות',
    image: 'תמונת הארוחה',
    linksReadOnly:
      'הקישורים הם לקריאה בלבד. ShaniDms לא משנה את Nightscout ולעולם לא מקשר רשומות קרובות אוטומטית.',
    findLinks: 'חיפוש רשומות ליד הארוחה',
    moveAs: (purpose: string) => `העברה לכאן · ${purpose}`,
    confirmMove: (source: string) =>
      `להעביר את הקישור לקריאה בלבד מ״${source}״ לארוחה הזו?`,
    moved: 'הקישור הועבר בין הארוחות. Nightscout לא השתנה.',
    candidateCarb: (grams: number) => `רשומת פחמימות של ${grams} גר׳`,
    purposes: {
      meal: 'קישור כדיווח ארוחה',
      low_treatment: 'קישור כטיפול בהיפו',
      unknown: 'קישור ללא סיווג',
      bolus: 'קישור כבולוס תומך',
      correction: 'קישור כתיקון תומך',
      other: 'קישור כטיפול אחר',
    },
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
}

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
}: MealDetailProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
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
  const {
    availableCandidates,
    empty,
    findCandidates,
    candidateError,
    completeTransfer,
    undoLastTransfer,
  } = useJournalLinks<MealExternalCandidate, MealExternalTransferUndoReceipt>({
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
          {outcomeDataSource === undefined ? null : (
            <EventOutcomeCard
              {...(comparableMeals === undefined ? {} : {comparableMeals})}
              dataSource={outcomeDataSource}
              {...(outcomeExpectedSampleIntervalMs === undefined
                ? {}
                : {
                    expectedSampleIntervalMs: outcomeExpectedSampleIntervalMs,
                  })}
              locale={locale}
              subject={{
                kind: 'meal',
                id: meal.id,
                startedAtMs: meal.mealStart,
              }}
            />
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

      <View style={styles.linksSection}>
        <Text
          accessibilityRole="header"
          style={[styles.sectionTitle, rtl && styles.rtlText]}>
          {copy.linksTitle}
        </Text>
        <Text style={[styles.body, rtl && styles.rtlText]}>
          {copy.linksReadOnly}
        </Text>
        {meal.externalLinks.map(link => {
          const id = testIdentity(link);
          const snapshot =
            link.external.kind === 'available'
              ? link.external.snapshot
              : link.external.lastKnown;
          const label =
            link.role.kind === 'reported_carbohydrate'
              ? copy.candidateCarb(
                  snapshot?.kind === 'carbohydrate'
                    ? snapshot.carbohydratesGrams
                    : 0,
                )
              : copy.candidateTreatment(
                  snapshot?.kind === 'treatment'
                    ? snapshot.insulinUnits
                    : undefined,
                );
          return (
            <View
              key={link.record.recordKey}
              style={[styles.linkItem, rtl && styles.rowReverse]}>
              <View style={styles.linkText}>
                <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                  {label}
                </Text>
                <Text style={[styles.meta, rtl && styles.rtlText]}>
                  {recordIdentity(link.record)}
                  {link.external.kind === 'unavailable'
                    ? ` · ${copy.unavailable}`
                    : ''}
                </Text>
              </View>
              <JournalFormActions locale={locale}>
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.refresh}
                  onPress={() => refreshLink(link.record)}
                  testID={`meal-refresh-${id}`}
                  tone="secondary"
                />
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.unlink}
                  onPress={() => unlink(link.record)}
                  testID={`meal-unlink-${id}`}
                  tone="quiet"
                />
              </JournalFormActions>
            </View>
          );
        })}
        {candidateError ? (
          <JournalNotice locale={locale} message={candidateError} />
        ) : null}
        <JournalButton
          disabled={busy !== undefined || meal.lifecycle.kind === 'trashed'}
          label={busy === 'find' ? copy.findingLinks : copy.findLinks}
          onPress={findCandidates}
          testID={`meal-find-links-${meal.id}`}
        />
        {empty ? (
          <Text style={[styles.meta, rtl && styles.rtlText]}>
            {copy.noCandidates}
          </Text>
        ) : null}
        {availableCandidates?.map(candidate => {
          const id = testIdentity(candidate);
          const owner = linkedOwner(candidate);
          const transferPending =
            pendingTransfer?.candidate.record.recordKey ===
            candidate.record.recordKey;
          return (
            <View key={candidate.record.recordKey} style={styles.candidate}>
              <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                {candidate.kind === 'carbohydrate'
                  ? copy.candidateCarb(candidate.snapshot.carbohydratesGrams)
                  : copy.candidateTreatment(candidate.snapshot.insulinUnits)}
              </Text>
              <Text style={[styles.meta, rtl && styles.rtlText]}>
                {formatTime(
                  candidate.kind === 'carbohydrate'
                    ? candidate.snapshot.externalCarbTime
                    : candidate.snapshot.treatmentTime,
                )}{' '}
                · {candidate.reason}
              </Text>
              <JournalFormActions locale={locale}>
                {candidate.kind === 'carbohydrate' ? (
                  <>
                    {(['meal', 'low_treatment', 'unknown'] as const).map(
                      purpose => (
                        <JournalButton
                          disabled={busy !== undefined}
                          key={purpose}
                          label={
                            owner === undefined
                              ? copy.purposes[purpose]
                              : copy.moveAs(copy.purposes[purpose])
                          }
                          onPress={() => chooseLinkAction(candidate, purpose)}
                          testID={`meal-link-${id}-${
                            purpose === 'low_treatment' ? 'low' : purpose
                          }`}
                          tone={purpose === 'meal' ? 'primary' : 'secondary'}
                        />
                      ),
                    )}
                  </>
                ) : (
                  <>
                    {(['bolus', 'correction', 'other'] as const).map(
                      purpose => (
                        <JournalButton
                          disabled={busy !== undefined}
                          key={purpose}
                          label={
                            owner === undefined
                              ? copy.purposes[purpose]
                              : copy.moveAs(copy.purposes[purpose])
                          }
                          onPress={() => chooseLinkAction(candidate, purpose)}
                          testID={`meal-link-${id}-${purpose}`}
                        />
                      ),
                    )}
                  </>
                )}
              </JournalFormActions>
              {transferPending && owner !== undefined ? (
                <View
                  style={styles.transferConfirmation}
                  testID={`meal-transfer-confirmation-${id}`}>
                  <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                    {copy.confirmMove(owner.name ?? copy.details)}
                  </Text>
                  <JournalFormActions locale={locale}>
                    <JournalButton
                      disabled={busy !== undefined}
                      label={copy.confirm}
                      onPress={confirmTransfer}
                      testID={`meal-transfer-confirm-${id}`}
                      tone="primary"
                    />
                    <JournalButton
                      disabled={busy !== undefined}
                      label={copy.cancel}
                      onPress={() => setPendingTransfer(undefined)}
                      testID={`meal-transfer-cancel-${id}`}
                      tone="quiet"
                    />
                  </JournalFormActions>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
};

export const presentMealFormFailure = (
  reason: MealFormFailure,
  locale: MealsLocale,
): string => COPY[locale][reason];
