import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import {
  ACTIVITY_LATE_PHASE_END_MS,
  type ActivityPhase,
  type ActivityPhaseOutcome,
} from '../../modules/eventOutcomes';
import type {ActivitySnapshot} from '../../modules/journal';
import {
  activityPhaseSubject,
  loadActivityPhaseOutcome,
} from '../eventOutcomes/activityPhaseRuntime';
import {PHASE_KEYS, PHASE_LABELS, formatClock, signed} from './phaseCopy';
import type {ActivitiesLocale} from './selectors';

const REFRESH_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const COPY = {
  en: {
    title: 'Lowest glucose, phase by phase',
    loading: 'Loading glucose…',
    error: 'Glucose could not be loaded. The activity is safe.',
    soFar: 'During, so far',
    start: 'At start',
    unknown: 'unknown',
    iob: 'IOB at start',
    lowest: 'lowest',
    at: (time: string) => `at ${time}`,
    below70: (minutes: number) => `${minutes} min below 70`,
    below54: (minutes: number) => `${minutes} min below 54`,
    noneBelow: 'None below 70',
    change: (value: string) => `${value} by the end`,
    changeSoFar: (value: string) => `${value} so far`,
    noBaseline: 'No reading before start',
    unavailable: 'Not enough data',
    coverage: (percent: number) => `${percent}% of readings`,
    notYet: 'Not available yet',
    readyAt: (time: string) => `Ready at ${time}`,
    ongoing: 'The later windows open once the activity is finished.',
    note: 'mg/dL. Change is compared with the median of the 30 minutes before start. Observed, not proven to be caused by the activity.',
  },
  he: {
    title: 'הסוכר הנמוך ביותר בכל שלב',
    loading: 'טוען נתוני סוכר…',
    error: 'לא הצלחנו לטעון את נתוני הסוכר. הפעילות נשארה שמורה.',
    soFar: 'בזמן הפעילות, עד עכשיו',
    start: 'בהתחלה',
    unknown: 'לא ידוע',
    iob: 'אינסולין פעיל בהתחלה',
    lowest: 'הנמוך ביותר',
    at: (time: string) => `ב־${time}`,
    below70: (minutes: number) => `${minutes} דק׳ מתחת ל־70`,
    below54: (minutes: number) => `${minutes} דק׳ מתחת ל־54`,
    noneBelow: 'לא ירד מתחת ל־70',
    change: (value: string) => `${value} בסוף השלב`,
    changeSoFar: (value: string) => `${value} עד עכשיו`,
    noBaseline: 'אין מדידה לפני ההתחלה',
    unavailable: 'אין מספיק נתונים',
    coverage: (percent: number) => `${percent}% מהמדידות`,
    notYet: 'עדיין לא זמין',
    readyAt: (time: string) => `יהיה זמין ב־${time}`,
    ongoing: 'השלבים הבאים ייפתחו אחרי סיום הפעילות.',
    note: 'מ״ג/ד״ל. השינוי הוא ביחס לחציון של 30 הדקות שלפני ההתחלה. זה מה שנצפה, ולא הוכחה שהפעילות גרמה לכך.',
  },
} as const;

type State =
  | {readonly status: 'loading'}
  | {readonly status: 'error'}
  | {readonly status: 'ready'; readonly outcome: ActivityPhaseOutcome};

const PhaseColumn = ({
  phase,
  label,
  locale,
  ongoing,
}: {
  readonly phase: ActivityPhase;
  readonly label: string;
  readonly locale: ActivitiesLocale;
  readonly ongoing: boolean;
}) => {
  const copy = COPY[locale];
  const align = locale === 'he' && styles.rtlText;
  const low = phase.status === 'available' && phase.lowestMgDl < 70;
  return (
    <View
      style={[styles.column, ongoing && styles.columnWide]}
      testID={`activity-phase-${phase.key}`}>
      <View
        style={[
          styles.segment,
          phase.status !== 'available'
            ? styles.segmentEmpty
            : low
              ? styles.segmentLow
              : styles.segmentClear,
        ]}
      />
      <Text style={[styles.phaseLabel, align]}>{label}</Text>
      {phase.status === 'available' ? (
        <>
          <Text
            style={[styles.lowest, low && styles.lowText, align]}
            testID={`activity-phase-${phase.key}-lowest`}>
            {Math.round(phase.lowestMgDl)}
          </Text>
          <Text style={[styles.detail, align]}>
            {copy.lowest}{' '}
            {copy.at(formatClock(phase.lowestTimestampMs, locale))}
          </Text>
          <Text style={[styles.detailStrong, low && styles.lowText, align]}>
            {low ? copy.below70(phase.minutesBelow70) : copy.noneBelow}
          </Text>
          {phase.minutesBelow54 > 0 ? (
            <Text style={[styles.detailStrong, styles.lowText, align]}>
              {copy.below54(phase.minutesBelow54)}
            </Text>
          ) : null}
          <Text style={[styles.detail, align]}>
            {phase.changeFromBaselineMgDl === null
              ? copy.noBaseline
              : (ongoing ? copy.changeSoFar : copy.change)(
                  signed(phase.changeFromBaselineMgDl),
                )}
          </Text>
        </>
      ) : (
        <>
          <Text style={[styles.empty, align]}>
            {phase.status === 'not_yet' ? copy.notYet : copy.unavailable}
          </Text>
          <Text style={[styles.detail, align]}>
            {phase.status === 'not_yet'
              ? copy.readyAt(formatClock(phase.endMs, locale))
              : copy.coverage(Math.round(phase.coveragePercent))}
          </Text>
        </>
      )}
    </View>
  );
};

export const ActivityPhaseCard = ({
  activity,
  dataSource,
  locale,
  now,
  expectedSampleIntervalMs,
}: {
  readonly activity: ActivitySnapshot;
  readonly dataSource: DayGraphDataSource;
  readonly locale: ActivitiesLocale;
  readonly now: () => number;
  readonly expectedSampleIntervalMs?: number;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [state, setState] = useState<State>({status: 'loading'});
  const {id, category, customName, startedAt, endedAt} = activity;
  const subject = useMemo(
    () =>
      activityPhaseSubject({
        id,
        category,
        startedAt,
        ...(customName === undefined ? {} : {customName}),
        ...(endedAt === undefined ? {} : {endedAt}),
      }),
    [category, customName, endedAt, id, startedAt],
  );
  // Re-read while a window is still open; a completed outcome stays put.
  // An entry left open for over a day is probably forgotten, so stop polling.
  const settled =
    now() >=
    (endedAt === undefined
      ? startedAt + DAY_MS
      : endedAt + ACTIVITY_LATE_PHASE_END_MS);
  const refreshKey = settled ? 'settled' : Math.floor(now() / REFRESH_MS);

  useEffect(() => {
    setState({status: 'loading'});
  }, [dataSource, subject]);

  useEffect(() => {
    let active = true;
    loadActivityPhaseOutcome({
      dataSource,
      subject,
      nowMs: now(),
      ...(expectedSampleIntervalMs === undefined
        ? {}
        : {expectedSampleIntervalMs}),
    }).then(
      outcome => active && setState({status: 'ready', outcome}),
      () => active && setState({status: 'error'}),
    );
    return () => {
      active = false;
    };
    // `now` may be a new function on every render; refreshKey tracks time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, expectedSampleIntervalMs, refreshKey, subject]);

  return (
    <View style={styles.card} testID="activity-phase-card">
      <Text
        accessibilityRole="header"
        style={[styles.title, rtl && styles.rtlText]}>
        {copy.title}
      </Text>
      {state.status !== 'ready' ? (
        <Text style={[styles.message, rtl && styles.rtlText]}>
          {state.status === 'loading' ? copy.loading : copy.error}
        </Text>
      ) : (
        <>
          <Text style={[styles.startLine, rtl && styles.rtlText]}>
            {copy.start}:{' '}
            {state.outcome.startMgDl === null
              ? copy.unknown
              : Math.round(state.outcome.startMgDl)}
            {'  ·  '}
            {copy.iob}:{' '}
            {state.outcome.startIobUnits === null
              ? copy.unknown
              : `\u2066${state.outcome.startIobUnits.toFixed(1)} U\u2069`}
          </Text>
          <View style={[styles.timeline, rtl && styles.rowReverse]}>
            {PHASE_KEYS.map(key => {
              const phase = state.outcome[key];
              return phase === undefined ? null : (
                <PhaseColumn
                  key={key}
                  label={
                    state.outcome.ongoing
                      ? copy.soFar
                      : PHASE_LABELS[locale][key]
                  }
                  locale={locale}
                  phase={phase}
                  ongoing={state.outcome.ongoing}
                />
              );
            })}
          </View>
          {state.outcome.ongoing ? (
            <Text style={[styles.message, rtl && styles.rtlText]}>
              {copy.ongoing}
            </Text>
          ) : null}
          <Text style={[styles.note, rtl && styles.rtlText]}>{copy.note}</Text>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#F5FAF8',
    borderColor: '#BFD9D0',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 16,
    padding: 14,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  title: {color: '#17324D', fontSize: 18, fontWeight: '800'},
  startLine: {color: '#38526A', fontSize: 13, lineHeight: 20, marginTop: 4},
  timeline: {flexDirection: 'row', gap: 8, marginTop: 12},
  column: {flex: 1, minWidth: 0},
  columnWide: {maxWidth: 220},
  segment: {borderRadius: 4, height: 8, marginBottom: 8},
  segmentClear: {backgroundColor: '#2F7D6B'},
  segmentLow: {backgroundColor: '#B42318'},
  segmentEmpty: {
    backgroundColor: '#FFFFFF',
    borderColor: '#8FA3B3',
    borderStyle: 'dashed',
    borderWidth: 1,
  },
  phaseLabel: {
    color: '#526170',
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 17,
  },
  lowest: {
    color: '#17324D',
    fontSize: 32,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    lineHeight: 40,
  },
  lowText: {color: '#B42318'},
  detail: {color: '#51687D', fontSize: 12, lineHeight: 17},
  detailStrong: {
    color: '#253444',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  empty: {
    color: '#51687D',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
    marginVertical: 6,
  },
  message: {color: '#38526A', fontSize: 14, lineHeight: 21, marginTop: 8},
  note: {color: '#51687D', fontSize: 12, lineHeight: 18, marginTop: 12},
});
