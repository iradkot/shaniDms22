import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {
  WEEKLY_REVIEW_BLOCKS,
  type WeeklyReview,
  type WeeklyReviewBlockId,
  type WeeklyReviewImprovement,
  type WeeklyReviewWorthALook,
} from '../../modules/weeklyReview';

type Locale = 'en' | 'he';

/** Keeps clock ranges and amounts readable inside a Hebrew sentence. */
const ltr = (value: string): string => `\u2066${value}\u2069`;
const mgDl = (value: number): string => ltr(`${value} mg/dL`);
const clock = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;
const hoursOf = (id: WeeklyReviewBlockId): string => {
  const block = WEEKLY_REVIEW_BLOCKS.find(item => item.id === id)!;
  return ltr(`${clock(block.startHour)}–${clock(block.endHour)}`);
};

const DURING = {
  en: {
    night: 'at night',
    morning: 'in the mornings',
    afternoon: 'in the afternoons',
    evening: 'in the evenings',
  },
  he: {
    night: 'בלילות',
    morning: 'בבקרים',
    afternoon: 'בשעות הצהריים',
    evening: 'בערבים',
  },
} as const;

const COPY = {
  en: {
    title: 'Your week in review',
    subtitle: 'Last 7 complete days, next to the 7 before',
    win: 'What improved',
    look: 'Worth a look',
    blocks: {
      night: 'Night',
      morning: 'Morning',
      afternoon: 'Afternoon',
      evening: 'Evening',
    },
    improvementTitle: (item: WeeklyReviewImprovement) =>
      item.kind === 'less-time-below'
        ? `Less time low ${DURING.en[item.block]}`
        : `More time in range ${DURING.en[item.block]}`,
    improvementDetail: (item: WeeklyReviewImprovement, low: number) =>
      `${
        item.kind === 'less-time-below'
          ? `Time below ${mgDl(low)}`
          : 'Time in range'
      } went from ${item.previousPercent}% to ${item.currentPercent}%.`,
    noImprovement: 'No large improvement stood out between these two weeks.',
    lookTitle: (item: WeeklyReviewWorthALook) =>
      item.kind === 'time-below'
        ? `Time spent low ${DURING.en[item.block]}`
        : `Time spent high ${DURING.en[item.block]}`,
    lookDetail: (item: WeeklyReviewWorthALook, low: number, high: number) =>
      `${item.percent}% of readings were ${
        item.kind === 'time-below'
          ? `below ${mgDl(low)}`
          : `above ${mgDl(high)}`
      }, seen on ${item.days} of ${item.daysWithData} days.`,
    noLook: 'No repeated pattern stood out this week.',
    question: (item: WeeklyReviewWorthALook, low: number, high: number) =>
      `Over the last 7 days, ${item.percent}% of readings between ${hoursOf(
        item.block,
      )} were ${
        item.kind === 'time-below'
          ? `below ${mgDl(low)}`
          : `above ${mgDl(high)}`
      }, on ${item.days} of ${
        item.daysWithData
      } days. What patterns do you see in the data around those hours?`,
    ask: 'Ask about this in chat',
    openChat: 'Open chat',
    strip: 'Time in range by part of the day',
    before: 'Week before',
    after: 'Last 7 days',
    was: 'was',
    noData: 'no data',
    unavailableTitle: 'Not enough data for a weekly review yet',
    unavailable: (minimum: number) =>
      `Each of the two weeks needs at least ${minimum}% sensor coverage.`,
    evidence: (days: number, coverage: number) =>
      `${days}/7 days, ${coverage}% coverage`,
    disclaimer:
      'These are observations from sensor readings. They do not show a cause.',
  },
  he: {
    title: 'השבוע שלך במבט',
    subtitle: '7 הימים המלאים האחרונים, לצד 7 הימים שלפניהם',
    win: 'מה השתפר',
    look: 'שווה מבט',
    blocks: {
      night: 'לילה',
      morning: 'בוקר',
      afternoon: 'צהריים',
      evening: 'ערב',
    },
    improvementTitle: (item: WeeklyReviewImprovement) =>
      item.kind === 'less-time-below'
        ? `פחות זמן נמוך ${DURING.he[item.block]}`
        : `יותר זמן בטווח ${DURING.he[item.block]}`,
    improvementDetail: (item: WeeklyReviewImprovement, low: number) =>
      item.kind === 'less-time-below'
        ? `הזמן מתחת ל־${mgDl(low)} ירד מ־${item.previousPercent}% ל־${
            item.currentPercent
          }%.`
        : `הזמן בטווח עלה מ־${item.previousPercent}% ל־${item.currentPercent}%.`,
    noImprovement: 'לא בלט שיפור גדול בין שני השבועות.',
    lookTitle: (item: WeeklyReviewWorthALook) =>
      item.kind === 'time-below'
        ? `זמן בערכים נמוכים ${DURING.he[item.block]}`
        : `זמן בערכים גבוהים ${DURING.he[item.block]}`,
    lookDetail: (item: WeeklyReviewWorthALook, low: number, high: number) =>
      `${item.percent}% מהקריאות היו ${
        item.kind === 'time-below' ? `מתחת ל־${mgDl(low)}` : `מעל ${mgDl(high)}`
      }, ב־${item.days} מתוך ${item.daysWithData} ימים.`,
    noLook: 'לא בלט השבוע דפוס שחוזר על עצמו.',
    question: (item: WeeklyReviewWorthALook, low: number, high: number) =>
      `ב־7 הימים האחרונים, ${item.percent}% מהקריאות בשעות ${hoursOf(
        item.block,
      )} היו ${
        item.kind === 'time-below' ? `מתחת ל־${mgDl(low)}` : `מעל ${mgDl(high)}`
      }, ב־${item.days} מתוך ${
        item.daysWithData
      } ימים. אילו דפוסים רואים בנתונים סביב השעות האלה?`,
    ask: 'לשאול על זה בצ׳אט',
    openChat: 'פתיחת צ׳אט',
    strip: 'זמן בטווח לפי חלקי היום',
    before: 'השבוע שלפני',
    after: '7 הימים האחרונים',
    was: 'היה',
    noData: 'אין נתונים',
    unavailableTitle: 'עדיין אין מספיק נתונים לסיכום שבועי',
    unavailable: (minimum: number) =>
      `בכל אחד משני השבועות נדרש כיסוי חיישן של ${minimum}% לפחות.`,
    evidence: (days: number, coverage: number) =>
      `${ltr(`${days}/7`)} ימים, כיסוי ${coverage}%`,
    disclaimer: 'אלה תצפיות מקריאות החיישן. הן אינן מראות מה הסיבה.',
  },
};

export interface WeeklyReviewCardProps {
  readonly locale: Locale;
  readonly review: WeeklyReview;
  /** Opens chat with this editable question already written. */
  readonly onAskChat?: ((question: string) => void) | undefined;
  /** Used only when the host cannot pass a question to chat. */
  readonly onOpenChat?: (() => void) | undefined;
}

export function WeeklyReviewCard({
  locale,
  review,
  onAskChat,
  onOpenChat,
}: WeeklyReviewCardProps) {
  const c = COPY[locale];
  const rtl = locale === 'he' && s.rtl;
  const reverse = locale === 'he' && s.reverse;
  const {targetMinMgDl: low, targetMaxMgDl: high} = review.thresholds;
  const evidence = (
    <View style={s.evidence}>
      {[
        {label: c.after, week: review.current},
        {label: c.before, week: review.previous},
      ].map(({label, week}) => (
        <Text key={label} style={[s.note, rtl]}>
          {label}:{' '}
          {c.evidence(week.daysWithData, Math.floor(week.coveragePercent))}
        </Text>
      ))}
    </View>
  );
  const header = (
    <View>
      <Text accessibilityRole="header" style={[s.title, rtl]}>
        {c.title}
      </Text>
      <Text style={[s.note, rtl]}>{c.subtitle}</Text>
    </View>
  );
  if (review.status === 'unavailable') {
    return (
      <View style={s.card} testID="weekly-review-unavailable">
        {header}
        <Text style={[s.findingTitle, rtl]}>{c.unavailableTitle}</Text>
        <Text style={[s.detail, rtl]}>
          {c.unavailable(review.minimumCoveragePercent)}
        </Text>
        {evidence}
      </View>
    );
  }
  const {improvement, worthALook, blocks} = review;
  const ask = worthALook && (onAskChat || onOpenChat);
  return (
    <View style={s.card} testID="weekly-review-card">
      {header}
      <View style={[s.finding, s.win]} testID="weekly-review-improvement">
        <Text style={[s.eyebrow, s.winInk, rtl]}>{c.win}</Text>
        {improvement ? (
          <>
            <Text style={[s.findingTitle, rtl]}>
              {c.improvementTitle(improvement)}
            </Text>
            <Text style={[s.detail, rtl]}>
              {c.improvementDetail(improvement, low)}
            </Text>
          </>
        ) : (
          <Text style={[s.detail, rtl]}>{c.noImprovement}</Text>
        )}
      </View>
      <View style={[s.finding, s.look]} testID="weekly-review-worth-a-look">
        <Text style={[s.eyebrow, s.lookInk, rtl]}>{c.look}</Text>
        {worthALook ? (
          <>
            <Text style={[s.findingTitle, rtl]}>{c.lookTitle(worthALook)}</Text>
            <Text style={[s.detail, rtl]}>
              {c.lookDetail(worthALook, low, high)}
            </Text>
          </>
        ) : (
          <Text style={[s.detail, rtl]}>{c.noLook}</Text>
        )}
        {ask && worthALook ? (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              onAskChat
                ? onAskChat(c.question(worthALook, low, high))
                : onOpenChat?.()
            }
            style={({pressed}) => [s.button, pressed && s.pressed]}
            testID="weekly-review-ask">
            <Text style={s.buttonText}>{onAskChat ? c.ask : c.openChat}</Text>
          </Pressable>
        ) : null}
      </View>
      <View>
        <Text style={[s.stripTitle, rtl]}>{c.strip}</Text>
        <View style={[s.legend, reverse]}>
          {[
            {label: c.before, color: s.beforeBar},
            {label: c.after, color: s.afterBar},
          ].map(item => (
            <View key={item.label} style={[s.legendItem, reverse]}>
              <View style={[s.swatch, item.color]} />
              <Text style={[s.note, rtl]}>{item.label}</Text>
            </View>
          ))}
        </View>
        {/* Time runs left to right, like the other Home charts. */}
        <View style={s.strip} testID="weekly-review-strip">
          {blocks.map(block => {
            const now = block.current.ranges?.inRangePercent;
            const before = block.previous.ranges?.inRangePercent;
            const value = (percent: number | undefined): string =>
              percent === undefined ? c.noData : `${Math.round(percent)}%`;
            return (
              <View
                key={block.id}
                accessible
                accessibilityLabel={`${c.blocks[block.id]}, ${c.strip}. ${
                  c.after
                }: ${value(now)}. ${c.before}: ${value(before)}`}
                style={s.column}
                testID={`weekly-review-block-${block.id}`}>
                <View style={s.track}>
                  {[
                    {key: 'before', percent: before, style: s.beforeBar},
                    {key: 'after', percent: now, style: s.afterBar},
                  ].map(bar => (
                    <View
                      key={bar.key}
                      style={[
                        s.bar,
                        bar.style,
                        {height: Math.max(2, ((bar.percent ?? 0) / 100) * 56)},
                      ]}
                    />
                  ))}
                </View>
                <Text style={s.value}>{value(now)}</Text>
                <Text style={[s.small, locale === 'he' && s.rtlCenter]}>
                  {c.was} {value(before)}
                </Text>
                <Text style={s.blockLabel}>{c.blocks[block.id]}</Text>
                <Text style={s.small}>{hoursOf(block.id)}</Text>
              </View>
            );
          })}
        </View>
      </View>
      {evidence}
      <Text style={[s.note, rtl]}>{c.disclaimer}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E8EE',
    borderRadius: 22,
    borderWidth: 1,
    gap: 12,
    padding: 18,
    width: '100%',
  },
  title: {color: '#18354B', fontSize: 20, fontWeight: '700', lineHeight: 28},
  note: {color: '#5C6875', fontSize: 12, lineHeight: 18},
  finding: {borderRadius: 16, gap: 4, padding: 14},
  win: {backgroundColor: '#EAF7F1'},
  look: {backgroundColor: '#FFF6E8'},
  eyebrow: {fontSize: 12, fontWeight: '700', lineHeight: 18},
  winInk: {color: '#0B6B50'},
  lookInk: {color: '#85500F'},
  findingTitle: {
    color: '#253B4C',
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 25,
  },
  detail: {color: '#445869', fontSize: 14, lineHeight: 22},
  button: {
    alignItems: 'center',
    backgroundColor: '#1769AA',
    borderRadius: 13,
    justifyContent: 'center',
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  buttonText: {color: '#FFFFFF', fontSize: 14, fontWeight: '700'},
  pressed: {opacity: 0.7},
  stripTitle: {
    color: '#253B4C',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 22,
  },
  legend: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2},
  legendItem: {alignItems: 'center', flexDirection: 'row', gap: 6},
  swatch: {borderRadius: 3, height: 10, width: 10},
  strip: {flexDirection: 'row', gap: 6, marginTop: 10},
  column: {alignItems: 'center', flex: 1, minWidth: 0},
  track: {
    alignItems: 'flex-end',
    borderBottomColor: '#DCE5EC',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 2,
    height: 57,
    justifyContent: 'center',
    width: '100%',
  },
  bar: {borderTopLeftRadius: 4, borderTopRightRadius: 4, width: 16},
  beforeBar: {backgroundColor: '#B4C4D1'},
  afterBar: {backgroundColor: '#138868'},
  value: {color: '#18354B', fontSize: 15, fontWeight: '700', marginTop: 5},
  small: {
    color: '#5C6875',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  blockLabel: {
    color: '#253B4C',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
  evidence: {gap: 1},
  reverse: {flexDirection: 'row-reverse'},
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  rtlCenter: {writingDirection: 'rtl'},
});
