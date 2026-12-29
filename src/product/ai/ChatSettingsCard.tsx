import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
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
import {chatStyles} from './ChatTheme';

/** Deliberately loud and the same in every theme. */
const ALERT = '#D50000';
const ON_ALERT = '#FFFFFF';

const COPY = {
  he: {
    warning: 'אזהרה: הערכה ניסיונית',
    warningBody:
      'חישוב אוטומטי מנתוני עבר. לא נבדק קלינית ועלול לטעות. שינוי הגדרות אינסולין עלול לגרום להיפו או להיפר. האחריות עליך.',
    title: 'הצעה לשינוי הגדרות',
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
        'חלק מהערכים נעצרו בתקרת השינוי המותרת. ייתכן שהצורך בפועל גדול יותר.',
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
    title: 'Suggested settings changes',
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
        'Some values stopped at the allowed change limit. The real need may be larger.',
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

function Warning({locale}: {locale: AiLocale}) {
  const {s} = useStyles();
  const copy = COPY[locale];
  const he = locale === 'he';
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

/** The computed table. Numbers come from the device, never from the model. */
export function ChatSettingsCard({
  value,
  locale,
  index,
  onTurnOff,
}: {
  value: SettingsSuggestion;
  locale: AiLocale;
  index: number;
  onTurnOff?: (() => void) | undefined;
}) {
  const {s, colors} = useStyles();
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
  return (
    <View style={s.card} testID={`ai-settings-${index}`}>
      <Warning locale={locale} />
      <View style={s.body}>
        <Text accessibilityRole="header" style={[s.title, rtl]}>
          {copy.title}
        </Text>
        <Text style={[s.muted, rtl]}>{copy.period(suggestion)}</Text>
        {section('basal', copy.basal, copy.basalUnit, suggestion.basal)}
        <Text selectable style={[s.total, rtl]}>
          {`${copy.daily}: ${suggestion.dailyBasal.current} ${
            he ? '←' : '→'
          } ${suggestion.dailyBasal.suggested} ${copy.units}`}
        </Text>
        {section('isf', copy.isf, suggestion.isfUnit, suggestion.isf)}
        {section(
          'carb',
          copy.carbRatio,
          copy.carbUnit,
          suggestion.carbRatio,
        )}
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
        <Text style={[s.muted, s.footer, rtl]}>{copy.footer}</Text>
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
    body: {padding: 14, gap: 6},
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
