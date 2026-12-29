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
  runPresentedJournalAction,
} from '../journal';
import {JournalLinks} from '../journal/JournalLinks';
import {
  JournalDetailHeader,
  JournalDetailNotes,
  journalDetailCopy,
  activityDetailStyles as styles,
} from '../journal/JournalDetail';
import {
  testIdentity,
  useJournalDetail,
  useJournalLinks,
} from '../journal/useJournalDetail';
import {ActivityEditor} from './ActivityEditor';
import {ActivityPhaseCard} from './ActivityPhaseCard';
import {SimilarSessionsCard} from './SimilarSessionsCard';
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
    findLinks: 'Find records near this activity',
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
    findLinks: 'חיפוש רשומות ליד הפעילות',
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
  const {completeTransfer, undoLastTransfer, ...linkSearch} = useJournalLinks<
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
            <>
              <ActivityPhaseCard
                activity={activity}
                dataSource={outcomeDataSource}
                {...(outcomeExpectedSampleIntervalMs === undefined
                  ? {}
                  : {
                      expectedSampleIntervalMs: outcomeExpectedSampleIntervalMs,
                    })}
                locale={locale}
                now={now}
              />
              <SimilarSessionsCard
                activities={workspace}
                beforeMs={activity.startedAt}
                category={activity.category}
                {...(activity.customName === undefined
                  ? {}
                  : {customName: activity.customName})}
                dataSource={outcomeDataSource}
                excludeId={String(activity.id)}
                {...(outcomeExpectedSampleIntervalMs === undefined
                  ? {}
                  : {
                      expectedSampleIntervalMs: outcomeExpectedSampleIntervalMs,
                    })}
                locale={locale}
                now={now}
              />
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
            </>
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

      <JournalLinks
        kind="activity"
        entry={activity}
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

export const presentActivityFormFailure = (
  reason: ActivityFormFailure,
  locale: ActivitiesLocale,
): string => COPY[locale][reason];
