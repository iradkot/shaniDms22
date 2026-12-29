import React, {useEffect, useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Line, Path} from 'react-native-svg';
import type {DayGraphDataSource} from '../../modules/dayGraph';
import {
  buildBolusTimingBuckets,
  buildMealHistory,
  MINIMUM_BUCKET_DATES,
  MINIMUM_BUCKET_MEALS,
  type BolusTiming,
  type BolusTimingBucket,
  type ComparableMealFacts,
  type MealHistory,
  type MealHistoryRange,
  type MealHistoryRow,
  type MealTracePoint,
} from '../../modules/eventOutcomes';
import type {MealOutcomeDataSource} from '../eventOutcomes/runtime';
import {loadMealObservations} from './mealHistoryLoader';
import type {MealsLocale} from './selectors';

const VISIBLE_ROWS = 4;
const TRACE_WIDTH = 104;
const TRACE_HEIGHT = 56;
const TRACE_PADDING = 4;
const TRACE_MAX_GAP_MINUTES = 15;

/** Keeps signs and ranges in reading order inside Hebrew text. */
const ltr = (value: string | number): string => `\u2066${value}\u2069`;
const signed = (value: number): string => {
  const rounded = Math.round(value);
  return ltr(
    rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${-rounded}` : '0',
  );
};

const COPY = {
  en: {
    titleByName: 'Last times you ate this',
    titleByFacts: 'Similar meals',
    byName: 'Meals with the same name. The amount can differ.',
    byFacts: 'Meals that share a tag or are within 15 g of carbohydrates.',
    loading: 'Loading earlier meals…',
    error: 'Earlier meals could not be loaded. Your Journal is safe.',
    noMatches: 'Not enough data yet: no other logged meal matches this one.',
    noComplete:
      'Not enough data yet: matching meals were found, but none can be compared.',
    needMore: (count: number, minimum: number) =>
      `${count} comparable meal${
        count === 1 ? '' : 's'
      } so far. A summary appears from ${minimum}.`,
    sample: (meals: number, dates: number, range: string) =>
      `${meals} meals on ${dates} date${dates === 1 ? '' : 's'} · ${range}`,
    medianLabel: 'Median',
    rangeLabel: 'Range',
    range: (minimum: string, maximum: string) => `${minimum} to ${maximum}`,
    partial: (count: number) => `${count} meals`,
    before: 'Before',
    rise: 'Peak rise',
    toPeak: 'To peak',
    twoHour: 'After 2 h',
    minutes: (value: number) => `${Math.round(value)} min`,
    noValue: '—',
    carbs: (grams: number) => `${grams} g`,
    noCarbs: 'Carbs not recorded',
    lead: (minutes: number) =>
      minutes === 0
        ? 'Bolus recorded at Meal Start'
        : minutes > 0
        ? `Bolus recorded ${minutes} min before Meal Start`
        : `Bolus recorded ${-minutes} min after Meal Start`,
    noBolus: 'No bolus of 0.5 U or more recorded near Meal Start',
    unknownBolus: 'Insulin records are unavailable',
    otherBoluses: (count: number) =>
      count === 1
        ? '1 other bolus in this window'
        : `${count} other boluses in this window`,
    scale: (minimum: number, maximum: number) =>
      `All graphs share one scale: ${minimum}–${maximum} mg/dL, from 30 min before to 3 h after. The dashed line is Meal Start; the dot is the peak.`,
    showAll: (count: number) => `Show all ${count} meals`,
    showLess: 'Show fewer',
    excludedOverlap: (count: number) =>
      `${count} not shown: other food or activity in the same 3 hours.`,
    excludedData: (count: number) => `${count} not shown: incomplete data.`,
    failed: (count: number) => `${count} could not be loaded.`,
    timingTitle: 'Bolus timing and peak rise',
    timingEmpty: `Not enough data yet. Each group needs ${MINIMUM_BUCKET_MEALS} meals on ${MINIMUM_BUCKET_DATES} dates.`,
    buckets: {
      ten_or_more_before: '10+ min before',
      under_ten_before: '0–9 min before',
      after_start: 'After Meal Start',
    },
    bucketValue: (median: string, meals: number, dates: number) =>
      `median ${median} mg/dL · ${meals} meals, ${dates} dates`,
    bucketShort: (meals: number) =>
      `not enough yet · ${meals} meal${meals === 1 ? '' : 's'}`,
    timingCaveat:
      'The groups can also differ in dose, amount and starting glucose, so this does not show that timing caused the difference.',
    neutral:
      'Glucose is in mg/dL. This describes what was recorded and does not prove the meal caused it.',
    inProgress: 'Still in progress',
    inProgressBody: (time: string) =>
      `This meal's 3-hour window ends ${time}. The peak will appear once the window is complete.`,
  },
  he: {
    titleByName: 'הפעמים האחרונות שאכלת את זה',
    titleByFacts: 'ארוחות דומות',
    byName: 'ארוחות עם אותו שם. הכמות יכולה להיות שונה.',
    byFacts: 'ארוחות עם תגית משותפת או הפרש של עד 15 גר׳ פחמימות.',
    loading: 'טוען ארוחות קודמות…',
    error: 'לא הצלחנו לטעון ארוחות קודמות. היומן נשאר שמור.',
    noMatches: 'אין עדיין מספיק נתונים: אין ביומן ארוחה אחרת שמתאימה לזו.',
    noComplete:
      'אין עדיין מספיק נתונים: נמצאו ארוחות מתאימות, אבל אי אפשר להשוות אף אחת מהן.',
    needMore: (count: number, minimum: number) =>
      `${
        count === 1 ? 'ארוחה אחת' : `${count} ארוחות`
      } להשוואה עד כה. הסיכום יופיע החל מ־${minimum}.`,
    sample: (meals: number, dates: number, range: string) =>
      `${meals} ארוחות ב־${dates === 1 ? 'תאריך אחד' : `${dates} תאריכים`} · ${range}`,
    medianLabel: 'חציון',
    rangeLabel: 'טווח',
    range: (minimum: string, maximum: string) => `${minimum} עד ${maximum}`,
    partial: (count: number) => `${count} ארוחות`,
    before: 'לפני',
    rise: 'עלייה לשיא',
    toPeak: 'זמן לשיא',
    twoHour: 'אחרי שעתיים',
    minutes: (value: number) => `${Math.round(value)} דק׳`,
    noValue: '—',
    carbs: (grams: number) => `${grams} גר׳`,
    noCarbs: 'לא נרשמו פחמימות',
    lead: (minutes: number) =>
      minutes === 0
        ? 'נרשם בולוס בתחילת הארוחה'
        : minutes > 0
        ? `נרשם בולוס ${minutes} דק׳ לפני תחילת הארוחה`
        : `נרשם בולוס ${-minutes} דק׳ אחרי תחילת הארוחה`,
    noBolus: 'לא נרשם בולוס של 0.5 יח׳ ומעלה סביב תחילת הארוחה',
    unknownBolus: 'רישומי האינסולין אינם זמינים',
    otherBoluses: (count: number) =>
      count === 1
        ? 'עוד בולוס אחד בחלון הזמן'
        : `עוד ${count} בולוסים בחלון הזמן`,
    scale: (minimum: number, maximum: number) =>
      `לכל הגרפים אותו קנה מידה: ${ltr(
        `${minimum}–${maximum}`,
      )} מ״ג/ד״ל, מ־30 דק׳ לפני ועד 3 שעות אחרי, משמאל לימין. הקו המקווקו הוא תחילת הארוחה והנקודה היא השיא.`,
    showAll: (count: number) => `הצגת כל ${count} הארוחות`,
    showLess: 'הצגת פחות',
    excludedOverlap: (count: number) =>
      `${
        count === 1 ? 'ארוחה אחת לא מוצגת' : `${count} ארוחות לא מוצגות`
      }: אוכל או פעילות נוספים באותן 3 שעות.`,
    excludedData: (count: number) =>
      `${
        count === 1 ? 'ארוחה אחת לא מוצגת' : `${count} ארוחות לא מוצגות`
      }: הנתונים חלקיים.`,
    failed: (count: number) =>
      count === 1 ? 'ארוחה אחת לא נטענה.' : `${count} ארוחות לא נטענו.`,
    timingTitle: 'זמן הבולוס והעלייה לשיא',
    timingEmpty: `אין עדיין מספיק נתונים. בכל קבוצה צריך ${MINIMUM_BUCKET_MEALS} ארוחות ב־${MINIMUM_BUCKET_DATES} תאריכים.`,
    buckets: {
      ten_or_more_before: '10 דק׳ ומעלה לפני',
      under_ten_before: `${ltr('0–9')} דק׳ לפני`,
      after_start: 'אחרי תחילת הארוחה',
    },
    bucketValue: (median: string, meals: number, dates: number) =>
      `חציון ${median} מ״ג/ד״ל · ${meals} ארוחות, ${dates} תאריכים`,
    bucketShort: (meals: number) =>
      `אין עדיין מספיק · ${meals === 1 ? 'ארוחה אחת' : `${meals} ארוחות`}`,
    timingCaveat:
      'הקבוצות יכולות להיות שונות גם במינון, בכמות ובסוכר ההתחלתי, ולכן זה לא מראה שהתזמון גרם להבדל.',
    neutral:
      'הסוכר מוצג במ״ג/ד״ל. זהו תיאור של מה שנרשם, והוא אינו מוכיח שהארוחה גרמה לכך.',
    inProgress: 'עדיין בעיצומה',
    inProgressBody: (time: string) =>
      `חלון 3 השעות של הארוחה מסתיים ב־${time}. השיא יוצג כשהחלון יושלם.`,
  },
} as const;

type Copy = (typeof COPY)[MealsLocale];

export const MealInProgressCard = ({
  locale,
  windowEndLabel,
}: {
  readonly locale: MealsLocale;
  readonly windowEndLabel: string;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he' && styles.rtlText;
  return (
    <View style={styles.card} testID="meal-in-progress">
      <Text accessibilityRole="header" style={[styles.title, rtl]}>
        {copy.inProgress}
      </Text>
      <Text style={[styles.body, rtl]}>
        {copy.inProgressBody(windowEndLabel)}
      </Text>
    </View>
  );
};

type Scale = {readonly minimum: number; readonly maximum: number};

const sharedScale = (rows: readonly MealHistoryRow[]): Scale => {
  const values = rows.flatMap(row => row.trace.map(point => point.valueMgDl));
  return {
    minimum: Math.floor(Math.min(...values) / 10) * 10,
    maximum: Math.ceil((Math.max(...values) + 1) / 10) * 10,
  };
};

const TraceLine = ({
  trace,
  scale,
  minutesToPeak,
}: {
  readonly trace: readonly MealTracePoint[];
  readonly scale: Scale;
  readonly minutesToPeak: number | null;
}) => {
  const x = (minutes: number): number =>
    TRACE_PADDING +
    ((minutes + 30) / 210) * (TRACE_WIDTH - 2 * TRACE_PADDING);
  const y = (value: number): number =>
    TRACE_HEIGHT -
    TRACE_PADDING -
    ((value - scale.minimum) / (scale.maximum - scale.minimum)) *
      (TRACE_HEIGHT - 2 * TRACE_PADDING);
  const path = trace
    .map((point, index) => {
      const previous = trace[index - 1];
      const joined =
        previous !== undefined &&
        point.offsetMinutes - previous.offsetMinutes <= TRACE_MAX_GAP_MINUTES;
      return `${joined ? 'L' : 'M'}${x(point.offsetMinutes).toFixed(1)} ${y(
        point.valueMgDl,
      ).toFixed(1)}`;
    })
    .join(' ');
  const peak =
    minutesToPeak === null
      ? undefined
      : trace.find(point => Math.round(point.offsetMinutes) === minutesToPeak);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.trace}>
      <Svg
        height={TRACE_HEIGHT}
        viewBox={`0 0 ${TRACE_WIDTH} ${TRACE_HEIGHT}`}
        width={TRACE_WIDTH}>
        <Line
          stroke="#8DA2B5"
          strokeDasharray="3 3"
          strokeWidth={1}
          x1={x(0)}
          x2={x(0)}
          y1={0}
          y2={TRACE_HEIGHT}
        />
        <Path
          d={path}
          fill="none"
          stroke="#225EA8"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
        />
        {peak === undefined ? null : (
          <Circle
            cx={x(peak.offsetMinutes)}
            cy={y(peak.valueMgDl)}
            fill="#225EA8"
            r={4}
            stroke="#FFFFFF"
            strokeWidth={1.5}
          />
        )}
      </Svg>
    </View>
  );
};

const Metric = ({
  label,
  value,
  rtl,
}: {
  readonly label: string;
  readonly value: string;
  readonly rtl: boolean;
}) => (
  <View style={styles.metric}>
    <Text style={[styles.metricLabel, rtl && styles.rtlText]}>{label}</Text>
    <Text style={[styles.metricValue, rtl && styles.rtlText]}>{value}</Text>
  </View>
);

const timingLabel = (timing: BolusTiming, copy: Copy): string =>
  timing.status === 'recorded'
    ? copy.lead(timing.leadMinutes)
    : timing.status === 'none_recorded'
    ? copy.noBolus
    : copy.unknownBolus;

const HistoryRow = ({
  row,
  copy,
  rtl,
  scale,
  dateLabel,
}: {
  readonly row: MealHistoryRow;
  readonly copy: Copy;
  readonly rtl: boolean;
  readonly scale: Scale;
  readonly dateLabel: string;
}) => (
  <View style={styles.row} testID={`meal-history-row-${row.mealId}`}>
    <View style={[styles.rowHeader, rtl && styles.rowReverse]}>
      <Text style={[styles.rowDate, rtl && styles.rtlText]}>{dateLabel}</Text>
      <Text style={[styles.rowCarbs, rtl && styles.rtlText]}>
        {row.carbohydratesGrams === undefined
          ? copy.noCarbs
          : copy.carbs(row.carbohydratesGrams)}
      </Text>
    </View>
    <View style={[styles.rowBody, rtl && styles.rowReverse]}>
      <TraceLine
        minutesToPeak={row.minutesToPeak}
        scale={scale}
        trace={row.trace}
      />
      <View style={[styles.metrics, rtl && styles.rowReverse]}>
        <Metric
          label={copy.before}
          rtl={rtl}
          value={String(Math.round(row.startGlucoseMgDl))}
        />
        <Metric label={copy.rise} rtl={rtl} value={signed(row.peakRiseMgDl)} />
        <Metric
          label={copy.toPeak}
          rtl={rtl}
          value={
            row.minutesToPeak === null
              ? copy.noValue
              : copy.minutes(row.minutesToPeak)
          }
        />
        <Metric
          label={copy.twoHour}
          rtl={rtl}
          value={
            row.twoHourChangeMgDl === null
              ? copy.noValue
              : signed(row.twoHourChangeMgDl)
          }
        />
      </View>
    </View>
    <Text style={[styles.rowNote, rtl && styles.rtlText]}>
      {timingLabel(row.bolusTiming, copy)}
      {row.otherBolusCount > 0
        ? ` · ${copy.otherBoluses(row.otherBolusCount)}`
        : ''}
    </Text>
  </View>
);

const SummaryLine = ({
  label,
  range,
  sampleSize,
  format,
  copy,
  rtl,
}: {
  readonly label: string;
  readonly range: MealHistoryRange | null;
  readonly sampleSize: number;
  readonly format: (value: number) => string;
  readonly copy: Copy;
  readonly rtl: boolean;
}) =>
  range === null ? null : (
    <View style={[styles.summaryLine, rtl && styles.rowReverse]}>
      <Text style={[styles.summaryLabel, rtl && styles.rtlText]}>{label}</Text>
      <View style={styles.summaryValues}>
        <Text style={[styles.summaryMedian, rtl && styles.rtlText]}>
          {`${copy.medianLabel} ${format(range.median)}`}
        </Text>
        <Text style={[styles.summaryRange, rtl && styles.rtlText]}>
          {`${copy.rangeLabel} ${copy.range(
            format(range.minimum),
            format(range.maximum),
          )}${
            range.count === sampleSize ? '' : ` · ${copy.partial(range.count)}`
          }`}
        </Text>
      </View>
    </View>
  );

const TimingSection = ({
  buckets,
  copy,
  rtl,
}: {
  readonly buckets: readonly BolusTimingBucket[];
  readonly copy: Copy;
  readonly rtl: boolean;
}) => {
  const anyAvailable = buckets.some(
    bucket => bucket.result.status === 'available',
  );
  return (
    <View style={styles.section} testID="meal-history-bolus-timing">
      <Text
        accessibilityRole="header"
        style={[styles.sectionTitle, rtl && styles.rtlText]}>
        {copy.timingTitle}
      </Text>
      {anyAvailable ? null : (
        <Text style={[styles.body, rtl && styles.rtlText]}>
          {copy.timingEmpty}
        </Text>
      )}
      {buckets.map(bucket => (
        <View
          key={bucket.id}
          style={styles.bucket}
          testID={`meal-history-bucket-${bucket.id}`}>
          <Text style={[styles.bucketLabel, rtl && styles.rtlText]}>
            {copy.buckets[bucket.id]}
          </Text>
          <Text style={[styles.bucketValue, rtl && styles.rtlText]}>
            {bucket.result.status === 'available'
              ? copy.bucketValue(
                  signed(bucket.result.medianPeakRiseMgDl),
                  bucket.mealCount,
                  bucket.dateCount,
                )
              : copy.bucketShort(bucket.mealCount)}
          </Text>
        </View>
      ))}
      {anyAvailable ? (
        <Text style={[styles.help, rtl && styles.rtlText]}>
          {copy.timingCaveat}
        </Text>
      ) : null}
    </View>
  );
};

type HistoryState =
  | {readonly status: 'loading'}
  | {readonly status: 'error'}
  | {
      readonly status: 'ready';
      readonly history: MealHistory;
      readonly failedCount: number;
    };

export interface MealHistoryCardProps {
  /** Meals already matched by disclosed facts, newest first. */
  readonly meals: readonly ComparableMealFacts[];
  readonly matchedByName: boolean;
  readonly dataSource: MealOutcomeDataSource;
  /** The long-lived source that cached results belong to. */
  readonly cacheOwner: DayGraphDataSource;
  readonly locale: MealsLocale;
  readonly nowMs: number;
  readonly expectedSampleIntervalMs?: number;
}

export const MealHistoryCard = ({
  meals,
  matchedByName,
  dataSource,
  cacheOwner,
  locale,
  nowMs,
  expectedSampleIntervalMs,
}: MealHistoryCardProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [state, setState] = useState<HistoryState>({status: 'loading'});
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    loadMealObservations({
      cacheOwner,
      dataSource,
      meals,
      isActive: () => active,
      ...(expectedSampleIntervalMs === undefined
        ? {}
        : {expectedSampleIntervalMs}),
    }).then(
      ({loaded, failedCount}) => {
        if (active) {
          setState(
            meals.length > 0 && failedCount === meals.length
              ? {status: 'error'}
              : {
                  status: 'ready',
                  history: buildMealHistory(loaded),
                  failedCount,
                },
          );
        }
      },
      () => active && setState({status: 'error'}),
    );
    return () => {
      active = false;
    };
  }, [cacheOwner, dataSource, expectedSampleIntervalMs, meals]);

  const formatDate = useMemo(() => {
    const language = locale === 'he' ? 'he-IL' : 'en-US';
    const thisYear = new Date(nowMs).getFullYear();
    return (timestampMs: number, withTime: boolean): string => {
      const date = new Date(timestampMs);
      return new Intl.DateTimeFormat(language, {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() === thisYear ? {} : {year: 'numeric'}),
        ...(withTime ? {hour: '2-digit', minute: '2-digit'} : {}),
      }).format(date);
    };
  }, [locale, nowMs]);

  const renderReady = (history: MealHistory, failedCount: number) => {
    const {rows, summary, excluded} = history;
    const visible = expanded ? rows : rows.slice(0, VISIBLE_ROWS);
    const scale = rows.length === 0 ? undefined : sharedScale(rows);
    return (
      <>
        {rows.length === 0 ? (
          <Text
            style={[styles.body, rtl && styles.rtlText]}
            testID="meal-history-empty">
            {meals.length === 0 ? copy.noMatches : copy.noComplete}
          </Text>
        ) : summary.status === 'available' ? (
          <View style={styles.summary} testID="meal-history-summary">
            <Text style={[styles.sample, rtl && styles.rtlText]}>
              {copy.sample(
                summary.sampleSize,
                summary.dateCount,
                `${formatDate(summary.startMs, false)} – ${formatDate(
                  summary.endMs,
                  false,
                )}`,
              )}
            </Text>
            <SummaryLine
              copy={copy}
              format={signed}
              label={copy.rise}
              range={summary.peakRiseMgDl}
              rtl={rtl}
              sampleSize={summary.sampleSize}
            />
            <SummaryLine
              copy={copy}
              format={copy.minutes}
              label={copy.toPeak}
              range={summary.minutesToPeak}
              rtl={rtl}
              sampleSize={summary.sampleSize}
            />
            <SummaryLine
              copy={copy}
              format={signed}
              label={copy.twoHour}
              range={summary.twoHourChangeMgDl}
              rtl={rtl}
              sampleSize={summary.sampleSize}
            />
          </View>
        ) : (
          <Text style={[styles.body, rtl && styles.rtlText]}>
            {copy.needMore(summary.sampleSize, summary.minimumSampleSize)}
          </Text>
        )}
        {scale === undefined
          ? null
          : visible.map(row => (
              <HistoryRow
                copy={copy}
                dateLabel={formatDate(row.mealStartMs, true)}
                key={row.mealId}
                row={row}
                rtl={rtl}
                scale={scale}
              />
            ))}
        {rows.length > VISIBLE_ROWS ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpanded(current => !current)}
            style={({pressed}) => [
              styles.toggle,
              rtl && styles.toggleRtl,
              pressed && styles.pressed,
            ]}
            testID="meal-history-toggle">
            <Text style={styles.toggleLabel}>
              {expanded ? copy.showLess : copy.showAll(rows.length)}
            </Text>
          </Pressable>
        ) : null}
        {scale === undefined ? null : (
          <Text style={[styles.help, rtl && styles.rtlText]}>
            {copy.scale(scale.minimum, scale.maximum)}
          </Text>
        )}
        {[
          excluded.overlap > 0 && copy.excludedOverlap(excluded.overlap),
          excluded.incompleteData > 0 &&
            copy.excludedData(excluded.incompleteData),
          failedCount > 0 && copy.failed(failedCount),
        ].map(note =>
          note === false ? null : (
            <Text key={note} style={[styles.help, rtl && styles.rtlText]}>
              {note}
            </Text>
          ),
        )}
        {rows.length === 0 ? null : (
          <>
            <TimingSection
              buckets={buildBolusTimingBuckets(rows)}
              copy={copy}
              rtl={rtl}
            />
            <Text style={[styles.help, rtl && styles.rtlText]}>
              {copy.neutral}
            </Text>
          </>
        )}
      </>
    );
  };

  return (
    <View style={styles.card} testID="meal-history-card">
      <Text
        accessibilityRole="header"
        style={[styles.title, rtl && styles.rtlText]}>
        {matchedByName ? copy.titleByName : copy.titleByFacts}
      </Text>
      <Text style={[styles.help, rtl && styles.rtlText]}>
        {matchedByName ? copy.byName : copy.byFacts}
      </Text>
      {state.status === 'loading' ? (
        <Text style={[styles.body, rtl && styles.rtlText]}>{copy.loading}</Text>
      ) : state.status === 'error' ? (
        <Text style={[styles.error, rtl && styles.rtlText]}>{copy.error}</Text>
      ) : (
        renderReady(state.history, state.failedCount)
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#F4F8FD',
    borderColor: '#BFD5EA',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 16,
    padding: 16,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  title: {color: '#17324D', fontSize: 18, fontWeight: '800'},
  body: {color: '#38526A', fontSize: 14, lineHeight: 21, marginTop: 8},
  help: {color: '#51687D', fontSize: 12, lineHeight: 18, marginTop: 8},
  error: {color: '#8B2C2C', fontSize: 13, lineHeight: 20, marginTop: 8},
  summary: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    gap: 10,
    marginTop: 12,
    padding: 12,
  },
  sample: {color: '#38526A', fontSize: 13, fontWeight: '700', lineHeight: 19},
  summaryLine: {flexDirection: 'row', gap: 12},
  summaryLabel: {
    color: '#38526A',
    fontSize: 13,
    lineHeight: 21,
    width: 84,
  },
  summaryValues: {flex: 1},
  summaryMedian: {
    color: '#17324D',
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 21,
  },
  summaryRange: {color: '#51687D', fontSize: 12, lineHeight: 18},
  row: {
    borderTopColor: '#D5E3EF',
    borderTopWidth: 1,
    marginTop: 14,
    paddingTop: 12,
  },
  rowHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  rowDate: {color: '#17324D', fontSize: 14, fontWeight: '800'},
  rowCarbs: {color: '#38526A', fontSize: 13, fontWeight: '700'},
  rowBody: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
  },
  trace: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    height: TRACE_HEIGHT,
    overflow: 'hidden',
    width: TRACE_WIDTH,
  },
  metrics: {flex: 1, flexDirection: 'row', flexWrap: 'wrap', rowGap: 6},
  metric: {width: '50%'},
  metricLabel: {color: '#51687D', fontSize: 11, lineHeight: 15},
  metricValue: {
    color: '#17324D',
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  rowNote: {color: '#38526A', fontSize: 12, lineHeight: 18, marginTop: 8},
  toggle: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    marginTop: 8,
    minHeight: 44,
  },
  toggleRtl: {alignSelf: 'flex-end'},
  toggleLabel: {color: '#1769AA', fontSize: 14, fontWeight: '800'},
  pressed: {opacity: 0.72},
  section: {
    borderTopColor: '#D5E3EF',
    borderTopWidth: 1,
    marginTop: 14,
    paddingTop: 12,
  },
  sectionTitle: {color: '#17324D', fontSize: 15, fontWeight: '800'},
  bucket: {marginTop: 8},
  bucketLabel: {color: '#17324D', fontSize: 13, fontWeight: '700'},
  bucketValue: {color: '#38526A', fontSize: 13, lineHeight: 19},
});
