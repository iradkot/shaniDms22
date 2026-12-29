import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {
  LOW_CONTEXT_MIN_LOWS,
  localMinuteOfDay,
  type HypoInvestigationEvent,
  type LowContextLabel,
  type LowContextPattern,
  type LowContextSummary,
  type LowTimeBlock,
} from '../../modules/hypoInvestigation';
import type {DestinationLocale} from '../destinations';
import {productUiTokens} from '../ui';

const HOURS = Array.from({length: 24}, (_, hour) => hour);
const TICKS = ['00', '06', '12', '18', '24'] as const;
const MAX_DOTS = 5;

const BLOCK_HOURS: Readonly<Record<LowTimeBlock, readonly [string, string]>> = {
  night: ['00:00', '06:00'],
  morning: ['06:00', '12:00'],
  afternoon: ['12:00', '18:00'],
  evening: ['18:00', '24:00'],
};

const COPY = {
  en: {
    titleDays: (days: number) => `Your lows in the last ${days} days`,
    titlePeriod: 'Your lows in the selected period',
    strip: 'When the lows began',
    stripLabel: (count: number, blocks: string) =>
      `When ${count} lows began, by time of day: ${blocks}`,
    low: 'Low',
    veryLow: 'Very low',
    loading: 'Checking what was recorded around each low…',
    tooFew: (count: number) =>
      `Not enough data to look for patterns: ${count} ${
        count === 1 ? 'low' : 'lows'
      } found, at least ${LOW_CONTEXT_MIN_LOWS} needed.`,
    noRepeat:
      'Among the records that could be checked, nothing repeated often enough to show.',
    unknown: (count: number, total: number) =>
      count === total
        ? `Unknown for insulin: none of the ${total} lows had usable insulin records around them.`
        : count === 1
          ? `1 of ${total} lows had no usable insulin records around it, so it is left out of the insulin counts.`
          : `${count} of ${total} lows had no usable insulin records around them, so they are left out of the insulin counts.`,
    notice:
      'These are things recorded near each other in time. They do not show what caused a low.',
    of: (count: number, total: number) => `${count} of ${total} lows`,
    block: (count: number, total: number, from: string, to: string) =>
      `${
        count === total ? `All ${total}` : `${count} of these ${total}`
      } began between ${from} and ${to}.`,
    labels: {
      'bolus-before': 'Bolus in the 3 h before',
      'stacked-boluses': '2+ boluses in the 3 h before',
      'after-activity': 'Activity ended in the 6 h before',
      'overnight-no-recent-treatment':
        'Night, no bolus or carbs in the 4 h before',
      'rebound-high-after': 'High within 2 h after',
      unknown: 'Insulin records unknown',
    },
  },
  he: {
    titleDays: (days: number) =>
      `אירועי הסוכר הנמוך שלך ב־${days} הימים האחרונים`,
    titlePeriod: 'אירועי הסוכר הנמוך שלך בתקופה שנבחרה',
    strip: 'מתי האירועים התחילו',
    stripLabel: (count: number, blocks: string) =>
      `שעות ההתחלה של ${count} אירועי סוכר נמוך: ${blocks}`,
    low: 'נמוך',
    veryLow: 'נמוך מאוד',
    loading: 'בודק מה נרשם סביב כל אירוע…',
    tooFew: (count: number) =>
      `אין מספיק נתונים לחיפוש דפוסים: ${
        count === 1 ? 'נמצא אירוע אחד' : `נמצאו ${count} אירועים`
      }, ונדרשים לפחות ${LOW_CONTEXT_MIN_LOWS}.`,
    noRepeat: 'ברשומות שניתן היה לבדוק, שום דבר לא חזר מספיק פעמים כדי להציג.',
    unknown: (count: number, total: number) =>
      count === total
        ? `לא ידוע לגבי אינסולין: לאף אחד מ־${total} האירועים אין רשומות אינסולין שמישות בסביבתו.`
        : count === 1
          ? `לאירוע אחד מתוך ${total} אין רשומות אינסולין שמישות בסביבתו, ולכן הוא לא נכלל בספירות האינסולין.`
          : `ל־${count} מתוך ${total} האירועים אין רשומות אינסולין שמישות בסביבתם, ולכן הם לא נכללים בספירות האינסולין.`,
    notice: 'אלה דברים שנרשמו בסמיכות זמן. הם אינם מראים מה גרם לסוכר הנמוך.',
    of: (count: number, total: number) => `${count} מתוך ${total} אירועים`,
    block: (count: number, total: number, from: string, to: string) =>
      `${
        count === total ? `כל ה־${total}` : `${count} מתוך ${total} אלה`
      } התחילו בין ${from} ל־${to}.`,
    labels: {
      'bolus-before': 'בולוס ב־3 השעות שלפני',
      'stacked-boluses': '2 בולוסים או יותר ב־3 השעות שלפני',
      'after-activity': 'פעילות הסתיימה ב־6 השעות שלפני',
      'overnight-no-recent-treatment':
        'לילה, ללא בולוס או פחמימות ב־4 השעות שלפני',
      'rebound-high-after': 'סוכר גבוה תוך שעתיים אחרי',
      unknown: 'רשומות אינסולין לא ידועות',
    },
  },
} as const;

const sentence = (
  pattern: LowContextPattern,
  locale: DestinationLocale,
  highThresholdMgDl: number,
): string => {
  const of = COPY[locale].of(pattern.count, pattern.checkedCount);
  if (locale === 'he') {
    switch (pattern.fact) {
      case 'bolus-before':
        return `לפני ${of} נרשם בולוס של יחידה אחת או יותר, בטווח של 3 שעות.`;
      case 'stacked-boluses':
        return `לפני ${of} נרשמו שני בולוסים או יותר, של יחידה אחת לפחות כל אחד, בטווח של 3 שעות.`;
      case 'after-activity':
        return `לפני ${of} הסתיימה פעילות שנרשמה ביומן, בטווח של 6 שעות.`;
      case 'overnight-no-recent-treatment':
        return `${of} התחילו בין 00:00 ל־06:00, בלי שנרשמו בולוס או פחמימות ב־4 השעות שלפני.`;
      case 'rebound-high-after':
        return `אחרי ${of} נרשמה קריאה מעל ${highThresholdMgDl} mg/dL, בתוך שעתיים.`;
    }
  }
  switch (pattern.fact) {
    case 'bolus-before':
      return `A bolus of 1 U or more was recorded within 3 hours before ${of}.`;
    case 'stacked-boluses':
      return `Two or more boluses of at least 1 U each were recorded within 3 hours before ${of}.`;
    case 'after-activity':
      return `An activity in the journal ended within 6 hours before ${of}.`;
    case 'overnight-no-recent-treatment':
      return `${of} began between 00:00 and 06:00 with no bolus or carbs recorded in the 4 hours before.`;
    case 'rebound-high-after':
      return `A reading above ${highThresholdMgDl} mg/dL was recorded within 2 hours after ${of}.`;
  }
};

/** Dots stack by start hour, so lows at the same time stay countable. */
const DayStrip = ({
  events,
  locale,
  summary,
}: {
  readonly events: readonly HypoInvestigationEvent[];
  readonly locale: DestinationLocale;
  readonly summary: LowContextSummary;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const byHour = HOURS.map(hour =>
    events
      .filter(
        event => Math.floor(localMinuteOfDay(event.startMs) / 60) === hour,
      )
      // Very lows sit at the baseline and survive the display cap.
      .sort((left, right) => left.nadirMgDl - right.nadirMgDl),
  );
  const blocks = (Object.keys(BLOCK_HOURS) as LowTimeBlock[])
    .map(block => `${BLOCK_HOURS[block].join('–')}: ${summary.byBlock[block]}`)
    .join(', ');
  return (
    <View
      accessible
      accessibilityLabel={copy.stripLabel(events.length, blocks)}
      testID="low-patterns-strip">
      <View style={[styles.stripHeader, rtl && styles.rowReverse]}>
        <Text style={styles.stripTitle}>{copy.strip}</Text>
        <View style={[styles.legend, rtl && styles.rowReverse]}>
          <View style={[styles.dot, styles.lowDot]} />
          <Text style={styles.legendText}>{copy.low}</Text>
          <View style={[styles.dot, styles.veryLowDot]} />
          <Text style={styles.legendText}>{copy.veryLow}</Text>
        </View>
      </View>
      {/* The time axis runs left to right in both languages, like the charts. */}
      <View style={styles.strip}>
        {byHour.map((hourEvents, hour) => (
          <View key={hour} style={[styles.hour, hour < 6 && styles.nightHour]}>
            {hourEvents.length > MAX_DOTS ? (
              <Text style={styles.more}>+{hourEvents.length - MAX_DOTS}</Text>
            ) : null}
            {hourEvents
              .slice(0, MAX_DOTS)
              .reverse()
              .map(event => (
                <View
                  key={event.id}
                  style={[
                    styles.dot,
                    event.severity === 'very-low'
                      ? styles.veryLowDot
                      : styles.lowDot,
                  ]}
                />
              ))}
          </View>
        ))}
      </View>
      <View style={styles.ticks}>
        {TICKS.map(tick => (
          <Text key={tick} style={styles.tick}>
            {tick}
          </Text>
        ))}
      </View>
    </View>
  );
};

export interface LowPatternsCardProps {
  readonly locale: DestinationLocale;
  readonly events: readonly HypoInvestigationEvent[];
  readonly summary: LowContextSummary;
  readonly loading: boolean;
  /** Undefined for a period opened from another screen. */
  readonly rangeDays: number | undefined;
  readonly highThresholdMgDl: number;
}

export const LowPatternsCard = ({
  locale,
  events,
  summary,
  loading,
  rangeDays,
  highThresholdMgDl,
}: LowPatternsCardProps) => {
  const copy = COPY[locale];
  const align = locale === 'he' && styles.rtlText;
  const enough = summary.status === 'ready';
  return (
    <View style={styles.card} testID="low-patterns-card">
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {rangeDays === undefined ? copy.titlePeriod : copy.titleDays(rangeDays)}
      </Text>
      <DayStrip events={events} locale={locale} summary={summary} />
      {!enough ? (
        <Text style={[styles.body, align]} testID="low-patterns-not-enough">
          {copy.tooFew(summary.lowCount)}
        </Text>
      ) : loading ? (
        <Text style={[styles.body, align]} testID="low-patterns-loading">
          {copy.loading}
        </Text>
      ) : (
        <>
          {summary.top.map(pattern => (
            <View
              key={pattern.fact}
              style={styles.pattern}
              testID={`low-pattern-${pattern.fact}`}>
              <Text style={[styles.sentence, align]}>
                {sentence(pattern, locale, highThresholdMgDl)}
              </Text>
              {pattern.dominantBlock === undefined ||
              pattern.fact === 'overnight-no-recent-treatment' ? null : (
                <Text style={[styles.detail, align]}>
                  {copy.block(
                    pattern.byBlock[pattern.dominantBlock],
                    pattern.count,
                    ...BLOCK_HOURS[pattern.dominantBlock],
                  )}
                </Text>
              )}
            </View>
          ))}
          {summary.top.length === 0 ? (
            <Text style={[styles.body, align]} testID="low-patterns-none">
              {copy.noRepeat}
            </Text>
          ) : null}
          {summary.unknownCount === 0 ? null : (
            <Text
              style={[styles.detail, styles.unknownNote, align]}
              testID="low-patterns-unknown">
              {copy.unknown(summary.unknownCount, summary.lowCount)}
            </Text>
          )}
          <Text style={[styles.notice, align]}>{copy.notice}</Text>
        </>
      )}
    </View>
  );
};

export const LowContextChips = ({
  labels,
  locale,
}: {
  readonly labels: readonly LowContextLabel[];
  readonly locale: DestinationLocale;
}) =>
  labels.length === 0 ? null : (
    <View style={[styles.chips, locale === 'he' && styles.rowReverse]}>
      {labels
        // "2+ boluses" already says that there was a bolus.
        .filter(
          label =>
            label !== 'bolus-before' || !labels.includes('stacked-boluses'),
        )
        .map(label => (
          <View
            key={label}
            style={[styles.chip, label === 'unknown' && styles.unknownChip]}
            testID={`low-chip-${label}`}>
            <Text style={[styles.chipText, locale === 'he' && styles.rtlText]}>
              {COPY[locale].labels[label]}
            </Text>
          </View>
        ))}
    </View>
  );

const styles = StyleSheet.create({
  rowReverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  card: {
    backgroundColor: productUiTokens.colors.surface,
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.featuredCard,
    borderWidth: 1,
    marginTop: productUiTokens.spacing.lg,
    padding: productUiTokens.spacing.lg,
  },
  title: {
    color: productUiTokens.colors.text,
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 24,
  },
  stripHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: productUiTokens.spacing.sm,
  },
  stripTitle: {color: productUiTokens.colors.textMuted, fontSize: 13},
  legend: {alignItems: 'center', flexDirection: 'row', gap: 5},
  legendText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 12,
    marginHorizontal: 2,
  },
  strip: {
    borderBottomColor: '#9AA7B4',
    borderBottomWidth: 1,
    flexDirection: 'row',
    height: 74,
    marginTop: productUiTokens.spacing.sm,
  },
  hour: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    justifyContent: 'flex-end',
    paddingBottom: 3,
  },
  nightHour: {backgroundColor: '#EEF2F8'},
  dot: {borderRadius: 5, height: 9, width: 9},
  lowDot: {backgroundColor: '#FFFFFF', borderColor: '#C2570C', borderWidth: 2},
  veryLowDot: {backgroundColor: '#B42318'},
  more: {color: productUiTokens.colors.textMuted, fontSize: 9},
  ticks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  tick: {color: productUiTokens.colors.textMuted, fontSize: 11},
  body: {
    color: productUiTokens.colors.textMuted,
    fontSize: 15,
    lineHeight: 21,
    marginTop: productUiTokens.spacing.md,
  },
  pattern: {marginTop: productUiTokens.spacing.md},
  sentence: {
    color: productUiTokens.colors.text,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 23,
  },
  detail: {
    color: productUiTokens.colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  unknownNote: {marginTop: productUiTokens.spacing.lg},
  notice: {
    borderTopColor: productUiTokens.colors.border,
    borderTopWidth: 1,
    color: productUiTokens.colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: productUiTokens.spacing.md,
    paddingTop: productUiTokens.spacing.md,
  },
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10},
  chip: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D6C3B0',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  unknownChip: {borderStyle: 'dashed'},
  chipText: {color: productUiTokens.colors.text, fontSize: 12, lineHeight: 17},
});
