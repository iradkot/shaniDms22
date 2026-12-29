import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {
  loadCurrentGlucose,
  type CurrentGlucoseReading,
} from '../eventOutcomes/activityPhaseRuntime';
import {lowCountLine, signed} from './phaseCopy';
import type {ActivitiesLocale} from './selectors';
import {
  useSimilarSessions,
  type SimilarSessionsInput,
} from './useSimilarSessions';

const STALE_MINUTES = 15;

const COPY = {
  en: {
    title: 'Before you start',
    loading: 'Loading current glucose…',
    missing: 'No glucose reading in the last 30 minutes.',
    age: (minutes: number) => (minutes < 1 ? 'just now' : `${minutes} min ago`),
    stale: 'Older reading',
    iob: 'IOB',
    loadingEarlier: 'Reading earlier sessions…',
    error: 'Earlier sessions could not be loaded.',
    none: 'No earlier sessions of this type in the last 60 days.',
    change: (value: string, count: number) =>
      `Median change during earlier sessions: ${value} mg/dL (${count} sessions)`,
    notEnough: (count: number, minimum: number) =>
      `Change during: not enough yet (${count} of ${minimum} sessions)`,
    note: 'What was observed before, not a forecast.',
  },
  he: {
    title: 'לפני שמתחילים',
    loading: 'טוען את הסוכר הנוכחי…',
    missing: 'אין מדידת סוכר ב־30 הדקות האחרונות.',
    age: (minutes: number) =>
      minutes < 1 ? 'ממש עכשיו' : `לפני ${minutes} דק׳`,
    stale: 'מדידה ישנה',
    iob: 'אינסולין פעיל',
    loadingEarlier: 'קורא פעילויות קודמות…',
    error: 'לא הצלחנו לטעון פעילויות קודמות.',
    none: 'אין פעילויות קודמות מהסוג הזה ב־60 הימים האחרונים.',
    change: (value: string, count: number) =>
      `חציון השינוי בפעילויות קודמות: ${value} מ״ג/ד״ל (${count} פעילויות)`,
    notEnough: (count: number, minimum: number) =>
      `השינוי בזמן הפעילות: עדיין אין מספיק (${count} מתוך ${minimum} פעילויות)`,
    note: 'זה מה שנצפה בעבר, ולא תחזית.',
  },
} as const;

const ARROWS: Readonly<Record<string, string>> = {
  DoubleUp: '⇈',
  SingleUp: '↑',
  FortyFiveUp: '↗',
  Flat: '→',
  FortyFiveDown: '↘',
  SingleDown: '↓',
  DoubleDown: '⇊',
};

type Current =
  | {readonly status: 'loading'}
  | {readonly status: 'missing'}
  | {
      readonly status: 'ready';
      readonly reading: CurrentGlucoseReading;
    };

/** Facts only: current glucose, and what earlier sessions of this type showed. */
export const BeforeActivityStrip = ({
  locale,
  ...input
}: Omit<SimilarSessionsInput, 'beforeMs' | 'excludeId'> & {
  readonly locale: ActivitiesLocale;
}) => {
  const copy = COPY[locale];
  const align = locale === 'he' && styles.rtlText;
  const {dataSource, now} = input;
  const [openedAtMs] = useState(now);
  const [current, setCurrent] = useState<Current>({status: 'loading'});
  const earlier = useSimilarSessions({...input, beforeMs: openedAtMs});

  useEffect(() => {
    let active = true;
    loadCurrentGlucose({dataSource, nowMs: openedAtMs}).then(
      reading =>
        active &&
        setCurrent(
          reading === undefined
            ? {status: 'missing'}
            : {status: 'ready', reading},
        ),
      () => active && setCurrent({status: 'missing'}),
    );
    return () => {
      active = false;
    };
  }, [dataSource, openedAtMs]);

  const reading = current.status === 'ready' ? current.reading : undefined;
  const ageMinutes =
    reading === undefined
      ? 0
      : Math.max(0, Math.floor((now() - reading.timestampMs) / 60_000));
  const stale = ageMinutes > STALE_MINUTES;
  const result = earlier.status === 'ready' ? earlier.result : undefined;
  const change = result?.observation.duringChange;

  return (
    <View style={styles.strip} testID="activity-before-start">
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {copy.title}
      </Text>
      {reading === undefined ? (
        <Text style={[styles.body, align]}>
          {current.status === 'loading' ? copy.loading : copy.missing}
        </Text>
      ) : (
        <View style={[styles.row, locale === 'he' && styles.rowReverse]}>
          <Text
            style={[
              styles.current,
              reading.valueMgDl < 70 && styles.low,
              stale && styles.stale,
            ]}
            testID="activity-before-glucose">
            {`\u2066${Math.round(reading.valueMgDl)}${
              stale ? '' : ` ${ARROWS[reading.direction ?? ''] ?? ''}`
            }\u2069`}
          </Text>
          <Text style={[styles.meta, align]}>
            {[
              stale ? copy.stale : undefined,
              copy.age(ageMinutes),
              reading.iobUnits === undefined
                ? undefined
                : `${copy.iob} \u2066${reading.iobUnits.toFixed(1)} U\u2069`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      )}
      {result === undefined || change === undefined ? (
        <Text style={[styles.body, align]}>
          {earlier.status === 'error' ? copy.error : copy.loadingEarlier}
        </Text>
      ) : result.matchingCount === 0 ? (
        <Text style={[styles.body, align]}>{copy.none}</Text>
      ) : (
        <>
          <Text style={[styles.body, align]}>
            {change.status === 'available'
              ? copy.change(signed(change.medianMgDl), change.sampleSize)
              : copy.notEnough(
                  change.sampleSize,
                  result.observation.minimumSampleSize,
                )}
          </Text>
          <Text style={[styles.body, align]}>
            {lowCountLine(result.observation, 'late', locale).text}
          </Text>
          <Text style={[styles.note, align]}>{copy.note}</Text>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  strip: {
    backgroundColor: '#F5FAF8',
    borderColor: '#BFD9D0',
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
    padding: 12,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  row: {alignItems: 'center', flexDirection: 'row', gap: 10},
  rowReverse: {flexDirection: 'row-reverse'},
  title: {color: '#17324D', fontSize: 14, fontWeight: '800'},
  current: {
    color: '#17324D',
    fontSize: 28,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    lineHeight: 36,
  },
  low: {color: '#B42318'},
  stale: {color: '#60758A'},
  meta: {color: '#51687D', flex: 1, fontSize: 13, lineHeight: 19},
  body: {color: '#253444', fontSize: 13, lineHeight: 19, marginTop: 4},
  note: {color: '#51687D', fontSize: 12, lineHeight: 18, marginTop: 4},
});
