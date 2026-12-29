import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Path, Rect, Text as SvgText} from 'react-native-svg';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {
  changePercent,
  sanitizeSettingsSuggestion,
  signed,
  type SettingsSuggestion,
  type SettingsSuggestionLimit,
  type SuggestedBlock,
} from '../../modules/settingsSuggestions';
import {chatStyles, type ChatPalette} from './ChatTheme';

/** Deliberately loud and the same in every theme. */
const ALERT = '#D50000';
const ON_ALERT = '#FFFFFF';

const COPY = {
  he: {
    warning: 'אזהרה: הערכה ניסיונית',
    warningBody:
      'חישוב אוטומטי מנתוני עבר. לא נבדק קלינית ועלול לטעות. שינוי הגדרות אינסולין עלול לגרום להיפו או להיפר. האחריות עליך.',
    compact: 'ניסיוני. לא נבדק קלינית. האחריות עליך.',
    title: 'הצעה לשינוי הגדרות',
    start: 'מתחילים מכאן',
    raise: 'להעלות',
    lower: 'להוריד',
    sentence: (verb: string, from: string, to: string, unit: string) =>
      `${verb} מ־${from} ל־${to} ${unit}`,
    upTo: 'עד',
    perHour: 'הערך המדויק לכל שעה בטבלה למטה.',
    noChange: 'אין שינוי מוצע כרגע.',
    waitDays: (days: number) =>
      `רק ${days} ימים שמישים. עדיף לחכות לעוד נתונים לפני שמשנים משהו.`,
    thinData: 'אין שינוי שיש מאחוריו מספיק נתונים. כל הערכים בטבלה למטה.',
    why: 'למה',
    apply: 'איך מיישמים: משנים דבר אחד, מחכים 3 ימים, ומריצים שוב.',
    sparkTitle: 'בזאל לאורך היממה',
    sparkLabel: 'גרף בזאל ל־24 שעות, עכשיו מול מוצע',
    openChart: 'פתיחת הגרף במסך רחב',
    all: 'כל החלונות',
    changes: (count: number) =>
      count === 1 ? 'שינוי אחד' : `${count} שינויים`,
    period: (value: SettingsSuggestion) =>
      `לפי ${value.daysUsed} מתוך ${value.daysRequested} ימים, ${value.startDate} עד ${value.endDate}`,
    basal: 'בזאל',
    basalUnit: 'יח׳/שעה',
    isf: 'רגישות (ISF)',
    carbRatio: 'יחס פחמימות',
    carbUnit: 'גרם/יח׳',
    hours: 'שעות',
    now: 'עכשיו',
    suggested: 'מוצע',
    change: 'שינוי',
    same: 'ללא שינוי',
    daily: 'סך בזאל יומי',
    units: 'יח׳',
    limitsTitle: 'מה מגביל את ההערכה',
    limits: {
      fewDays: 'פחות מ־7 ימים שמישים. ההערכה פחות יציבה.',
      noCarbs:
        'לא נרשמו פחמימות. יחס הפחמימות לא חושב, ועליות מארוחות עלולות להיראות כמו צורך בבזאל.',
      fewMeals: 'פחות מ־5 ארוחות רשומות שאפשר היה לחשב מהן.',
      fewCorrections: 'מעט ירידות נקיות אחרי תיקון. הרגישות פחות בטוחה.',
      capped:
        'חלק מהערכים נעצרו בתקרת השינוי המותרת. זה סימן לבדוק: או שהצורך גדול יותר, או שמשהו אחר מטה את החישוב, כמו ארוחות שלא נרשמו או חיישן לא יציב.',
      unannounced:
        'הרבה עליות בלי פחמימות רשומות. ייתכן שחלק מהבזאל המוצע מפצה על ארוחות שלא נרשמו.',
    } satisfies Record<SettingsSuggestionLimit, string>,
    footer:
      'מבוסס על שיטת oref0 Autotune. כל ערך מוגבל ל־70% עד 120% מההגדרה הנוכחית. האפליקציה לא משנה כלום ב־Loop.',
    off: 'כיבוי המלצות הגדרות',
    offerTitle: 'המלצות מספריות לשינוי הגדרות',
    offerPoints: [
      'האפליקציה תחשב בזאל, רגישות ויחס פחמימות מוצעים מהנתונים שלך, בסגנון Autotune.',
      'זו הערכה אוטומטית שלא נבדקה קלינית. היא עלולה לטעות, במיוחד כשחסרים נתונים.',
      'האפליקציה לא משנה כלום ב־Loop. כל שינוי נעשה בידיים שלך ובאחריותך.',
      'גם הצ׳אט יפסיק להתחמק וידבר על כיוון וגודל השינוי.',
    ],
    accept: 'הבנתי, זה באחריותי',
    enable: 'הפעלה וחישוב',
    failed: 'ההפעלה לא נשמרה. אפשר לנסות שוב.',
  },
  en: {
    warning: 'Warning: experimental estimate',
    warningBody:
      'Automatic calculation from past data. Not clinically validated and may be wrong. Changing insulin settings can cause lows or highs. The responsibility is yours.',
    compact: 'Experimental, not clinically validated. Your risk.',
    title: 'Suggested settings changes',
    start: 'Start here',
    raise: 'Raise',
    lower: 'Lower',
    sentence: (verb: string, from: string, to: string, unit: string) =>
      `${verb} from ${from} to ${to} ${unit}`,
    upTo: 'to',
    perHour: 'The exact value for each hour is in the table below.',
    noChange: 'No change suggested right now.',
    waitDays: (days: number) =>
      `Only ${days} usable ${
        days === 1 ? 'day' : 'days'
      }. Better to wait for more data before changing anything.`,
    thinData:
      'No change has enough data behind it. All values are in the table below.',
    why: 'Why',
    apply: 'How to apply: change one thing, wait 3 days, then re-run.',
    sparkTitle: 'Basal across the day',
    sparkLabel: '24 hour basal chart, now against suggested',
    openChart: 'Open the chart in wide view',
    all: 'All windows',
    changes: (count: number) => (count === 1 ? '1 change' : `${count} changes`),
    period: (value: SettingsSuggestion) =>
      `From ${value.daysUsed} of ${value.daysRequested} days, ${value.startDate} to ${value.endDate}`,
    basal: 'Basal',
    basalUnit: 'U/h',
    isf: 'Sensitivity (ISF)',
    carbRatio: 'Carb ratio',
    carbUnit: 'g/U',
    hours: 'Hours',
    now: 'Now',
    suggested: 'Suggested',
    change: 'Change',
    same: 'No change',
    daily: 'Daily basal total',
    units: 'U',
    limitsTitle: 'What limits this estimate',
    limits: {
      fewDays: 'Fewer than 7 usable days. The estimate is less stable.',
      noCarbs:
        'No carbs were logged. Carb ratio was not computed, and meal rises may look like a need for basal.',
      fewMeals: 'Fewer than 5 logged meals could be used.',
      fewCorrections:
        'Few clean falls after a correction. Sensitivity is less certain.',
      capped:
        'Some values stopped at the allowed change limit. Treat that as a flag: either the need is larger, or something else is skewing the estimate, such as unlogged meals or an unsteady sensor.',
      unannounced:
        'Many rises without logged carbs. Some suggested basal may be covering unlogged meals.',
    } satisfies Record<SettingsSuggestionLimit, string>,
    footer:
      'Based on the oref0 Autotune method. Every value is limited to 70%–120% of the current setting. The app changes nothing in Loop.',
    off: 'Turn settings suggestions off',
    offerTitle: 'Numeric settings suggestions',
    offerPoints: [
      'The app will compute suggested basal, sensitivity and carb ratio from your data, Autotune style.',
      'It is an automatic estimate that was not clinically validated. It can be wrong, especially with missing data.',
      'The app changes nothing in Loop. Any change is made by you, at your own risk.',
      'The chat will also stop dodging and talk about direction and size of change.',
    ],
    accept: 'I understand, this is on me',
    enable: 'Turn on and compute',
    failed: 'Could not save. Try again.',
  },
};

function Warning({locale, compact}: {locale: AiLocale; compact?: boolean}) {
  const {s} = useStyles();
  const copy = COPY[locale];
  const he = locale === 'he';
  if (compact) {
    // The full text was read and accepted on the opt-in card. Here it stays
    // red and present but leaves the first screen to the bottom line.
    return (
      <View
        accessible
        accessibilityRole="alert"
        accessibilityLabel={`${copy.warning}. ${copy.warningBody}`}
        style={[s.alert, s.alertCompact, he && s.reverse]}>
        <Icon name="alert-octagon" color={ON_ALERT} size={20} />
        <Text style={[s.alertBody, s.grow, he && s.rtl]}>{copy.compact}</Text>
      </View>
    );
  }
  return (
    <View
      accessible
      accessibilityRole="alert"
      style={[s.alert, he && s.reverse]}>
      <Icon name="alert-octagon" color={ON_ALERT} size={34} />
      <View style={s.grow}>
        <Text style={[s.alertTitle, he && s.rtl]}>{copy.warning}</Text>
        <Text style={[s.alertBody, he && s.rtl]}>{copy.warningBody}</Text>
      </View>
    </View>
  );
}

type SettingKind = 'basal' | 'isf' | 'carb';

/** One "start here" line. Every number is one the table also shows. */
export interface StartPick {
  readonly kind: SettingKind;
  readonly from: string;
  readonly until: string;
  readonly current: number;
  /** Smallest and largest suggested value inside the window. */
  readonly low: number;
  readonly high: number;
  /** Change in percent, nearest to zero first. */
  readonly percents: readonly [number, number];
}

export type StartHere =
  | {readonly kind: 'picks'; readonly picks: readonly StartPick[]}
  | {readonly kind: 'none' | 'fewDays' | 'thinData'};

const clockMinutes = (clock: string) =>
  Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const PUMP_STEP = 0.05;
/** The share oref0 Autotune itself marks as a notable change. */
const NOTABLE_PERCENT = 10;

/**
 * Picks the one or two windows to act on first: the largest change weighted
 * by how much of the day it covers, and only from settings whose data was
 * not flagged as thin. Neighbouring basal hours join one window only when
 * they share the current rate and direction and their suggestions sit within
 * one pump step, so the window can show the real range and no invented value.
 */
export function pickStartHere(value: SettingsSuggestion): StartHere {
  const moved = (list: readonly SuggestedBlock[]) =>
    list.some(block => block.current !== block.suggested);
  if (!moved(value.basal) && !moved(value.isf) && !moved(value.carbRatio)) {
    return {kind: 'none'};
  }
  if (value.limits.includes('fewDays')) {
    return {kind: 'fewDays'};
  }
  const scored: {pick: StartPick; score: number}[] = [];
  const collect = (
    kind: SettingKind,
    list: readonly SuggestedBlock[],
    join: boolean,
  ) => {
    let open: {pick: StartPick; score: number} | undefined;
    for (const block of list) {
      const percent = changePercent(block);
      if (block.current === block.suggested || !percent) {
        open = undefined;
        continue;
      }
      const weight =
        (Math.abs(percent) *
          (clockMinutes(block.until) - clockMinutes(block.from))) /
        1440;
      const last = open?.pick;
      if (
        join &&
        open &&
        last &&
        last.until === block.from &&
        last.current === block.current &&
        Math.sign(last.percents[0]) === Math.sign(percent) &&
        Math.max(last.high, block.suggested) -
          Math.min(last.low, block.suggested) <=
          PUMP_STEP + 1e-9
      ) {
        const all = [...last.percents, percent].sort(
          (a, b) => Math.abs(a) - Math.abs(b),
        );
        open.pick = {
          ...last,
          until: block.until,
          low: Math.min(last.low, block.suggested),
          high: Math.max(last.high, block.suggested),
          percents: [all[0]!, all[all.length - 1]!],
        };
        open.score += weight;
        continue;
      }
      open = {
        pick: {
          kind,
          from: block.from,
          until: block.until,
          current: block.current,
          low: block.suggested,
          high: block.suggested,
          percents: [percent, percent],
        },
        score: weight,
      };
      scored.push(open);
    }
  };
  collect('basal', value.basal, true);
  if (!value.limits.includes('fewCorrections')) {
    collect('isf', value.isf, false);
  }
  if (!value.limits.includes('noCarbs') && !value.limits.includes('fewMeals')) {
    collect('carb', value.carbRatio, false);
  }
  if (!scored.length) {
    return {kind: 'thinData'};
  }
  scored.sort((a, b) => b.score - a.score);
  const notable = scored.filter(
    item => Math.abs(item.pick.percents[1]) >= NOTABLE_PERCENT,
  );
  // One window per setting, so the two lines are never the same dial twice.
  const picks: StartPick[] = [];
  for (const {pick} of notable.length ? notable : scored.slice(0, 1)) {
    if (picks.length < 2 && !picks.some(other => other.kind === pick.kind)) {
      picks.push(pick);
    }
  }
  return {kind: 'picks', picks};
}

const ltr = (text: string) => '\u200e' + text + '\u200e';
const SPARK = {height: 78, left: 30, right: 8, top: 14, bottom: 16};

/**
 * Current against suggested basal as two step lines. Drawn in SVG
 * coordinates so midnight stays on the left in Hebrew too.
 */
function BasalSpark({
  blocks,
  picks,
  colors,
}: {
  blocks: readonly SuggestedBlock[];
  picks: readonly StartPick[];
  colors: ChatPalette;
}) {
  const [width, setWidth] = useState(320);
  const values = blocks.flatMap(block => [block.current, block.suggested]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  const plot = SPARK.height - SPARK.top - SPARK.bottom;
  const x = (clock: string) =>
    SPARK.left +
    (clockMinutes(clock) / 1440) * (width - SPARK.left - SPARK.right);
  const y = (rate: number) =>
    high === low
      ? SPARK.top + plot / 2
      : SPARK.top + plot - ((rate - low) / span) * plot;
  const line = (key: 'current' | 'suggested') =>
    blocks
      .map(
        (block, index) =>
          `${index ? 'L' : 'M'}${x(block.from).toFixed(1)} ${y(
            block[key],
          ).toFixed(1)}H${x(block.until).toFixed(1)}`,
      )
      .join('');
  const label = {fontSize: 10, fill: colors.muted};
  return (
    <View
      style={sparkStyles.box}
      onLayout={event => setWidth(event.nativeEvent.layout.width || 320)}>
      <Svg width={width} height={SPARK.height}>
        {picks.map((pick, index) =>
          pick.kind === 'basal' ? (
            <React.Fragment key={pick.from}>
              <Rect
                x={x(pick.from)}
                y={SPARK.top - 2}
                width={x(pick.until) - x(pick.from)}
                height={plot + 4}
                rx={3}
                fill={colors.selected}
              />
              <SvgText
                x={(x(pick.from) + x(pick.until)) / 2}
                y={10}
                textAnchor="middle"
                fontSize={10}
                fontWeight="700"
                fill={colors.ink}>
                {String(index + 1)}
              </SvgText>
            </React.Fragment>
          ) : null,
        )}
        <Path
          d={line('suggested')}
          stroke={colors.teal}
          strokeWidth={2.5}
          strokeLinejoin="round"
          fill="none"
        />
        <Path
          d={line('current')}
          stroke={colors.muted}
          strokeWidth={1.5}
          strokeDasharray="3 3"
          fill="none"
        />
        <SvgText x={SPARK.left - 5} y={y(high) + 3} textAnchor="end" {...label}>
          {String(high)}
        </SvgText>
        {high !== low ? (
          <SvgText
            x={SPARK.left - 5}
            y={y(low) + 3}
            textAnchor="end"
            {...label}>
            {String(low)}
          </SvgText>
        ) : null}
        {['00:00', '06:00', '12:00', '18:00', '24:00'].map((clock, index) => (
          <SvgText
            key={clock}
            x={x(clock)}
            y={SPARK.height - 3}
            textAnchor={index === 0 ? 'start' : index === 4 ? 'end' : 'middle'}
            {...label}>
            {clock.slice(0, 2)}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}
const sparkStyles = StyleSheet.create({box: {alignSelf: 'stretch'}});

/**
 * The bottom line first, the full table behind a toggle. Numbers come from
 * the device, never from the model.
 */
export function ChatSettingsCard({
  value,
  locale,
  index,
  onTurnOff,
  evidence,
  chart,
  children,
  onOpenChart,
}: {
  value: SettingsSuggestion;
  locale: AiLocale;
  index: number;
  onTurnOff?: (() => void) | undefined;
  /** Short "why" sentences, composed by the caller from computed facts. */
  evidence?: readonly string[] | undefined;
  /** The simulation chart. `children` is used when `chart` is not given. */
  chart?: React.ReactNode;
  children?: React.ReactNode;
  onOpenChart?: (() => void) | undefined;
}) {
  const {s, colors} = useStyles();
  const [open, setOpen] = useState(false);
  const suggestion = sanitizeSettingsSuggestion(value);
  if (!suggestion) {
    return null;
  }
  const copy = COPY[locale];
  const he = locale === 'he';
  const rtl = he && s.rtl;
  const reverse = he && s.reverse;
  const section = (
    id: string,
    title: string,
    unit: string,
    list: readonly SuggestedBlock[],
  ) => (
    <View testID={`ai-settings-${index}-${id}`} style={s.section}>
      <Text accessibilityRole="header" style={[s.heading, rtl]}>
        {title + ' · ' + unit}
      </Text>
      <View style={[s.row, reverse]}>
        <Text style={[s.hours, s.columnLabel, rtl]}>{copy.hours}</Text>
        <Text style={[s.cell, s.columnLabel]}>{copy.now}</Text>
        <Text style={[s.cell, s.columnLabel]}>{copy.suggested}</Text>
        <Text style={[s.cell, s.columnLabel]}>{copy.change}</Text>
      </View>
      {list.map(block => {
        const percent = changePercent(block);
        const moved = block.current !== block.suggested;
        return (
          <View
            key={block.from}
            accessible
            accessibilityLabel={`${title} ${block.from}–${block.until}. ${
              copy.now
            } ${block.current}. ${copy.suggested} ${block.suggested} ${unit}. ${
              moved ? signed(percent) : copy.same
            }`}
            style={[s.row, reverse, moved && s.moved]}>
            <Text selectable style={[s.hours, s.value, rtl]}>
              {'\u200e' + block.from + '–' + block.until + '\u200e'}
            </Text>
            <Text selectable style={[s.cell, s.value]}>
              {block.current}
            </Text>
            <Text selectable style={[s.cell, s.value, moved && s.strong]}>
              {block.suggested}
            </Text>
            <View style={[s.cell, s.delta]}>
              {moved ? (
                <>
                  <Icon
                    name={percent > 0 ? 'arrow-up-bold' : 'arrow-down-bold'}
                    color={colors.ink}
                    size={15}
                  />
                  <Text style={[s.value, s.strong]}>
                    {'\u200e' + signed(percent)}
                  </Text>
                </>
              ) : (
                <Text style={s.muted}>{copy.same}</Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
  const start = pickStartHere(suggestion);
  const picks = start.kind === 'picks' ? start.picks : [];
  const names = {
    basal: [copy.basal, copy.basalUnit],
    isf: [copy.isf, suggestion.isfUnit],
    carb: [copy.carbRatio, copy.carbUnit],
  } as const;
  const changes = [
    ...suggestion.basal,
    ...suggestion.isf,
    ...suggestion.carbRatio,
  ].filter(block => block.current !== block.suggested).length;
  const slot = chart ?? children;
  const why = (evidence ?? []).filter(line => line.trim());
  return (
    <View style={s.card} testID={`ai-settings-${index}`}>
      <Warning locale={locale} compact />
      <View style={s.body}>
        <Text accessibilityRole="header" style={[s.title, rtl]}>
          {copy.title}
        </Text>
        <Text style={[s.muted, rtl]}>{copy.period(suggestion)}</Text>
        <View style={s.start} testID={`ai-settings-${index}-start`}>
          <Text accessibilityRole="header" style={[s.startTitle, rtl]}>
            {copy.start}
          </Text>
          {start.kind === 'picks' ? (
            picks.map((pick, order) => {
              const [name, unit] = names[pick.kind];
              const up = pick.percents[0] > 0;
              const ranged = pick.low !== pick.high;
              // Raising ends on the high value, lowering on the low one.
              const to = ranged
                ? ltr(
                    up
                      ? `${pick.low}–${pick.high}`
                      : `${pick.high}–${pick.low}`,
                  )
                : String(pick.low);
              const percent = ranged
                ? `${ltr(signed(pick.percents[0]))} ${copy.upTo} ${ltr(
                    signed(pick.percents[1]),
                  )}`
                : ltr(signed(pick.percents[0]));
              const sentence = copy.sentence(
                up ? copy.raise : copy.lower,
                String(pick.current),
                to,
                unit,
              );
              return (
                <View
                  key={pick.kind + pick.from}
                  testID={`ai-settings-${index}-start-${order}`}
                  accessible
                  accessibilityLabel={`${order + 1}. ${name} ${pick.from}–${
                    pick.until
                  }. ${sentence}. ${percent}`}
                  style={[s.pick, reverse]}>
                  <View style={s.badge}>
                    <Text style={s.badgeText}>{order + 1}</Text>
                  </View>
                  <View style={s.grow}>
                    <View style={[s.pickHead, reverse]}>
                      <Text style={[s.pickWhere, s.grow, rtl]}>
                        {`${name} · ${ltr(`${pick.from}–${pick.until}`)}`}
                      </Text>
                      <View style={[s.delta, reverse]}>
                        <Icon
                          name={up ? 'arrow-up-bold' : 'arrow-down-bold'}
                          color={colors.ink}
                          size={15}
                        />
                        <Text style={[s.value, s.strong, rtl]}>{percent}</Text>
                      </View>
                    </View>
                    <Text selectable style={[s.pickLine, rtl]}>
                      {sentence}
                    </Text>
                    {ranged ? (
                      <Text style={[s.muted, rtl]}>{copy.perHour}</Text>
                    ) : null}
                  </View>
                </View>
              );
            })
          ) : (
            <Text style={[s.pickLine, rtl]}>
              {start.kind === 'none'
                ? copy.noChange
                : start.kind === 'fewDays'
                ? copy.waitDays(suggestion.daysUsed)
                : copy.thinData}
            </Text>
          )}
          {why.length ? (
            <View testID={`ai-settings-${index}-evidence`}>
              <Text style={[s.columnLabel, rtl]}>{copy.why}</Text>
              {why.map(line => (
                <View key={line} style={[s.limit, reverse]}>
                  <Text style={s.bullet}>{'•'}</Text>
                  <Text style={[s.limitText, rtl]}>{line}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {picks.length ? (
            <Text style={[s.apply, rtl]}>{copy.apply}</Text>
          ) : null}
        </View>
        <View
          testID={`ai-settings-${index}-spark`}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${copy.sparkLabel}. ${copy.daily}: ${suggestion.dailyBasal.current}, ${copy.suggested} ${suggestion.dailyBasal.suggested} ${copy.units}`}
          style={s.spark}>
          <View style={[s.legendRow, reverse]}>
            <Text style={[s.columnLabel, s.grow, rtl]}>
              {copy.sparkTitle + ' · ' + copy.basalUnit}
            </Text>
            <View style={[s.swatch, {backgroundColor: colors.teal}]} />
            <Text style={s.columnLabel}>{copy.suggested}</Text>
            <View style={[s.swatch, s.swatchNow]} />
            <Text style={s.columnLabel}>{copy.now}</Text>
          </View>
          <BasalSpark blocks={suggestion.basal} picks={picks} colors={colors} />
        </View>
        <Text selectable style={[s.total, rtl]}>
          {`${copy.daily}: ${suggestion.dailyBasal.current} ${he ? '←' : '→'} ${
            suggestion.dailyBasal.suggested
          } ${copy.units}`}
        </Text>
        {onOpenChart ? (
          <Pressable
            testID={`ai-settings-${index}-open-chart`}
            accessibilityRole="button"
            onPress={onOpenChart}
            style={({pressed}) => [s.link, reverse, pressed && s.pressed]}>
            <Icon name="arrow-expand" color={colors.teal} size={18} />
            <Text style={[s.offText, rtl]}>{copy.openChart}</Text>
          </Pressable>
        ) : null}
        {/* Simulation chart slot. The integrator mounts it; empty otherwise. */}
        {slot ? (
          <View testID={`ai-settings-${index}-chart`} style={s.slot}>
            {slot}
          </View>
        ) : null}
        {suggestion.limits.length ? (
          <View style={s.section} testID={`ai-settings-${index}-limits`}>
            <Text accessibilityRole="header" style={[s.heading, rtl]}>
              {copy.limitsTitle}
            </Text>
            {suggestion.limits.map(limit => (
              <View key={limit} style={[s.limit, reverse]}>
                <Icon name="alert-circle-outline" color={ALERT} size={17} />
                <Text style={[s.limitText, rtl]}>{copy.limits[limit]}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <Pressable
          testID={`ai-settings-${index}-all`}
          accessibilityRole="button"
          accessibilityState={{expanded: open}}
          onPress={() => setOpen(shown => !shown)}
          style={({pressed}) => [s.toggle, reverse, pressed && s.pressed]}>
          <Text style={[s.toggleText, s.grow, rtl]}>
            {`${copy.all} · ${copy.changes(changes)}`}
          </Text>
          <Icon
            name={open ? 'chevron-up' : 'chevron-down'}
            color={colors.ink}
            size={24}
          />
        </Pressable>
        {open ? (
          <View testID={`ai-settings-${index}-table`}>
            {section('basal', copy.basal, copy.basalUnit, suggestion.basal)}
            {section('isf', copy.isf, suggestion.isfUnit, suggestion.isf)}
            {section(
              'carb',
              copy.carbRatio,
              copy.carbUnit,
              suggestion.carbRatio,
            )}
            <Text style={[s.muted, s.footer, rtl]}>{copy.footer}</Text>
          </View>
        ) : null}
        {onTurnOff ? (
          <Pressable
            testID={`ai-settings-${index}-off`}
            accessibilityRole="button"
            onPress={onTurnOff}
            style={({pressed}) => [s.off, pressed && s.pressed]}>
            <Text style={[s.offText, rtl]}>{copy.off}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** The opt-in. Nothing is computed until the person ticks and confirms. */
export function ChatSettingsOffer({
  locale,
  index,
  busy,
  onAccept,
}: {
  locale: AiLocale;
  index: number;
  busy: boolean;
  onAccept: () => Promise<void>;
}) {
  const {s, colors} = useStyles();
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = COPY[locale];
  const he = locale === 'he';
  const rtl = he && s.rtl;
  const reverse = he && s.reverse;
  const disabled = !checked || busy;
  return (
    <View style={s.card} testID={`ai-settings-offer-${index}`}>
      <Warning locale={locale} />
      <View style={s.body}>
        <Text accessibilityRole="header" style={[s.title, rtl]}>
          {copy.offerTitle}
        </Text>
        {copy.offerPoints.map(point => (
          <View key={point} style={[s.limit, reverse]}>
            <Text style={s.bullet}>{'•'}</Text>
            <Text style={[s.limitText, rtl]}>{point}</Text>
          </View>
        ))}
        <Pressable
          testID={`ai-settings-offer-${index}-check`}
          accessibilityRole="checkbox"
          accessibilityState={{checked}}
          onPress={() => setChecked(value => !value)}
          style={({pressed}) => [s.check, reverse, pressed && s.pressed]}>
          <Icon
            name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'}
            color={checked ? ALERT : colors.control}
            size={26}
          />
          <Text style={[s.checkText, rtl]}>{copy.accept}</Text>
        </Pressable>
        <Pressable
          testID={`ai-settings-offer-${index}-enable`}
          accessibilityRole="button"
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={() => {
            setFailed(false);
            onAccept().catch(() => setFailed(true));
          }}
          style={({pressed}) => [
            s.enable,
            disabled && s.disabled,
            pressed && s.pressed,
          ]}>
          <Text style={s.enableText}>{copy.enable}</Text>
        </Pressable>
        {failed ? (
          <Text accessibilityLiveRegion="polite" style={[s.muted, rtl]}>
            {copy.failed}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1},
    pressed: {opacity: 0.6},
    card: {
      marginTop: 14,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: ALERT,
      backgroundColor: colors.surface,
      overflow: 'hidden',
    },
    alert: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: ALERT,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    alertTitle: {
      fontSize: 18,
      lineHeight: 24,
      fontWeight: '800',
      color: ON_ALERT,
    },
    alertBody: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      color: ON_ALERT,
    },
    alertCompact: {gap: 8, paddingVertical: 7},
    body: {padding: 14, gap: 6},
    start: {
      marginTop: 6,
      padding: 12,
      gap: 8,
      borderRadius: 14,
      backgroundColor: colors.soft,
    },
    startTitle: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '800',
      color: colors.teal,
    },
    pick: {flexDirection: 'row', gap: 10},
    pickHead: {flexDirection: 'row', alignItems: 'center', gap: 8},
    pickWhere: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.muted,
    },
    pickLine: {
      fontSize: 18,
      lineHeight: 25,
      fontWeight: '800',
      color: colors.ink,
      fontVariant: ['tabular-nums'],
    },
    badge: {
      width: 24,
      height: 24,
      marginTop: 1,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.teal,
    },
    badgeText: {fontSize: 13, fontWeight: '800', color: colors.onTeal},
    apply: {fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.ink},
    spark: {marginTop: 8, gap: 2},
    legendRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
    swatch: {width: 14, height: 3, borderRadius: 2},
    swatchNow: {
      height: 0,
      borderRadius: 0,
      borderTopWidth: 2,
      borderStyle: 'dashed',
      borderColor: colors.muted,
    },
    link: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
    },
    slot: {marginTop: 6},
    toggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 48,
      marginTop: 8,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    toggleText: {
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '700',
      color: colors.ink,
    },
    title: {fontSize: 17, lineHeight: 24, fontWeight: '700', color: colors.ink},
    section: {marginTop: 12},
    heading: {
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.ink,
      marginBottom: 4,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 34,
      paddingHorizontal: 8,
      borderRadius: 8,
    },
    moved: {backgroundColor: colors.soft},
    hours: {flex: 1.5},
    cell: {flex: 1, textAlign: 'center'},
    delta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    columnLabel: {
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '600',
      color: colors.muted,
    },
    value: {
      fontSize: 15,
      lineHeight: 21,
      color: colors.ink,
      fontVariant: ['tabular-nums'],
    },
    strong: {fontWeight: '800'},
    muted: {fontSize: 13, lineHeight: 19, color: colors.muted},
    total: {
      marginTop: 6,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.ink,
    },
    limit: {flexDirection: 'row', gap: 8, marginTop: 4},
    limitText: {flex: 1, fontSize: 14, lineHeight: 20, color: colors.ink},
    bullet: {fontSize: 14, lineHeight: 20, color: colors.ink},
    footer: {marginTop: 12},
    off: {minHeight: 44, justifyContent: 'center'},
    offText: {fontSize: 14, fontWeight: '600', color: colors.teal},
    check: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 48,
      marginTop: 8,
    },
    checkText: {
      flex: 1,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.ink,
    },
    enable: {
      minHeight: 48,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ALERT,
    },
    disabled: {opacity: 0.4},
    enableText: {fontSize: 16, fontWeight: '800', color: ON_ALERT},
  }),
);
