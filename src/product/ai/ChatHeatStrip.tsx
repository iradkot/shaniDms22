import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import type {AiLocale, ChatComparison} from '../../modules/ai';
import {CHAT_WINDOW_HOURS} from '../../services/personalChat/comparison';
import {type ChatPalette, chatStyles} from './ChatTheme';

const COPY = {
  he: {
    title: 'לפי שעות היממה',
    hint: 'לחיצה על שעות מציגה מספרים.',
    below70: 'מתחת ל־70',
    inTarget: 'בטווח',
    previous: 'קודמת',
    current: 'נוכחית',
    missing: 'אין מספיק נתונים',
  },
  en: {
    title: 'By time of day',
    hint: 'Tap hours to see numbers.',
    below70: 'Below 70',
    inTarget: 'In range',
    previous: 'Previous',
    current: 'Current',
    missing: 'Not enough data',
  },
};

type Windows = NonNullable<ChatComparison['windows']>;
type Metric = keyof Windows[number]['current'];
// Fixed steps, so the same shade means the same share in every answer.
const steps: Record<Metric, readonly number[]> = {
  below70: [0, 2, 5, 10],
  inTarget: [40, 55, 70, 85],
};
const shade = (colors: ChatPalette, metric: Metric, value: number) => {
  const scale = metric === 'below70' ? colors.low : colors.range;
  // Shade by the number the cell shows, so the two never disagree.
  const shown = value > 0 && value < 1 ? value : Math.round(value);
  const passed = steps[metric].filter(step => shown > step).length;
  return scale[passed] ?? scale[0]!;
};
const short = (value: number) =>
  value > 0 && value < 1 ? '<1' : String(Math.round(value));
const exact = (value: number) =>
  value > 0 && value < 0.1 ? '<0.1%' : Number(value.toFixed(1)) + '%';

/** Diagonal lines mean "no answer", never a low or a high share. */
function Hatch({color}: {color: string}) {
  const lines = Array.from({length: 24}, (_, i) => {
    const x = i * 8;
    return `M${x} 0L${x - 60} 60`;
  }).join('');
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Path d={lines} stroke={color} strokeWidth={1.2} />
    </Svg>
  );
}

/** Time runs left to right in both languages, like the app's other charts. */
export function ChatHeatStrip({
  windows,
  locale,
  index,
}: {
  windows: Windows;
  locale: AiLocale;
  index: number;
}) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he' && s.rtl;
  const reverse = locale === 'he' && s.reverse;
  const [open, setOpen] = useState<string>();
  const columns = CHAT_WINDOW_HOURS.map(hours => ({
    hours,
    data: windows.find(w => w.hours === hours),
  }));
  const selected = columns.find(c => c.hours === open);
  const change = (metric: Metric) =>
    selected?.data
      ? `${copy.previous} ${exact(selected.data.previous[metric])} · ${
          copy.current
        } ${exact(selected.data.current[metric])}`
      : '';
  const spoken = ({hours, data}: (typeof columns)[number]) =>
    data
      ? [
          hours,
          ...(['below70', 'inTarget'] as const).map(
            m =>
              `${copy[m]}. ${copy.previous} ${exact(data.previous[m])}, ${
                copy.current
              } ${exact(data.current[m])}`,
          ),
        ].join('. ')
      : `${hours}. ${copy.missing}`;
  // The outline stays on the cells, clear of the labels above them.
  const cell = ({hours, data}: (typeof columns)[number], metric: Metric) => {
    if (!data) {
      return (
        <View style={[s.lane, s.gap, hours === open && s.selected]}>
          <Hatch color={colors.control} />
        </View>
      );
    }
    const [before] = shade(colors, metric, data.previous[metric]);
    const [now, ink] = shade(colors, metric, data.current[metric]);
    return (
      <View style={[s.lane, hours === open && s.selected]}>
        <View style={[s.before, {backgroundColor: before}]} />
        <View style={[s.now, {backgroundColor: now}]}>
          <Text
            style={[
              s.number,
              {color: ink},
              // Lets the hours that do have lows stand out.
              metric === 'below70' && data.current.below70 === 0 && s.zero,
            ]}>
            {short(data.current[metric])}
          </Text>
        </View>
      </View>
    );
  };
  const scale = (metric: Metric) => (
    <View style={[s.legend, reverse]}>
      <Text style={[s.lane70, rtl]}>{copy[metric]}</Text>
      <Text style={s.small}>
        {'\u200e' + (steps[metric][0] ? '≤' : '') + steps[metric][0] + '%'}
      </Text>
      {/* Follows the reading direction of its two labels. */}
      <View style={[s.swatches, reverse]}>
        {(metric === 'below70' ? colors.low : colors.range).map(([fill]) => (
          <View key={fill} style={[s.swatch, {backgroundColor: fill}]} />
        ))}
      </View>
      <Text style={s.small}>{'\u200e>' + steps[metric][3] + '%'}</Text>
    </View>
  );
  return (
    <View style={s.root} testID={'ai-heat-' + index}>
      <Text accessibilityRole="header" style={[s.title, rtl]}>
        {copy.title}
      </Text>
      <Text style={[s.small, s.hint, rtl]}>{copy.hint}</Text>
      {/* A small cell: the thin top row is the earlier period. */}
      <View style={[s.legend, reverse]}>
        <View style={s.keyCell}>
          <View style={[s.keyPart, s.keyBefore]} />
          <View style={[s.keyPart, s.keyNow]} />
        </View>
        <Text style={[s.small, rtl]}>
          {copy.previous + ' / ' + copy.current}
        </Text>
      </View>
      {/* The labels sit above each lane, so one press area can span both. */}
      <View style={s.plot}>
        <View style={s.labels} pointerEvents="none">
          <View style={s.firstLabel}>{scale('below70')}</View>
          <View style={s.secondLabel}>{scale('inTarget')}</View>
        </View>
        {columns.map(column => (
          <Pressable
            key={column.hours}
            testID={`ai-heat-${index}-${column.hours.slice(0, 2)}`}
            accessibilityRole="button"
            accessibilityLabel={spoken(column)}
            accessibilityState={{selected: column.hours === open}}
            onPress={() =>
              setOpen(column.hours === open ? undefined : column.hours)
            }
            style={s.column}>
            <View style={s.labelSpace} />
            {cell(column, 'below70')}
            <View style={[s.labelSpace, s.wider]} />
            {cell(column, 'inTarget')}
            <Text style={[s.hours, column.hours === open && s.selectedHours]}>
              {column.hours.slice(0, 2) + '–' + column.hours.slice(6, 8)}
            </Text>
          </Pressable>
        ))}
      </View>
      {selected ? (
        <View
          testID={`ai-heat-${index}-detail`}
          accessibilityLiveRegion="polite"
          style={s.detail}>
          <Text selectable style={[s.detailTitle, rtl]}>
            {'\u200e' + selected.hours + '\u200e'}
          </Text>
          {selected.data ? (
            (['below70', 'inTarget'] as const).map(metric => (
              <View key={metric} style={[s.detailRow, reverse]}>
                <Text selectable style={[s.detailLabel, rtl]}>
                  {copy[metric]}
                </Text>
                <Text selectable style={[s.detailValue, rtl]}>
                  {change(metric)}
                </Text>
              </View>
            ))
          ) : (
            <Text style={[s.detailLabel, rtl]}>{copy.missing}</Text>
          )}
        </View>
      ) : null}
      {columns.some(c => !c.data) ? (
        <View style={[s.legend, reverse, s.missing]}>
          <View style={[s.swatch, s.gap, s.missingSwatch]}>
            <Hatch color={colors.control} />
          </View>
          <Text style={[s.small, rtl]}>{copy.missing}</Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    root: {
      marginTop: 10,
      paddingTop: 12,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    title: {fontSize: 15, fontWeight: '700', color: colors.ink},
    small: {fontSize: 12, lineHeight: 16, color: colors.muted},
    hint: {marginTop: 2},
    plot: {flexDirection: 'row', marginTop: 2},
    labels: {position: 'absolute', left: 1, right: 1, top: 2, bottom: 0},
    firstLabel: {position: 'absolute', left: 0, right: 0, top: 0},
    secondLabel: {position: 'absolute', left: 0, right: 0, top: 77},
    labelSpace: {height: 26},
    wider: {height: 32},
    column: {
      flex: 1,
      paddingHorizontal: 1,
      paddingVertical: 2,
    },
    selected: {
      borderWidth: 2,
      borderStyle: 'solid',
      borderColor: colors.ink,
    },
    lane: {
      height: 45,
      borderRadius: 5,
      overflow: 'hidden',
      gap: 2,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    gap: {
      borderWidth: 1,
      borderColor: colors.control,
      borderStyle: 'dashed',
    },
    before: {height: 11},
    now: {flex: 1, alignItems: 'center', justifyContent: 'center'},
    number: {
      fontSize: 14,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      writingDirection: 'ltr',
    },
    zero: {fontWeight: '400', opacity: 0.65},
    hours: {
      marginTop: 5,
      fontSize: 11,
      lineHeight: 15,
      color: colors.muted,
      textAlign: 'center',
      writingDirection: 'ltr',
    },
    selectedHours: {color: colors.teal, fontWeight: '700'},
    legend: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 24,
    },
    lane70: {flex: 1, fontSize: 13, fontWeight: '600', color: colors.ink},
    keyCell: {width: 16, gap: 2},
    keyPart: {borderRadius: 2, backgroundColor: colors.control},
    keyBefore: {height: 5},
    keyNow: {height: 11},
    swatches: {flexDirection: 'row', gap: 2},
    swatch: {width: 13, height: 9, borderRadius: 2},
    missing: {marginTop: 4},
    missingSwatch: {width: 22, height: 14, overflow: 'hidden'},
    detail: {
      marginTop: 8,
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.soft,
      gap: 3,
    },
    detailTitle: {fontSize: 14, fontWeight: '700', color: colors.ink},
    detailRow: {flexDirection: 'row', gap: 8},
    detailLabel: {fontSize: 14, lineHeight: 20, color: colors.muted},
    detailValue: {
      flex: 1,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.ink,
    },
  }),
);
