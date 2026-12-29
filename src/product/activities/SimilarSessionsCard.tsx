import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {
  ActivityPhase,
  ActivityPhaseOutcome,
} from '../../modules/eventOutcomes';
import {
  PHASE_KEYS,
  PHASE_LABELS,
  formatDay,
  lowCountLine,
  signed,
} from './phaseCopy';
import type {ActivitiesLocale} from './selectors';
import {
  useSimilarSessions,
  type SimilarSessionsInput,
} from './useSimilarSessions';

const VISIBLE_SESSIONS = 5;

const COPY = {
  en: {
    title: 'Last similar sessions',
    loading: 'Reading earlier sessions…',
    error: 'Earlier sessions could not be loaded.',
    none: 'No earlier sessions of this type in the 60 days before it.',
    scope: (read: number, total: number) =>
      read < total
        ? `Latest ${read} of ${total} earlier sessions, 60 days back`
        : `${read} earlier session${read === 1 ? '' : 's'}, 60 days back`,
    change: 'Change by the end of the activity',
    median: (value: string, count: number) =>
      `Median ${value} mg/dL · ${count} sessions`,
    range: (minimum: string, maximum: string) =>
      `Range ${minimum} to ${maximum}`,
    notEnough: (count: number, minimum: number) =>
      `Not enough yet: ${count} of ${minimum} sessions with enough data`,
    excluded: (count: number) =>
      `${count} session${
        count === 1 ? '' : 's'
      } with food or another activity left out of the change.`,
    failed: (count: number) =>
      `${count} session${count === 1 ? '' : 's'} could not be loaded.`,
    table: 'Lowest reading in each session (mg/dL)',
    date: 'Date',
    noData: 'no data',
    pending: 'later',
    note: 'Observed, not proven to be caused by the activity. Food eaten later can also affect the 6–12 hour window.',
  },
  he: {
    title: 'פעילויות דומות אחרונות',
    loading: 'קורא פעילויות קודמות…',
    error: 'לא הצלחנו לטעון פעילויות קודמות.',
    none: 'אין פעילויות קודמות מהסוג הזה ב־60 הימים שלפניה.',
    scope: (read: number, total: number) =>
      read < total
        ? `${read} האחרונות מתוך ${total} פעילויות קודמות, 60 יום אחורה`
        : read === 1
          ? 'פעילות קודמת אחת, 60 יום אחורה'
          : `${read} פעילויות קודמות, 60 יום אחורה`,
    change: 'השינוי עד סוף הפעילות',
    median: (value: string, count: number) =>
      `חציון ${value} מ״ג/ד״ל · ${count} פעילויות`,
    range: (minimum: string, maximum: string) =>
      `טווח: ${minimum} עד ${maximum}`,
    notEnough: (count: number, minimum: number) =>
      `עדיין אין מספיק: ${count} מתוך ${minimum} פעילויות עם מספיק נתונים`,
    excluded: (count: number) =>
      count === 1
        ? 'פעילות אחת עם אוכל או פעילות נוספת לא נכללה בחישוב השינוי.'
        : `${count} פעילויות עם אוכל או פעילות נוספת לא נכללו בחישוב השינוי.`,
    failed: (count: number) =>
      count === 1 ? 'פעילות אחת לא נטענה.' : `${count} פעילויות לא נטענו.`,
    table: 'הערך הנמוך ביותר בכל פעילות (מ״ג/ד״ל)',
    date: 'תאריך',
    noData: 'אין נתון',
    pending: 'בהמשך',
    note: 'זה מה שנצפה, ולא הוכחה שהפעילות גרמה לכך. גם אוכל מאוחר יותר יכול להשפיע על חלון 6–12 השעות.',
  },
} as const;

const LowestCell = ({
  phase,
  locale,
}: {
  readonly phase: ActivityPhase | undefined;
  readonly locale: ActivitiesLocale;
}) => {
  const copy = COPY[locale];
  if (phase?.status !== 'available') {
    return (
      <Text style={[styles.cell, styles.cellEmpty]}>
        {phase?.status === 'not_yet' ? copy.pending : copy.noData}
      </Text>
    );
  }
  const low = phase.lowestMgDl < 70;
  return (
    <View style={styles.cellBox}>
      <Text style={[styles.value, low && styles.valueLow]}>
        {low ? '↓ ' : ''}
        {Math.round(phase.lowestMgDl)}
      </Text>
    </View>
  );
};

const SessionRow = ({
  session,
  locale,
}: {
  readonly session: ActivityPhaseOutcome;
  readonly locale: ActivitiesLocale;
}) => (
  <View
    style={[styles.row, locale === 'he' && styles.rowReverse]}
    testID={`similar-session-${session.subject.id}`}>
    <Text style={[styles.dateCell, locale === 'he' && styles.rtlText]}>
      {formatDay(session.subject.startedAtMs, locale)}
    </Text>
    {PHASE_KEYS.map(key => (
      <LowestCell key={key} locale={locale} phase={session[key]} />
    ))}
  </View>
);

export const SimilarSessionsCard = ({
  locale,
  ...input
}: SimilarSessionsInput & {readonly locale: ActivitiesLocale}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && styles.rtlText;
  const state = useSimilarSessions(input);
  const result = state.status === 'ready' ? state.result : undefined;
  const change = result?.observation.duringChange;
  return (
    <View style={styles.card} testID="activity-similar-sessions">
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {copy.title}
      </Text>
      {result === undefined || change === undefined ? (
        <Text style={[styles.body, align]}>
          {state.status === 'error' ? copy.error : copy.loading}
        </Text>
      ) : result.matchingCount === 0 ? (
        <Text style={[styles.body, align]}>{copy.none}</Text>
      ) : (
        <>
          <Text style={[styles.scope, align]}>
            {copy.scope(
              result.sessions.length + result.failedCount,
              result.matchingCount,
            )}
          </Text>
          <Text style={[styles.label, align]}>{copy.change}</Text>
          {change.status === 'available' ? (
            <>
              <Text style={[styles.headline, align]}>
                {copy.median(signed(change.medianMgDl), change.sampleSize)}
              </Text>
              <Text style={[styles.scope, align]}>
                {copy.range(
                  signed(change.minimumMgDl),
                  signed(change.maximumMgDl),
                )}
              </Text>
            </>
          ) : (
            <Text style={[styles.body, align]}>
              {copy.notEnough(
                change.sampleSize,
                result.observation.minimumSampleSize,
              )}
            </Text>
          )}
          <View style={styles.lows}>
            {PHASE_KEYS.map(key => {
              const line = lowCountLine(result.observation, key, locale);
              return (
                <Text
                  key={key}
                  style={[
                    styles.lowLine,
                    line.tone === 'low' && styles.lowLineAlert,
                    align,
                  ]}
                  testID={`similar-lows-${key}`}>
                  {line.text}
                </Text>
              );
            })}
          </View>
          <Text style={[styles.label, align]}>{copy.table}</Text>
          <View style={[styles.row, rtl && styles.rowReverse]}>
            <Text style={[styles.dateCell, styles.headCell, align]}>
              {copy.date}
            </Text>
            {PHASE_KEYS.map(key => (
              <Text key={key} style={[styles.cell, styles.headCell]}>
                {PHASE_LABELS[locale][key]}
              </Text>
            ))}
          </View>
          {result.sessions.slice(0, VISIBLE_SESSIONS).map(session => (
            <SessionRow
              key={session.subject.id}
              locale={locale}
              session={session}
            />
          ))}
          <Text style={[styles.note, align]}>
            {[
              result.observation.overlapExcludedCount > 0
                ? copy.excluded(result.observation.overlapExcludedCount)
                : undefined,
              result.failedCount > 0
                ? copy.failed(result.failedCount)
                : undefined,
              copy.note,
            ]
              .filter(Boolean)
              .join(' ')}
          </Text>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#BFD9D0',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 12,
    padding: 14,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  title: {color: '#17324D', fontSize: 18, fontWeight: '800'},
  scope: {color: '#51687D', fontSize: 13, lineHeight: 19, marginTop: 2},
  label: {
    color: '#526170',
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 18,
    marginTop: 12,
  },
  headline: {
    color: '#17324D',
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 26,
  },
  body: {color: '#38526A', fontSize: 14, lineHeight: 21, marginTop: 4},
  lows: {gap: 6, marginTop: 10},
  lowLine: {
    backgroundColor: '#F2F6F8',
    borderRadius: 9,
    color: '#253444',
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  lowLineAlert: {
    backgroundColor: '#FDECEA',
    color: '#8F1D14',
    fontWeight: '700',
  },
  row: {
    alignItems: 'center',
    borderBottomColor: '#E8EDF1',
    borderBottomWidth: 1,
    flexDirection: 'row',
    minHeight: 34,
    paddingVertical: 5,
  },
  dateCell: {color: '#253444', flex: 1, fontSize: 13, fontWeight: '700'},
  headCell: {color: '#526170', fontSize: 11, fontWeight: '700'},
  cell: {flex: 1, fontSize: 13, textAlign: 'center'},
  cellBox: {alignItems: 'center', flex: 1},
  cellEmpty: {color: '#60758A', fontSize: 12},
  value: {
    borderRadius: 8,
    color: '#17324D',
    fontSize: 15,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  valueLow: {backgroundColor: '#FDECEA', color: '#B42318'},
  note: {color: '#51687D', fontSize: 12, lineHeight: 18, marginTop: 10},
});
