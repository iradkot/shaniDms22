import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {
  EVALUATION_WINDOW_DAYS,
  MINIMUM_EVALUATION_DAYS,
  type LoopChangeContext,
  type LoopChangeEvaluation,
  type LoopChangeMetric,
  type LoopChangeMetricEvaluation,
  type LoopChangeOutcome,
} from '../../modules/loopChanges';
import type {TrendsRangeThresholds} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';
import {productUiTokens} from '../ui';
import type {LoopChangeEvaluationState} from './useLoopChangeEvaluations';

const COPY = {
  en: {
    outcome: {
      'lows-increased': 'More lows after',
      'lows-decreased': 'Fewer lows after',
      'no-clear-difference': 'No clear difference in lows',
      'not-enough-data': 'Not enough data yet',
    },
    loading: 'Comparing days…',
    failed: 'This comparison could not be loaded.',
    timeInRange: 'Time in range',
    below: (value: number) => `Time below ${value}`,
    meanGlucose: 'Mean glucose',
    points: 'points',
    range: (low: string, high: string) => `Plausible range ${low} to ${high}`,
    within: 'within normal day-to-day variation',
    beyond: 'larger than normal day-to-day variation',
    days: (before: number, after: number) =>
      `${before} days before · ${after} days after`,
    coverage: (before: string, after: string) =>
      `Coverage ${before} before · ${after} after`,
    minimum: `A comparison needs at least ${MINIMUM_EVALUATION_DAYS} full days on each side with 70% coverage. The day of the change is not counted.`,
    basis: `Up to ${EVALUATION_WINDOW_DAYS} full days on each side, one value per day. Days under 70% coverage and the day of the change are left out.`,
    settling: (days: number) =>
      `Settling period: this change is ${
        days === 0 ? 'less than a day' : days === 1 ? '1 day' : `${days} days`
      } old.`,
    stacked: (count: number) =>
      `${
        count === 1
          ? 'Another change was'
          : `${count} other changes were`
      } recorded within ${EVALUATION_WINDOW_DAYS} days. Changes this close together cannot be told apart.`,
    unknownHistory:
      'This comparison starts before the history shown, so earlier changes may be missing.',
  },
  he: {
    outcome: {
      'lows-increased': 'יותר ערכים נמוכים אחרי',
      'lows-decreased': 'פחות ערכים נמוכים אחרי',
      'no-clear-difference': 'אין הבדל ברור בערכים הנמוכים',
      'not-enough-data': 'אין עדיין מספיק נתונים',
    },
    loading: 'משווה בין הימים…',
    failed: 'לא הצלחנו לטעון את ההשוואה הזו.',
    timeInRange: 'זמן בטווח',
    below: (value: number) => `זמן מתחת ל־${value}`,
    meanGlucose: 'ממוצע סוכר',
    points: 'נק׳ אחוז',
    range: (low: string, high: string) => `טווח סביר: ${low} עד ${high}`,
    within: 'בתוך השונות הרגילה בין ימים',
    beyond: 'גדול מהשונות הרגילה בין ימים',
    days: (before: number, after: number) =>
      `${before} ימים לפני · ${after} ימים אחרי`,
    coverage: (before: string, after: string) =>
      `כיסוי ${before} לפני · ${after} אחרי`,
    minimum: `להשוואה דרושים לפחות ${MINIMUM_EVALUATION_DAYS} ימים מלאים בכל צד עם כיסוי של 70%. יום השינוי אינו נספר.`,
    basis: `עד ${EVALUATION_WINDOW_DAYS} ימים מלאים בכל צד, ערך אחד לכל יום. ימים עם כיסוי נמוך מ־70% ויום השינוי עצמו אינם נכללים.`,
    settling: (days: number) =>
      `תקופת התייצבות: ${
        days === 0
          ? 'עבר פחות מיום'
          : days === 1
          ? 'עבר יום אחד'
          : days === 2
          ? 'עברו יומיים'
          : `עברו ${days} ימים`
      } מאז השינוי.`,
    stacked: (count: number) =>
      `${
        count === 1 ? 'תועד שינוי נוסף' : `תועדו עוד ${count} שינויים`
      } בטווח של ${EVALUATION_WINDOW_DAYS} ימים. אי אפשר להבחין בין שינויים כל כך סמוכים.`,
    unknownHistory:
      'ההשוואה מתחילה לפני ההיסטוריה המוצגת, ולכן ייתכן שחסרים שינויים מוקדמים יותר.',
  },
} as const;

type Tone = 'neutral' | 'caution' | 'alert' | 'positive';

const TONES: Record<Tone, {readonly text: string; readonly fill: string}> = {
  neutral: {text: '#40505F', fill: '#E9EEF3'},
  caution: {text: '#7A4B00', fill: '#FCEFD5'},
  alert: {text: productUiTokens.colors.danger, fill: '#FBE6E4'},
  positive: {text: '#1C6243', fill: '#E0F2E8'},
};

const OUTCOME_SYMBOL: Record<LoopChangeOutcome, string> = {
  'lows-increased': '▲',
  'lows-decreased': '▼',
  'no-clear-difference': '≈',
  'not-enough-data': '…',
};

const evaluationTone = (
  result: LoopChangeEvaluation,
  context: LoopChangeContext,
): Tone => {
  switch (result.outcome) {
    case 'lows-increased':
      return result.metrics.belowTarget.withinVariation &&
        result.metrics.veryLow.withinVariation
        ? 'caution'
        : 'alert';
    case 'lows-decreased':
      // With another change nearby, fewer lows is not shown as good news.
      return context.nearbyChangeCount > 0 ? 'neutral' : 'positive';
    case 'no-clear-difference':
    case 'not-enough-data':
      return 'neutral';
  }
};

/** Keeps signs and units in order inside right-to-left sentences. */
const isolate = (value: string): string => `\u2066${value}\u2069`;
const signedNumber = (value: number): string =>
  isolate(
    `${value > 0 ? '+' : value < 0 ? '−' : ''}${Number(
      Math.abs(value).toFixed(1),
    )}`,
  );
const percent = (value: number): string => isolate(`${Math.round(value)}%`);

const MINIMUM_BAR_EXTENT: Record<LoopChangeMetric, number> = {
  timeInRange: 10,
  belowTarget: 5,
  veryLow: 5,
  meanGlucose: 20,
};

const IntervalBar = ({
  metric,
  value,
  testID,
}: {
  readonly metric: LoopChangeMetric;
  readonly value: LoopChangeMetricEvaluation;
  readonly testID: string;
}) => {
  const extent = Math.max(
    MINIMUM_BAR_EXTENT[metric],
    Math.ceil(
      Math.max(
        Math.abs(value.plausibleLow),
        Math.abs(value.plausibleHigh),
        Math.abs(value.difference),
      ) * 1.1,
    ),
  );
  const position = (point: number): number =>
    ((point + extent) / (2 * extent)) * 100;
  const low = position(value.plausibleLow);
  const high = position(value.plausibleHigh);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}>
      {/* The number line runs left to right in both languages. */}
      <View style={styles.bar}>
        <View style={styles.barTrack} />
        <View
          style={[
            styles.barRange,
            {left: `${low}%`, width: `${Math.max(high - low, 1)}%`},
          ]}
        />
        <View style={styles.barZero} />
        <View
          style={[styles.barPoint, {left: `${position(value.difference)}%`}]}
        />
      </View>
      <View style={styles.barLabels}>
        <Text style={styles.barLabel}>{signedNumber(-extent)}</Text>
        <Text style={styles.barLabel}>0</Text>
        <Text style={styles.barLabel}>{signedNumber(extent)}</Text>
      </View>
    </View>
  );
};

const MetricRow = ({
  metric,
  value,
  label,
  unit,
  locale,
  testID,
}: {
  readonly metric: LoopChangeMetric;
  readonly value: LoopChangeMetricEvaluation;
  readonly label: string;
  readonly unit: string;
  readonly locale: DestinationLocale;
  readonly testID: string;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  return (
    <View style={styles.metric} testID={testID}>
      <View style={[styles.metricHeader, rtl && styles.rowReverse]}>
        <Text style={[styles.metricLabel, rtl && styles.rtlText]}>{label}</Text>
        <Text style={[styles.metricValue, rtl && styles.rtlText]}>
          {signedNumber(value.difference)} {unit}
        </Text>
      </View>
      <IntervalBar metric={metric} testID={`${testID}-bar`} value={value} />
      <Text style={[styles.muted, rtl && styles.rtlText]}>
        {copy.range(
          signedNumber(value.plausibleLow),
          signedNumber(value.plausibleHigh),
        )}
        {' · '}
        {value.withinVariation ? copy.within : copy.beyond}
      </Text>
    </View>
  );
};

export interface LoopChangeEvaluationCardProps {
  readonly state: LoopChangeEvaluationState | undefined;
  readonly context: LoopChangeContext;
  readonly thresholds: TrendsRangeThresholds;
  readonly locale: DestinationLocale;
  readonly testID: string;
  readonly detailed?: boolean;
}

/** Verdict on lows first, then how large each difference plausibly is. */
export const LoopChangeEvaluationCard = ({
  state,
  context,
  thresholds,
  locale,
  testID,
  detailed = false,
}: LoopChangeEvaluationCardProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const textStyle = [styles.muted, rtl && styles.rtlText];
  const result = state?.kind === 'ready' ? state.result : undefined;
  const tone = TONES[result ? evaluationTone(result, context) : 'neutral'];
  const row = (metric: LoopChangeMetric, label: string, unit: string) =>
    result?.metrics ? (
      <MetricRow
        key={metric}
        label={label}
        locale={locale}
        metric={metric}
        testID={`${testID}-${metric}`}
        unit={unit}
        value={result.metrics[metric]}
      />
    ) : null;

  return (
    <View style={[styles.root, detailed && styles.detailed]} testID={testID}>
      {state === undefined ? null : state.kind === 'loading' ? (
        <Text style={textStyle}>{copy.loading}</Text>
      ) : state.kind === 'error' ? (
        <Text style={textStyle}>{copy.failed}</Text>
      ) : (
        <>
          <View
            style={[
              styles.chip,
              rtl && styles.chipRtl,
              {backgroundColor: tone.fill},
            ]}
            testID={`${testID}-chip`}>
            <Text
              style={[
                styles.chipText,
                rtl && styles.rtlText,
                {color: tone.text},
              ]}>
              {OUTCOME_SYMBOL[state.result.outcome]}{' '}
              {copy.outcome[state.result.outcome]}
            </Text>
          </View>
          <Text style={textStyle}>
            {copy.days(state.result.before.days, state.result.after.days)}
          </Text>
          <Text style={textStyle}>
            {copy.coverage(
              percent(state.result.before.coveragePercent),
              percent(state.result.after.coveragePercent),
            )}
          </Text>
          {row(
            'belowTarget',
            copy.below(thresholds.targetMinMgDl),
            copy.points,
          )}
          {detailed
            ? row(
                'veryLow',
                copy.below(thresholds.veryLowMaxMgDl),
                copy.points,
              )
            : null}
          {row('timeInRange', copy.timeInRange, copy.points)}
          {detailed ? row('meanGlucose', copy.meanGlucose, 'mg/dL') : null}
          {state.result.metrics === undefined ? (
            <Text style={textStyle}>{copy.minimum}</Text>
          ) : detailed ? (
            <Text style={[...textStyle, styles.basis]}>{copy.basis}</Text>
          ) : null}
        </>
      )}
      {context.settling || context.nearbyChangeCount > 0 ? (
        <View
          style={[styles.note, rtl && styles.noteRtl]}
          testID={`${testID}-settling`}>
          {context.settling ? (
            <Text style={[styles.noteText, rtl && styles.rtlText]}>
              {copy.settling(context.daysSinceChange)}
            </Text>
          ) : null}
          {context.nearbyChangeCount > 0 ? (
            <Text style={[styles.noteText, rtl && styles.rtlText]}>
              {copy.stacked(context.nearbyChangeCount)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {detailed && !context.historyCoversWindow ? (
        <Text style={textStyle} testID={`${testID}-history-limit`}>
          {copy.unknownHistory}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {marginTop: productUiTokens.spacing.sm},
  detailed: {
    backgroundColor: productUiTokens.colors.surface,
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.card,
    borderWidth: 1,
    marginTop: productUiTokens.spacing.lg,
    padding: productUiTokens.spacing.lg,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  chip: {
    alignSelf: 'flex-start',
    borderRadius: productUiTokens.radii.pill,
    marginBottom: productUiTokens.spacing.xs,
    paddingHorizontal: productUiTokens.spacing.md,
    paddingVertical: 6,
  },
  chipRtl: {alignSelf: 'flex-end'},
  chipText: {fontSize: 13, fontWeight: '800'},
  muted: {
    color: productUiTokens.colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
  },
  basis: {marginTop: productUiTokens.spacing.md},
  metric: {marginTop: productUiTokens.spacing.md},
  metricHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  metricLabel: {
    color: productUiTokens.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  metricValue: {
    color: productUiTokens.colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  bar: {direction: 'ltr', height: 18, marginTop: productUiTokens.spacing.xs},
  barTrack: {
    backgroundColor: '#E9EEF3',
    borderRadius: 3,
    height: 6,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 6,
  },
  barRange: {
    backgroundColor: '#8DB9DC',
    borderRadius: 3,
    height: 6,
    position: 'absolute',
    top: 6,
  },
  barZero: {
    backgroundColor: productUiTokens.colors.textMuted,
    height: 18,
    left: '50%',
    marginLeft: -0.5,
    position: 'absolute',
    top: 0,
    width: 1,
  },
  barPoint: {
    backgroundColor: productUiTokens.colors.action,
    borderColor: productUiTokens.colors.surface,
    borderRadius: 6,
    borderWidth: 2,
    height: 12,
    marginLeft: -6,
    position: 'absolute',
    top: 3,
    width: 12,
  },
  barLabels: {
    direction: 'ltr',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  barLabel: {color: productUiTokens.colors.textMuted, fontSize: 10},
  note: {
    borderColor: '#D79A2B',
    borderLeftWidth: 3,
    marginTop: productUiTokens.spacing.md,
    paddingLeft: productUiTokens.spacing.sm,
  },
  noteRtl: {
    borderLeftWidth: 0,
    borderRightWidth: 3,
    paddingLeft: 0,
    paddingRight: productUiTokens.spacing.sm,
  },
  noteText: {
    color: productUiTokens.colors.text,
    fontSize: 12,
    lineHeight: 18,
  },
});
