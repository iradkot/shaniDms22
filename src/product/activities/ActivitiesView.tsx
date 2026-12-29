import React, {useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {ActivitiesWorkspace, ActivityEntryId} from '../../modules/journal';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import {
  JournalButton,
  JournalFormActions,
  JournalCardHeader,
  JournalCardMetadata,
  JournalScreen,
  journalStyles,
  JournalList,
  JournalNotice,
  useJournalList,
  runPresentedJournalAction,
} from '../journal';
import {useRefreshingNow} from '../time';
import {ActivityDetail, presentActivityFormFailure} from './ActivityDetail';
import {ActivityEditor} from './ActivityEditor';
import {BeforeActivityStrip} from './BeforeActivityStrip';
import {buildActivityCapture, emptyActivityDraft} from './formModel';
import type {ActivityDraft} from './formModel';
import type {ActivitiesLocale, ActivityCardViewModel} from './selectors';
import {selectActivityCards} from './selectors';

const COPY = {
  en: {
    title: 'Activity',
    subtitle:
      'Record activity locally, including ongoing sessions, then add explicit read-only context.',
    add: 'Add activity',
    active: 'Activities',
    empty: 'No activities yet. You can start one without a connection.',
    open: 'Open details',
    finish: 'Finish now',
    finishing: 'Finishing…',
    saved: 'Activity saved locally. Sync can happen later.',
    finished: 'Activity finished.',
    createTitle: 'New activity',
    concurrentTitle: 'More than one activity is in progress',
    concurrentHelp:
      'This can happen when devices were offline. Choose the activity that should remain ongoing; the others will end now.',
    keep: (title: string) => `Keep ${title} ongoing`,
    resolved: 'Ongoing activities resolved.',
  },
  he: {
    title: 'פעילות',
    subtitle:
      'רושמים פעילות מקומית, גם כשהיא עדיין בתהליך, ואז מוסיפים הקשר מפורש לקריאה בלבד.',
    add: 'הוספת פעילות',
    active: 'פעילויות',
    empty: 'עדיין אין פעילויות. אפשר להתחיל גם ללא חיבור.',
    open: 'פתיחת פרטים',
    finish: 'סיום עכשיו',
    finishing: 'מסיים…',
    saved: 'הפעילות נשמרה מקומית. הסנכרון יכול להתבצע אחר כך.',
    finished: 'הפעילות הסתיימה.',
    createTitle: 'פעילות חדשה',
    concurrentTitle: 'יש יותר מפעילות אחת בתהליך',
    concurrentHelp:
      'זה יכול לקרות כשמכשירים היו ללא חיבור. בוחרים איזו פעילות תישאר בתהליך, והאחרות יסתיימו עכשיו.',
    keep: (title: string) => `להשאיר את ${title} בתהליך`,
    resolved: 'הפעילויות שבתהליך הוסדרו.',
  },
} as const;

export interface ActivitiesViewProps {
  readonly workspace: ActivitiesWorkspace;
  readonly locale: ActivitiesLocale;
  readonly now?: () => number;
  readonly formatTime?: (timestamp: number) => string;
  /** Transient journal-entry navigation focus; never persisted by this Module. */
  readonly focusedActivityId?: ActivityEntryId;
  readonly onOpenActivity?: (activityId: ActivityEntryId) => void;
  readonly outcomeDataSource?: DayGraphDataSource;
  readonly outcomeExpectedSampleIntervalMs?: number;
}

const ActivityCard = ({
  model,
  locale,
  openLabel,
  finishLabel,
  finishingLabel,
  finishing,
  onOpen,
  onFinish,
}: {
  readonly model: ActivityCardViewModel;
  readonly locale: ActivitiesLocale;
  readonly openLabel: string;
  readonly finishLabel: string;
  readonly finishingLabel: string;
  readonly finishing: boolean;
  readonly onOpen: () => void;
  readonly onFinish: () => void;
}) => {
  const rtl = locale === 'he';
  return (
    <View style={styles.card} testID={`activity-card-${model.id}`}>
      <JournalCardHeader model={model} locale={locale} />
      {model.durationLabel ? (
        <Text style={[journalStyles.fact, rtl && journalStyles.rtlText]}>
          {model.durationLabel}
        </Text>
      ) : null}
      {model.intensityLabel ? (
        <Text
          style={[
            journalStyles.activitySecondary,
            rtl && journalStyles.rtlText,
          ]}>
          {model.intensityLabel}
        </Text>
      ) : null}
      <JournalCardMetadata model={model} locale={locale} />
      <JournalFormActions locale={locale}>
        {model.ongoing ? (
          <JournalButton
            disabled={finishing}
            label={finishing ? finishingLabel : finishLabel}
            onPress={onFinish}
            testID={`activity-finish-card-${model.id}`}
            tone="primary"
          />
        ) : null}
        <JournalButton
          label={openLabel}
          onPress={onOpen}
          testID={`activity-open-${model.id}`}
          tone="quiet"
        />
      </JournalFormActions>
    </View>
  );
};

export const ActivitiesView = ({
  workspace,
  locale,
  now = Date.now,
  formatTime,
  focusedActivityId,
  onOpenActivity,
  outcomeDataSource,
  outcomeExpectedSampleIntervalMs,
}: ActivitiesViewProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {
    controls,
    page,
    visible: visibleActivities,
    formatter,
    selectedId,
    selected,
    setSelectedId,
    creating,
    setCreating,
    notice,
    setNotice,
  } = useJournalList(workspace, locale, focusedActivityId, formatTime);
  const ongoing = useMemo(
    () =>
      page.items.filter(
        activity =>
          activity.lifecycle.kind === 'active' &&
          activity.endedAt === undefined,
      ),
    [page.items],
  );
  const displayNow = useRefreshingNow({active: ongoing.length > 0, now});
  const cards = useMemo(
    () => selectActivityCards(visibleActivities, locale, formatter, displayNow),
    [displayNow, formatter, locale, visibleActivities],
  );
  const [draft, setDraft] = useState<ActivityDraft>(() =>
    emptyActivityDraft(now()),
  );
  const [busy, setBusy] = useState<string | undefined>();

  const openCreate = (): void => {
    setDraft(emptyActivityDraft(now()));
    setNotice(undefined);
    setCreating(true);
  };

  const save = async (): Promise<void> => {
    const built = buildActivityCapture(draft);
    if (!built.ok) {
      setNotice({
        tone: 'error',
        message: presentActivityFormFailure(built.reason, locale),
      });
      return;
    }
    setBusy('save');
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
      setCreating(false);
      controls.setShowTrash(false);
      setSelectedId(result.value.id);
      setNotice({tone: 'success', message: copy.saved});
    } finally {
      setBusy(undefined);
    }
  };

  const finish = async (model: ActivityCardViewModel): Promise<void> => {
    setBusy(`finish-${model.id}`);
    setNotice(undefined);
    const current = workspace.getSnapshot(model.id) ?? model.source;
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

  const resolveOngoing = async (
    keepOngoing: ActivityEntryId,
  ): Promise<void> => {
    const others = ongoing.filter(activity => activity.id !== keepOngoing);
    setBusy('resolve-ongoing');
    const result = await runPresentedJournalAction(
      () =>
        workspace.resolveOngoingActivities({
          keepOngoing,
          finish: others.map(activity => ({
            activityId: activity.id,
            expectedRevision: activity.revision,
            endedAt: Math.max(now(), activity.startedAt),
          })),
        }),
      locale,
    );
    setBusy(undefined);
    if (!result.ok) {
      setNotice({tone: 'error', message: result.message});
      return;
    }
    setNotice({tone: 'success', message: copy.resolved});
  };

  const openActivity = (activityId: ActivityEntryId): void => {
    setSelectedId(activityId);
    setCreating(false);
    setNotice(undefined);
    onOpenActivity?.(activityId);
  };

  return (
    <JournalScreen
      kind="activity"
      locale={locale}
      copy={copy}
      notice={notice}
      onAdd={openCreate}>
      {ongoing.length > 1 ? (
        <View style={styles.concurrent} testID="activity-ongoing-conflict">
          <Text
            accessibilityRole="header"
            style={[styles.concurrentTitle, rtl && journalStyles.rtlText]}>
            {copy.concurrentTitle}
          </Text>
          <Text style={[styles.concurrentBody, rtl && journalStyles.rtlText]}>
            {copy.concurrentHelp}
          </Text>
          <JournalFormActions locale={locale}>
            {ongoing.map(activity => {
              const title =
                selectActivityCards(
                  [activity],
                  locale,
                  formatter,
                  displayNow,
                )[0]?.title ?? activity.id;
              return (
                <JournalButton
                  disabled={busy !== undefined}
                  key={activity.id}
                  label={copy.keep(title)}
                  onPress={() => resolveOngoing(activity.id)}
                  testID={`activity-keep-ongoing-${activity.id}`}
                />
              );
            })}
          </JournalFormActions>
        </View>
      ) : null}

      {creating ? (
        <View style={styles.editorCard}>
          <Text
            accessibilityRole="header"
            style={[journalStyles.editorTitle, rtl && journalStyles.rtlText]}>
            {copy.createTitle}
          </Text>
          {outcomeDataSource !== undefined && draft.ongoing ? (
            <BeforeActivityStrip
              activities={workspace}
              category={draft.category}
              customName={draft.customName}
              dataSource={outcomeDataSource}
              {...(outcomeExpectedSampleIntervalMs === undefined
                ? {}
                : {
                    expectedSampleIntervalMs: outcomeExpectedSampleIntervalMs,
                  })}
              locale={locale}
              now={now}
            />
          ) : null}
          <ActivityEditor
            busy={busy === 'save'}
            draft={draft}
            locale={locale}
            mode="create"
            onCancel={() => {
              setCreating(false);
              setNotice(undefined);
            }}
            onChange={setDraft}
            onSave={save}
          />
        </View>
      ) : null}

      {selected ? (
        <ActivityDetail
          activity={selected}
          formatTime={formatter}
          locale={locale}
          now={now}
          onClose={() => setSelectedId(undefined)}
          workspace={workspace}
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
              ? 'הפעילות המבוקשת כבר אינה זמינה.'
              : 'The requested activity is no longer available.'
          }
          testID="activity-focus-not-found"
        />
      ) : null}

      <JournalList
        cards={cards}
        controls={controls}
        locale={locale}
        copy={copy}
        testID="activities"
        renderCard={card => (
          <ActivityCard
            finishLabel={copy.finish}
            finishing={busy === `finish-${card.id}`}
            finishingLabel={copy.finishing}
            locale={locale}
            model={card}
            onFinish={() => finish(card)}
            onOpen={() => openActivity(card.id)}
            openLabel={copy.open}
          />
        )}
      />
    </JournalScreen>
  );
};

const styles = StyleSheet.create({
  concurrent: {
    backgroundColor: '#FFF3E1',
    borderColor: '#E6B35A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
  },
  concurrentTitle: {color: '#633C00', fontSize: 17, fontWeight: '800'},
  concurrentBody: {
    color: '#6A512D',
    fontSize: 14,
    lineHeight: 21,
    marginVertical: 6,
  },
  editorCard: {...journalStyles.editorCard, borderColor: '#D6E5DF'},
  card: {...journalStyles.card, minHeight: 205},
});
