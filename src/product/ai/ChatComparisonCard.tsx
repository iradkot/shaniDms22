import React from 'react';
import {differenceInCalendarDays, parseISO} from 'date-fns';
import {StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale, ChatComparison} from '../../modules/ai';
import {sanitizeComparison} from '../../services/personalChat/comparison';
import {ChatHeatStrip} from './ChatHeatStrip';
import {chatStyles} from './ChatTheme';

// A left-to-right mark also keeps the endpoints in chronological order on
// Android, which does not consistently honor writingDirection on Text.
const range = (a: string, b: string) => '\u200e' + a + '–' + b + '\u200e';
const localDate = (iso: string) =>
  Number(iso.slice(8)) + '/' + Number(iso.slice(5, 7));
const dates = (period: ChatComparison['current']) =>
  range(localDate(period.startDate), localDate(period.endDate));

const round = (value: number) => Number(value.toFixed(1));
const share = (value: number) =>
  value > 0 && value < 0.1 ? '<0.1%' : round(value) + '%';

function Meter({
  value,
  max,
  latest,
}: {
  value: number;
  max: number;
  latest: boolean;
}) {
  const {s} = useStyles();
  return (
    <View style={s.value}>
      <Text selectable style={[s.percent, latest && s.latest]}>
        {'\u200e' + share(value)}
      </Text>
      <View style={s.track}>
        {value > 0 ? (
          <View
            style={[
              s.fill,
              latest ? s.currentFill : s.previousFill,
              {width: `${Math.min(100, (value / max) * 100)}%`},
            ]}
          />
        ) : null}
      </View>
    </View>
  );
}

/** Both tracks in a row share one axis: 0–100%, or 0–10% when both values are
 * small, which the row then states. Rows are independent, since the fixed
 * thresholds overlap and may differ from the personal target. */
export function ChatComparisonCard({
  value,
  locale,
  index,
}: {
  value: ChatComparison;
  locale: AiLocale;
  index: number;
}) {
  const {s, colors} = useStyles();
  const comparison = sanitizeComparison(value);
  if (!comparison) {
    return null;
  }
  const {previous, current, targetMin, targetMax, window, windows} = comparison;
  const he = locale === 'he';
  const rtl = he && s.rtl;
  const reverse = he && s.reverse;
  const below = (n: number) => (he ? 'מתחת ל־' : 'Below ') + n;
  const target = range(String(targetMin), String(targetMax));
  const prev = dates(previous);
  const next = dates(current);
  const whole = he ? 'כל היממה' : 'All day';
  const days =
    differenceInCalendarDays(
      parseISO(current.endDate),
      parseISO(current.startDate),
    ) + 1;
  // The legend: an outlined bar is the earlier period, a solid one the latest.
  const key = (latest: boolean, label: string, period: string) => (
    <View style={s.value}>
      <View style={[s.key, reverse]}>
        <View style={[s.swatch, latest ? s.currentFill : s.previousFill]} />
        <Text style={[s.keyText, latest && s.latest]}>{label}</Text>
      </View>
      <Text selectable style={[s.date, latest && s.latestDate]}>
        {/* Word joiners keep the two dates on one line. */}
        {period.replace('–', '\u2060–\u2060')}
      </Text>
    </View>
  );
  const metric = (
    id: string,
    label: string,
    from: number,
    to: number,
    detail?: string,
  ) => {
    const max = id === 'target' || Math.max(from, to) > 10 ? 100 : 10;
    const axis =
      max === 10 ? (he ? 'סולם ' : 'Scale ') + range('0', '10%') : undefined;
    // From the rounded shares, so the change matches the numbers beside it.
    const points = Math.abs(round(round(to) - round(from)));
    const size = from !== to && points === 0 ? '<0.1' : String(points);
    const up = to > from;
    const arrow =
      from === to ? 'equal' : up ? 'arrow-up-bold' : 'arrow-down-bold';
    const spoken =
      from === to
        ? he
          ? 'ללא שינוי'
          : 'No change'
        : he
        ? `${up ? 'עלייה' : 'ירידה'} של ${size} נקודות אחוז`
        : `${up ? 'Up' : 'Down'} ${size} percentage points`;
    return (
      <View
        testID={'ai-compare-' + index + '-' + id}
        accessible
        accessibilityLabel={`${id === 'window' ? '' : whole} ${label} ${
          detail ?? ''
        }. ${prev} ${share(from)}. ${next} ${share(to)}. ${spoken}.`}
        style={[s.row, reverse, id === 'window' && s.band]}>
        <View style={s.label}>
          <Text selectable style={[s.metric, rtl]}>
            {label}
          </Text>
          {detail ? (
            <Text selectable style={[s.detail, rtl]}>
              {detail}
            </Text>
          ) : null}
          {axis ? <Text style={[s.detail, rtl]}>{axis}</Text> : null}
        </View>
        <Meter value={from} max={max} latest={false} />
        <View style={s.trend}>
          {/* Neutral on purpose: up is not good or bad by itself. */}
          <Icon name={arrow} color={colors.muted} size={18} />
          {from === to ? null : (
            <Text style={s.delta}>
              {'\u200e' + (up ? '+' : '−') + size}
            </Text>
          )}
        </View>
        <Meter value={to} max={max} latest />
      </View>
    );
  };
  return (
    <View style={s.card} testID={'ai-comparison-' + index}>
      <Text accessibilityRole="header" style={[s.title, rtl]}>
        {he ? 'השוואה לתקופה הקודמת' : 'Compared with the previous period'}
      </Text>
      <Text style={[s.detail, rtl]}>
        {he
          ? `אחוז מהזמן שנמדד בחיישן, ${days} ימים מול ${days} ימים`
          : `Share of measured sensor time, ${days} days vs ${days} days`}
      </Text>
      <View style={[s.row, reverse, s.header]}>
        <Text style={[s.label, s.heading, rtl]}>{whole}</Text>
        {key(false, he ? 'קודמת' : 'Previous', prev)}
        <View style={s.trend} />
        {key(true, he ? 'נוכחית' : 'Current', next)}
      </View>
      {metric('below70', below(70), previous.below70, current.below70)}
      {metric('below54', below(54), previous.below54, current.below54)}
      {metric(
        'target',
        he ? 'בטווח' : 'In range',
        previous.inTarget,
        current.inTarget,
        target,
      )}
      {window
        ? metric(
            'window',
            below(70),
            window.previous,
            window.current,
            range(window.hours.slice(0, 5), window.hours.slice(-5)),
          )
        : null}
      {windows ? (
        <ChatHeatStrip windows={windows} locale={locale} index={index} />
      ) : null}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    card: {
      borderRadius: 18,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginTop: 12,
    },
    row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 5},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {writingDirection: 'rtl', textAlign: 'right'},
    label: {flex: 1.2, minWidth: 0},
    heading: {fontSize: 13, color: colors.muted, fontWeight: '600'},
    header: {
      paddingTop: 10,
      paddingBottom: 7,
      borderBottomWidth: 1,
      borderColor: colors.border,
      marginBottom: 2,
    },
    value: {flex: 1, minWidth: 0},
    date: {
      fontSize: 12,
      fontWeight: '500',
      color: colors.muted,
      textAlign: 'center',
      writingDirection: 'ltr',
    },
    metric: {
      color: colors.ink,
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '500',
    },
    detail: {fontSize: 12, color: colors.muted, lineHeight: 16},
    percent: {
      fontSize: 15,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
      textAlign: 'center',
      writingDirection: 'ltr',
      color: colors.muted,
    },
    latestDate: {color: colors.teal},
    latest: {color: colors.teal, fontWeight: '700'},
    track: {
      marginTop: 4,
      marginHorizontal: 3,
      height: 10,
      backgroundColor: colors.track,
      borderRadius: 5,
      overflow: 'hidden',
    },
    // A tiny share stays visible.
    fill: {height: 10, minWidth: 3, borderRadius: 5},
    previousFill: {
      backgroundColor: colors.surface,
      borderWidth: 2,
      borderColor: colors.previous,
    },
    currentFill: {backgroundColor: colors.teal},
    title: {fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink},
    key: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
    },
    keyText: {fontSize: 13, lineHeight: 18, color: colors.muted},
    swatch: {width: 16, height: 9, borderRadius: 5},
    trend: {width: 40, alignItems: 'center'},
    delta: {
      fontSize: 11,
      lineHeight: 13,
      fontVariant: ['tabular-nums'],
      color: colors.muted,
      writingDirection: 'ltr',
    },
    band: {
      marginTop: 4,
      paddingTop: 9,
      paddingBottom: 0,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
  }),
);
