import React, {useState} from 'react';
import {Text, View} from 'react-native';
import type {
  ActivitiesWorkspace,
  ActivityExternalCandidate,
  ActivityExternalTransferUndoReceipt,
  ActivitySnapshot,
  SupportingTreatmentPurpose,
} from '../../modules/journal';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import {
  JournalButton,
  JournalFormActions,
  JournalNotice,
  runPresentedJournalAction,
} from '../journal';
import {
  JournalDetailHeader,
  JournalDetailNotes,
  journalDetailCopy,
  activityDetailStyles as styles,
} from '../journal/JournalDetail';
import {
  recordIdentity,
  testIdentity,
  useJournalDetail,
  useJournalLinks,
} from '../journal/useJournalDetail';
import {ActivityEditor} from './ActivityEditor';
import {EventOutcomeCard} from '../eventOutcomes';
import {activityDraftFromSnapshot, buildActivityRevision} from './formModel';
import type {ActivityFormFailure} from './formModel';
import {selectActivityCard} from './selectors';
import type {ActivitiesLocale} from './selectors';

const COPY = {
  en: {
    ...journalDetailCopy.en,
    details: 'Activity details',
    finish: 'Finish now',
    finishing: 'Finishing…',
    saved: 'Activity saved on this device.',
    finished: 'Activity finished.',
    trashed: 'Activity moved to Trash. It can be restored for 30 days.',
    restored: 'Activity restored.',
    ongoing: 'In progress',
    completed: 'Completed',
    duration: (minutes: number) => `${minutes} minutes`,
    intensity: 'Intensity',
    noIntensity: 'Not recorded',
    linksReadOnly:
      'Links are read-only and explicit. ShaniDms never edits Nightscout or links by proximity alone.',
    findLinks: 'Find records near this activity',
    candidateActivity: 'Activity record',
    linkActivity: 'Link activity record',
    linkBolus: 'Link as bolus context',
    linkCorrection: 'Link as correction context',
    linkOther: 'Link as other treatment',
    moveAs: (label: string) => `Move here · ${label}`,
    confirmMove: (source: string) =>
      `Move this read-only link from “${source}” to this activity?`,
    moved: 'Link moved between activities. Nightscout was not changed.',
    invalid_start: 'Use a valid start in YYYY-MM-DD HH:mm format.',
    invalid_end: 'Use a valid end in YYYY-MM-DD HH:mm format.',
    time_order: 'The activity cannot end before it starts.',
    custom_name_required: 'Add a name for the Other activity type.',
  },
  he: {
    ...journalDetailCopy.he,
    details: 'פרטי הפעילות',
    finish: 'סיום עכשיו',
    finishing: 'מסיים…',
    saved: 'הפעילות נשמרה במכשיר.',
    finished: 'הפעילות הסתיימה.',
    trashed: 'הפעילות הועברה לסל המחזור. אפשר לשחזר אותה במשך 30 יום.',
    restored: 'הפעילות שוחזרה.',
    ongoing: 'בתהליך',
    completed: 'הסתיימה',
    duration: (minutes: number) => `${minutes} דקות`,
    intensity: 'עצימות',
    noIntensity: 'לא נרשמה',
    linksReadOnly:
      'הקישורים הם לקריאה בלבד ונוצרים רק בפעולה מפורשת. ShaniDms לא משנה את Nightscout ולא מקשר לפי קרבה בלבד.',
    findLinks: 'חיפוש רשומות ליד הפעילות',
    candidateActivity: 'רשומת פעילות',
    linkActivity: 'קישור רשומת הפעילות',
    linkBolus: 'קישור כבולוס תומך',
    linkCorrection: 'קישור כתיקון תומך',
    linkOther: 'קישור כטיפול אחר',
    moveAs: (label: string) => `העברה לכאן · ${label}`,
    confirmMove: (source: string) =>
      `להעביר את הקישור לקריאה בלבד מ״${source}״ לפעילות הזו?`,
    moved: 'הקישור הועבר בין הפעילויות. Nightscout לא השתנה.',
    invalid_start: 'צריך שעת התחלה תקינה בפורמט YYYY-MM-DD HH:mm.',
    invalid_end: 'צריך שעת סיום תקינה בפורמט YYYY-MM-DD HH:mm.',
    time_order: 'הפעילות לא יכולה להסתיים לפני שהתחילה.',
    custom_name_required: 'צריך לתת שם לפעילות מסוג אחר.',
  },
} as const;

type PendingActivityTransfer = {
  readonly candidate: ActivityExternalCandidate;
  readonly purpose?: SupportingTreatmentPurpose;
  readonly source: ActivitySnapshot;
};

const intensityLabel = (
  intensity: ActivitySnapshot['intensity'],
  locale: ActivitiesLocale,
): string => {
  if (intensity === undefined) {
    return COPY[locale].noIntensity;
  }
  const labels =
    locale === 'he'
      ? {
          very_low: 'קלילה מאוד',
          low: 'קלילה',
          medium: 'בינונית',
          high: 'גבוהה',
          very_high: 'גבוהה מאוד',
        }
      : {
          very_low: 'Very light',
          low: 'Light',
          medium: 'Medium',
          high: 'High',
          very_high: 'Very high',
        };
  return labels[intensity];
};

export interface ActivityDetailProps {
  readonly activity: ActivitySnapshot;
  readonly workspace: ActivitiesWorkspace;
  readonly locale: ActivitiesLocale;
  readonly formatTime: (timestamp: number) => string;
  readonly now: () => number;
  readonly onClose: () => void;
  readonly outcomeDataSource?: DayGraphDataSource;
  readonly outcomeExpectedSampleIntervalMs?: number;
}

export const ActivityDetail = ({
  activity,
  workspace,
  locale,
  formatTime,
  now,
  onClose,
  outcomeDataSource,
  outcomeExpectedSampleIntervalMs,
}: ActivityDetailProps) => {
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
    currentEntry: currentActivity,
    beginEditing,
    save,
    resolve,
    conflicts,
    linkedOwner,
    linkedKeys,
  } = useJournalDetail({
    entry: activity,
    locale,
    copy,
    workspace,
    inspect: () => workspace.inspectConflicts(activity.id),
    resolveConflict: (current, conflictId, decision) =>
      workspace.resolveConflict({
        activityId: current.id,
        expectedRevision: current.revision,
        conflictId,
        decision,
      }),
    draftFromSnapshot: activityDraftFromSnapshot,
    buildRevision: buildActivityRevision,
    revise: input => workspace.revise(input),
  });
  const {
    availableCandidates,
    empty,
    findCandidates,
    candidateError,
    completeTransfer,
    undoLastTransfer,
  } = useJournalLinks<
    ActivityExternalCandidate,
    ActivityExternalTransferUndoReceipt
  >({
    locale,
    copy,
    setBusy,
    setNotice,
    linkedKeys,
    find: window =>
      workspace.findLinkCandidates({
        ...window,
        nearStartedAt: currentActivity().startedAt,
      }),
    undo: receipt => workspace.undoExternalEventTransfer(receipt),
  });
  const [pendingTransfer, setPendingTransfer] =
    useState<PendingActivityTransfer>();

  const finish = async (): Promise<void> => {
    const current = currentActivity();
    setBusy('finish');
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        workspace.finish({
          activityId: current.id,
          expectedRevision: current.revision,
          endedAt: Math.max(now(), current.startedAt),
        }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setNotice({tone: 'success', message: copy.finished});
  };

  const changeLifecycle = async (
    action: 'trash' | 'restore',
  ): Promise<void> => {
    const current = currentActivity();
    setBusy(action);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        action === 'trash'
          ? workspace.trash({
              activityId: current.id,
              expectedRevision: current.revision,
            })
          : workspace.restore({
              activityId: current.id,
              expectedRevision: current.revision,
            }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setNotice({
      tone: 'success',
      message: action === 'trash' ? copy.trashed : copy.restored,
    });
  };

  const linkCandidate = async (
    candidate: ActivityExternalCandidate,
    purpose?: SupportingTreatmentPurpose,
  ): Promise<void> => {
    const current = currentActivity();
    setBusy(`link-${testIdentity(candidate)}`);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        candidate.kind === 'activity'
          ? workspace.linkExternalEvent({
              activityId: current.id,
              expectedRevision: current.revision,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {kind: 'activity'},
            })
          : workspace.linkExternalEvent({
              activityId: current.id,
              expectedRevision: current.revision,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'supporting_treatment',
                purpose: purpose ?? 'other',
              },
            }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setNotice({tone: 'success', message: copy.linked});
  };

  const unlink = async (
    record: ActivitySnapshot['externalLinks'][number]['record'],
  ): Promise<void> => {
    const current = currentActivity();
    const id = testIdentity({record});
    setBusy(`unlink-${id}`);
    const result = await runPresentedJournalAction(
      () =>
        workspace.unlinkExternalEvent({
          activityId: current.id,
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
    record: ActivitySnapshot['externalLinks'][number]['record'],
  ): Promise<void> => {
    const current = currentActivity();
    const id = testIdentity({record});
    setBusy(`refresh-${id}`);
    setNotice(undefined);
    const result = await runPresentedJournalAction(
      () =>
        workspace.refreshExternalEvent({
          activityId: current.id,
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
    candidate: ActivityExternalCandidate,
    purpose?: SupportingTreatmentPurpose,
  ): void => {
    const source = linkedOwner(candidate);
    if (source === undefined) {
      linkCandidate(candidate, purpose).catch(() => undefined);
      return;
    }
    setPendingTransfer({
      candidate,
      source,
      ...(purpose === undefined ? {} : {purpose}),
    });
    setNotice(undefined);
  };

  const confirmTransfer = async (): Promise<void> => {
    if (pendingTransfer === undefined) {
      return;
    }
    const destination = currentActivity();
    const source =
      workspace.getSnapshot(pendingTransfer.source.id) ??
      pendingTransfer.source;
    const {candidate} = pendingTransfer;
    const id = testIdentity(candidate);
    setBusy(`transfer-${id}`);
    const result = await runPresentedJournalAction(
      () =>
        candidate.kind === 'activity'
          ? workspace.transferExternalEvent({
              activityId: destination.id,
              expectedRevision: destination.revision,
              sourceActivityId: source.id,
              sourceExpectedRevision: source.revision,
              confirmed: true,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {kind: 'activity'},
            })
          : workspace.transferExternalEvent({
              activityId: destination.id,
              expectedRevision: destination.revision,
              sourceActivityId: source.id,
              sourceExpectedRevision: source.revision,
              confirmed: true,
              record: candidate.record,
              snapshot: candidate.snapshot,
              role: {
                kind: 'supporting_treatment',
                purpose: pendingTransfer.purpose ?? 'other',
              },
            }),
      locale,
    );
    setPendingTransfer(undefined);
    completeTransfer(result);
  };

  const minutes = Math.max(
    0,
    Math.round(
      ((activity.endedAt ?? Math.max(now(), activity.startedAt)) -
        activity.startedAt) /
        60_000,
    ),
  );
  const activityTitle = selectActivityCard(
    activity,
    locale,
    formatTime,
    now(),
  ).title;

  return (
    <View style={styles.detail} testID="activity-detail">
      <JournalDetailHeader
        kind="activity"
        locale={locale}
        busy={busy}
        notice={notice}
        onClose={onClose}
        title={activityTitle}
        time={
          formatTime(activity.startedAt) +
          ' · ' +
          (activity.endedAt === undefined ? copy.ongoing : copy.completed)
        }
        undoLastTransfer={undoLastTransfer}
        conflicts={conflicts}
        resolve={resolve}
      />
      {editing ? (
        <ActivityEditor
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
        />
      ) : (
        <>
          <View style={styles.facts}>
            <Text style={[styles.fact, rtl && styles.rtlText]}>
              {copy.duration(minutes)}
            </Text>
            <Text style={[styles.body, rtl && styles.rtlText]}>
              {copy.intensity}: {intensityLabel(activity.intensity, locale)}
            </Text>
            <JournalDetailNotes locale={locale} entry={activity} />
          </View>
          {outcomeDataSource === undefined ? null : (
            <EventOutcomeCard
              dataSource={outcomeDataSource}
              {...(outcomeExpectedSampleIntervalMs === undefined
                ? {}
                : {
                    expectedSampleIntervalMs: outcomeExpectedSampleIntervalMs,
                  })}
              locale={locale}
              subject={{
                kind: 'activity',
                id: activity.id,
                startedAtMs: activity.startedAt,
                ...(activity.endedAt === undefined
                  ? {}
                  : {endedAtMs: activity.endedAt}),
              }}
            />
          )}
          <JournalFormActions locale={locale}>
            {activity.lifecycle.kind === 'active' ? (
              <>
                {activity.endedAt === undefined ? (
                  <JournalButton
                    disabled={busy !== undefined}
                    label={busy === 'finish' ? copy.finishing : copy.finish}
                    onPress={finish}
                    testID={`activity-finish-${activity.id}`}
                    tone="primary"
                  />
                ) : null}
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.edit}
                  onPress={beginEditing}
                  testID={`activity-edit-${activity.id}`}
                />
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.trash}
                  onPress={() => changeLifecycle('trash')}
                  testID={`activity-trash-${activity.id}`}
                  tone="danger"
                />
              </>
            ) : (
              <JournalButton
                disabled={busy !== undefined}
                label={copy.restore}
                onPress={() => changeLifecycle('restore')}
                testID={`activity-restore-${activity.id}`}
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
        {activity.externalLinks.map(link => {
          const id = testIdentity(link);
          const snapshot =
            link.external.kind === 'available'
              ? link.external.snapshot
              : link.external.lastKnown;
          return (
            <View
              key={link.record.recordKey}
              style={[styles.linkItem, rtl && styles.rowReverse]}>
              <View style={styles.linkText}>
                <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                  {link.role.kind === 'activity'
                    ? copy.candidateActivity
                    : copy.candidateTreatment(
                        snapshot?.kind === 'treatment'
                          ? snapshot.insulinUnits
                          : undefined,
                      )}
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
                  testID={`activity-refresh-${id}`}
                  tone="secondary"
                />
                <JournalButton
                  disabled={busy !== undefined}
                  label={copy.unlink}
                  onPress={() => unlink(link.record)}
                  testID={`activity-unlink-${id}`}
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
          disabled={busy !== undefined || activity.lifecycle.kind === 'trashed'}
          label={busy === 'find' ? copy.findingLinks : copy.findLinks}
          onPress={findCandidates}
          testID={`activity-find-links-${activity.id}`}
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
          const eventTime =
            candidate.kind === 'activity'
              ? candidate.snapshot.startedAt
              : candidate.snapshot.treatmentTime;
          return (
            <View key={candidate.record.recordKey} style={styles.candidate}>
              <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                {candidate.kind === 'activity'
                  ? copy.candidateActivity
                  : copy.candidateTreatment(candidate.snapshot.insulinUnits)}
              </Text>
              <Text style={[styles.meta, rtl && styles.rtlText]}>
                {formatTime(eventTime)} · {candidate.reason}
              </Text>
              <JournalFormActions locale={locale}>
                {candidate.kind === 'activity' ? (
                  <JournalButton
                    disabled={busy !== undefined}
                    label={
                      owner === undefined
                        ? copy.linkActivity
                        : copy.moveAs(copy.linkActivity)
                    }
                    onPress={() => chooseLinkAction(candidate)}
                    testID={`activity-link-${id}`}
                    tone="primary"
                  />
                ) : (
                  <>
                    {(['bolus', 'correction', 'other'] as const).map(
                      purpose => (
                        <JournalButton
                          disabled={busy !== undefined}
                          key={purpose}
                          label={
                            owner === undefined
                              ? purpose === 'bolus'
                                ? copy.linkBolus
                                : purpose === 'correction'
                                ? copy.linkCorrection
                                : copy.linkOther
                              : copy.moveAs(
                                  purpose === 'bolus'
                                    ? copy.linkBolus
                                    : purpose === 'correction'
                                    ? copy.linkCorrection
                                    : copy.linkOther,
                                )
                          }
                          onPress={() => chooseLinkAction(candidate, purpose)}
                          testID={`activity-link-${id}-${purpose}`}
                        />
                      ),
                    )}
                  </>
                )}
              </JournalFormActions>
              {transferPending && owner !== undefined ? (
                <View
                  style={styles.transferConfirmation}
                  testID={`activity-transfer-confirmation-${id}`}>
                  <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                    {copy.confirmMove(
                      owner.customName ?? copy.candidateActivity,
                    )}
                  </Text>
                  <JournalFormActions locale={locale}>
                    <JournalButton
                      disabled={busy !== undefined}
                      label={copy.confirm}
                      onPress={confirmTransfer}
                      testID={`activity-transfer-confirm-${id}`}
                      tone="primary"
                    />
                    <JournalButton
                      disabled={busy !== undefined}
                      label={copy.cancel}
                      onPress={() => setPendingTransfer(undefined)}
                      testID={`activity-transfer-cancel-${id}`}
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

export const presentActivityFormFailure = (
  reason: ActivityFormFailure,
  locale: ActivitiesLocale,
): string => COPY[locale][reason];
