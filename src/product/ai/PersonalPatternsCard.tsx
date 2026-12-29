import React, {useRef, useState} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {
  patternClock,
  patternDayPart,
  patternEndClock,
  type PatternDayPart,
  type PersonalPattern,
} from '../../modules/personalPatterns';
import {
  MAX_PATTERN_CORRECTION_LENGTH,
  validPatternCorrection,
} from '../../services/personalChat/patternStore';
import {recommendationColors as colors} from './RecommendationControls';
import type {
  PersonalPatternItem,
  PersonalPatternsView,
} from './usePersonalPatterns';

const COPY = {
  he: {
    use: 'שימוש בצ׳אט',
    stop: 'הפסקת שימוש',
    inUse: 'בשימוש בצ׳אט',
    notAccurate: 'לא מדויק',
    hide: 'הסתרה',
    restore: 'החזרה לרשימה',
    share: 'באישור, הדפוס יישלח לשירות ה־AI יחד עם שאלות הצ׳אט שלך.',
    memoryOff: 'כדי להשתמש בדפוס בצ׳אט, יש להפעיל את הזיכרון האישי בתפריט.',
    correction: 'מה לא מדויק? (לא חובה)',
    example: 'למשל, הייתי בחופשה בשבועיים האלה',
    correctionHint: 'ההערה נשמרת רק במכשיר ולא נשלחת ל־AI.',
    invalid: 'כתבו הערה קצרה בלי קישורים, פרטי קשר או סיסמאות.',
    save: 'שמירה',
    cancel: 'ביטול',
    failed: 'השינוי לא נשמר. אפשר לנסות שוב.',
    yourNote: 'ההערה שלך: ',
    weekday: 'ימי חול',
    bright: 'נקודת אור',
    evidence: (days: number, window: number, coverage: number) =>
      `${days} ימים עם מספיק מדידות מתוך ${window} · כיסוי ${coverage}%`,
  },
  en: {
    use: 'Use in chat',
    stop: 'Stop using',
    inUse: 'Used in chat',
    notAccurate: 'Not accurate',
    hide: 'Hide',
    restore: 'Return to list',
    share:
      'If approved, this pattern is sent to the AI service with your chat questions.',
    memoryOff: 'To use a pattern in chat, turn on personal memory in the menu.',
    correction: 'What is not accurate? (optional)',
    example: 'For example, I was on vacation those two weeks',
    correctionHint: 'Your note stays on this device and is not sent to AI.',
    invalid: 'Use a short note without links, contact details or passwords.',
    save: 'Save',
    cancel: 'Cancel',
    failed: 'The change was not saved. Please try again.',
    yourNote: 'Your note: ',
    weekday: 'Weekdays',
    bright: 'Bright spot',
    evidence: (days: number, window: number, coverage: number) =>
      `${days} of ${window} days had enough readings · ${coverage}% coverage`,
  },
};

const PARTS: Record<AiLocale, Record<PatternDayPart, string>> = {
  he: {night: 'בלילה', morning: 'בבוקר', afternoon: 'בצהריים', evening: 'בערב'},
  en: {
    night: 'at night',
    morning: 'in the morning',
    afternoon: 'in the afternoon',
    evening: 'in the evening',
  },
};

const tones = {
  low: '#B4472F',
  high: '#C27A1A',
  calm: colors.teal,
} as const;
type Tone = keyof typeof tones;

/** Plain observation, in the past tense, with the numbers behind it. */
export function patternCopy(pattern: PersonalPattern, locale: AiLocale) {
  const he = locale === 'he';
  const part = (hour: number) => PARTS[locale][patternDayPart(hour)];
  const partHours = (hour: number) =>
    he
      ? `מ־${patternClock(hour)} עד ${patternEndClock(hour + 6)}`
      : `${patternClock(hour)}–${patternEndClock(hour + 6)}`;
  const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  switch (pattern.kind) {
    case 'bright-spot': {
      const x = pattern.numbers;
      return {
        title: he
          ? `${part(x.startHour)} לא נמדדו ערכים מתחת ל־${x.targetMinMgDl}`
          : `No readings below ${x.targetMinMgDl} ${part(x.startHour)}`,
        detail: he
          ? `${x.inRangePercent}% מהמדידות ${partHours(
              x.startHour,
            )} היו בטווח, בין ${x.targetMinMgDl} ל־${x.targetMaxMgDl} מ״ג/ד״ל.`
          : `${x.inRangePercent}% of readings from ${partHours(
              x.startHour,
            )} were in range (${x.targetMinMgDl}–${x.targetMaxMgDl} mg/dL).`,
      };
    }
    case 'low-cluster': {
      const x = pattern.numbers;
      const start = patternClock(x.startHour);
      const end = patternEndClock(x.endHour);
      return {
        title: he
          ? `${x.events} ירידות מתחת ל־${x.lowMgDl} התחילו בין ${start} ל־${end}`
          : `${x.events} lows below ${x.lowMgDl} started between ${start} and ${end}`,
        detail: he
          ? `זה קרה ב־${x.days} מתוך ${pattern.daysCovered} ימים. בכל שעות היממה נרשמו ${x.totalEvents} ירידות של 10 דקות לפחות.`
          : `This happened on ${x.days} of ${pattern.daysCovered} days. Across all hours there were ${x.totalEvents} lows of 10 minutes or longer.`,
      };
    }
    case 'morning-rise': {
      const x = pattern.numbers;
      return {
        title: he
          ? `ב־${x.nightsRose} מתוך ${pattern.n} לילות הסוכר עלה לקראת הבוקר`
          : `Glucose rose toward morning on ${x.nightsRose} of ${pattern.n} nights`,
        detail: he
          ? `עלייה של 20 מ״ג/ד״ל לפחות מהשעה 03:00 לשעה 06:00. ההפרש החציוני היה ${x.medianRiseMgDl} מ״ג/ד״ל.`
          : `A rise of at least 20 mg/dL from the 03:00 hour to the 06:00 hour. The median difference was ${x.medianRiseMgDl} mg/dL.`,
      };
    }
    case 'weekday-weekend': {
      const x = pattern.numbers;
      const more = x.weekendInRangePercent > x.weekdayInRangePercent;
      const gap = Math.abs(x.weekendInRangePercent - x.weekdayInRangePercent);
      return {
        title: he
          ? `בסופי שבוע היה ${more ? 'יותר' : 'פחות'} זמן בטווח`
          : `${more ? 'More' : 'Less'} time in range on weekends`,
        detail: he
          ? `הפרש של ${gap} נקודות האחוז בין ${x.weekendDays} ימי סוף שבוע ל־${x.weekdayDays} ימי חול. הטווח: בין ${x.targetMinMgDl} ל־${x.targetMaxMgDl} מ״ג/ד״ל.`
          : `A difference of ${gap} percentage points between ${x.weekendDays} weekend days and ${x.weekdayDays} weekdays. Range: ${x.targetMinMgDl}–${x.targetMaxMgDl} mg/dL.`,
      };
    }
    case 'highest-part': {
      const x = pattern.numbers;
      return {
        title: he
          ? `הסוכר היה הגבוה ביותר ${part(x.startHour)}`
          : `Glucose was highest ${part(x.startHour)}`,
        detail: he
          ? `החציון ${partHours(x.startHour)} היה ${
              x.medianMgDl
            } מ״ג/ד״ל, הגבוה מבין ארבעת חלקי היום.`
          : `The median from ${partHours(x.startHour)} was ${
              x.medianMgDl
            } mg/dL, the highest of the four parts of the day.`,
      };
    }
    case 'steadiest-part': {
      const x = pattern.numbers;
      return {
        title: he
          ? `הסוכר היה הכי יציב ${part(x.startHour)}`
          : upper(`glucose was steadiest ${part(x.startHour)}`),
        detail: he
          ? `מחצית מהמדידות ${partHours(x.startHour)} היו בתוך תחום של ${
              x.spreadMgDl
            } מ״ג/ד״ל. החציון היה ${x.medianMgDl}.`
          : `The middle half of readings from ${partHours(
              x.startHour,
            )} stayed within ${x.spreadMgDl} mg/dL. The median was ${
              x.medianMgDl
            }.`,
      };
    }
  }
}

const visual = (
  pattern: PersonalPattern,
): {icon: string; tone: Tone; hours: readonly number[]} => {
  const span = (start: number, length: number) =>
    Array.from({length}, (_, i) => (start + i) % 24);
  switch (pattern.kind) {
    case 'bright-spot':
      return {
        icon: 'star-outline',
        tone: 'calm',
        hours: span(pattern.numbers.startHour, 6),
      };
    case 'low-cluster': {
      const {startHour, endHour} = pattern.numbers;
      return {
        icon: 'arrow-down-circle-outline',
        tone: 'low',
        hours: span(startHour, (endHour - startHour + 24) % 24 || 24),
      };
    }
    case 'morning-rise':
      return {icon: 'weather-sunset-up', tone: 'high', hours: span(3, 4)};
    case 'weekday-weekend':
      return {icon: 'calendar-week', tone: 'calm', hours: []};
    case 'highest-part':
      return {
        icon: 'chart-bell-curve',
        tone: 'high',
        hours: span(pattern.numbers.startHour, 6),
      };
    case 'steadiest-part':
      return {
        icon: 'waves',
        tone: 'calm',
        hours: span(pattern.numbers.startHour, 6),
      };
  }
};

/** Time runs left to right in both languages, as in the app's charts. The
 * sentence above states the hours, so the strip is hidden from readers. */
function DayStrip({hours, color}: {hours: readonly number[]; color: string}) {
  return (
    <View
      style={s.strip}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <View style={s.track}>
        {Array.from({length: 24}, (_, hour) => (
          <View
            key={hour}
            style={[
              s.hour,
              hour % 6 === 0 && hour > 0 && s.hourMark,
              hours.includes(hour) && {backgroundColor: color},
            ]}
          />
        ))}
      </View>
      <View style={s.axis}>
        {[0, 6, 12, 18, 24].map(hour => (
          <Text key={hour} style={s.tick}>
            {patternEndClock(hour)}
          </Text>
        ))}
      </View>
    </View>
  );
}

function WeekBars({
  pattern,
  locale,
}: {
  pattern: Extract<PersonalPattern, {kind: 'weekday-weekend'}>;
  locale: AiLocale;
}) {
  const rtl = locale === 'he';
  const x = pattern.numbers;
  const weekend =
    x.weekendStartDay === 5
      ? rtl
        ? 'שישי ושבת'
        : 'Fri and Sat'
      : rtl
      ? 'שבת וראשון'
      : 'Sat and Sun';
  return (
    <View style={s.strip}>
      {[
        {
          label: COPY[locale].weekday,
          percent: x.weekdayInRangePercent,
          color: '#86B5A9',
        },
        {
          label: weekend,
          percent: x.weekendInRangePercent,
          color: colors.teal,
        },
      ].map(({label, percent, color}) => (
        <View key={label} style={[s.barRow, rtl && s.reverse]}>
          <Text style={[s.barLabel, rtl && s.rtl]}>{label}</Text>
          <View style={[s.bar, rtl && s.reverse]}>
            <View
              style={[
                s.barFill,
                {width: `${percent}%`, backgroundColor: color},
              ]}
            />
          </View>
          <Text style={s.barValue}>{percent + '%'}</Text>
        </View>
      ))}
    </View>
  );
}

function Action({
  label,
  testID,
  onPress,
  disabled,
  primary,
}: {
  label: string;
  testID: string;
  onPress: () => void;
  disabled: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled}}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        s.action,
        primary && s.actionPrimary,
        (pressed || disabled) && s.dim,
      ]}>
      <Text style={[s.actionText, primary && s.actionTextPrimary]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function PersonalPatternsCard({
  item,
  view,
  locale,
}: {
  item: PersonalPatternItem;
  view: PersonalPatternsView;
  locale: AiLocale;
}) {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {pattern, state} = item;
  const {title, detail} = patternCopy(pattern, locale);
  const {icon, tone, hours} = visual(pattern);
  const color = tones[tone];
  const [correcting, setCorrecting] = useState(false);
  const [correction, setCorrection] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const id = 'ai-pattern-' + pattern.id;
  const note = correction.trim();
  const valid = !note || validPatternCorrection(note);

  const decide = async (next: PersonalPatternItem['state'], text?: string) => {
    if (writing.current) {
      return;
    }
    writing.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await view.decide(pattern, next, text);
      setCorrecting(false);
      setCorrection('');
    } catch {
      setFailed(true);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const text = (style: object) => [style, rtl && s.rtl];
  const setAside = state === 'hidden' || state === 'notAccurate';

  return (
    <View
      testID={id}
      style={[s.card, state === 'approved' && s.approved, setAside && s.aside]}>
      <View style={[s.heading, rtl && s.reverse]}>
        <View style={[s.icon, {backgroundColor: color + '1A'}]}>
          <Icon name={icon} size={22} color={color} />
        </View>
        <View style={s.grow}>
          {pattern.kind === 'bright-spot' && !setAside ? (
            <Text style={text(s.badge)}>{copy.bright}</Text>
          ) : null}
          <Text accessibilityRole="header" style={text(s.title)}>
            {title}
          </Text>
        </View>
      </View>
      {setAside ? (
        item.correction ? (
          <Text style={text(s.detail)}>{copy.yourNote + item.correction}</Text>
        ) : null
      ) : (
        <>
          {pattern.kind === 'weekday-weekend' ? (
            <WeekBars pattern={pattern} locale={locale} />
          ) : (
            <DayStrip hours={hours} color={color} />
          )}
          <Text style={text(s.detail)}>{detail}</Text>
          <Text testID={id + '-evidence'} style={text(s.meta)}>
            {copy.evidence(
              pattern.daysCovered,
              pattern.windowDays,
              Math.floor(pattern.coveragePercent),
            )}
          </Text>
        </>
      )}
      {correcting ? (
        <View>
          <Text style={text(s.label)}>{copy.correction}</Text>
          <TextInput
            testID={id + '-correction'}
            accessibilityLabel={copy.correction}
            value={correction}
            onChangeText={setCorrection}
            editable={!busy}
            maxLength={MAX_PATTERN_CORRECTION_LENGTH}
            placeholder={copy.example}
            placeholderTextColor={colors.muted}
            style={text(s.input)}
          />
          <Text style={text(s.meta)}>
            {valid ? copy.correctionHint : copy.invalid}
          </Text>
          <View style={[s.actions, rtl && s.reverse]}>
            <Action
              primary
              label={copy.save}
              testID={id + '-correction-save'}
              disabled={busy || !valid}
              onPress={() => decide('notAccurate', note)}
            />
            <Action
              label={copy.cancel}
              testID={id + '-correction-cancel'}
              disabled={busy}
              onPress={() => {
                setCorrecting(false);
                setCorrection('');
                setFailed(false);
              }}
            />
          </View>
        </View>
      ) : setAside ? (
        <View style={[s.actions, rtl && s.reverse]}>
          <Action
            label={copy.restore}
            testID={id + '-restore'}
            disabled={busy}
            onPress={() => decide('suggested')}
          />
        </View>
      ) : (
        <>
          {state === 'approved' ? (
            <View style={[s.inUse, rtl && s.reverse]}>
              <Icon name="check-circle" size={18} color={colors.teal} />
              <Text style={s.inUseText}>{copy.inUse}</Text>
            </View>
          ) : (
            <Text style={text(s.share)}>
              {view.canShare ? copy.share : copy.memoryOff}
            </Text>
          )}
          <View style={[s.actions, rtl && s.reverse]}>
            {state === 'approved' ? (
              <Action
                label={copy.stop}
                testID={id + '-stop'}
                disabled={busy}
                onPress={() => decide('suggested')}
              />
            ) : (
              <Action
                primary
                label={copy.use}
                testID={id + '-use'}
                disabled={busy || !view.canShare}
                onPress={() => decide('approved')}
              />
            )}
            <Action
              label={copy.notAccurate}
              testID={id + '-not-accurate'}
              disabled={busy}
              onPress={() => setCorrecting(true)}
            />
            <Action
              label={copy.hide}
              testID={id + '-hide'}
              disabled={busy}
              onPress={() => decide('hidden')}
            />
          </View>
        </>
      )}
      {failed ? (
        <Text accessibilityRole="alert" style={text(s.error)}>
          {copy.failed}
        </Text>
      ) : null}
    </View>
  );
}

// The web renderer has no direction style, and its page is always LTR.
const ltr = Platform.select({native: {direction: 'ltr' as const}});

const s = StyleSheet.create({
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  reverse: {flexDirection: 'row-reverse'},
  grow: {flex: 1},
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
    marginTop: 12,
  },
  approved: {borderColor: colors.teal},
  aside: {backgroundColor: 'transparent', paddingBottom: 10},
  heading: {flexDirection: 'row', alignItems: 'center', gap: 12},
  icon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {color: colors.teal, fontSize: 12, fontWeight: '700'},
  title: {color: colors.ink, fontSize: 17, lineHeight: 24, fontWeight: '700'},
  detail: {color: colors.ink, fontSize: 14, lineHeight: 21, marginTop: 10},
  meta: {color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 4},
  share: {color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 12},
  label: {color: colors.ink, fontSize: 14, fontWeight: '600', marginTop: 14},
  strip: {marginTop: 14},
  // Fixed physical direction, independent of the interface language.
  track: {
    flexDirection: 'row',
    ...ltr,
    height: 14,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: '#E6EEEA',
  },
  hour: {flex: 1},
  hourMark: {borderLeftWidth: 1, borderLeftColor: '#FFFFFF'},
  axis: {
    flexDirection: 'row',
    ...ltr,
    justifyContent: 'space-between',
    marginTop: 4,
  },
  tick: {color: colors.muted, fontSize: 11},
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 3,
  },
  barLabel: {width: 78, color: colors.ink, fontSize: 13},
  bar: {
    flex: 1,
    flexDirection: 'row',
    height: 14,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: '#E6EEEA',
  },
  barFill: {height: 14, borderRadius: 7},
  barValue: {
    width: 38,
    textAlign: 'center',
    color: colors.ink,
    fontSize: 14,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
  },
  action: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 22,
  },
  actionPrimary: {backgroundColor: colors.teal, paddingHorizontal: 18},
  actionText: {color: colors.teal, fontSize: 14, fontWeight: '600'},
  actionTextPrimary: {color: '#FFFFFF'},
  dim: {opacity: 0.5},
  inUse: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  inUseText: {color: colors.teal, fontSize: 14, fontWeight: '700'},
  input: {
    minHeight: 48,
    marginTop: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    backgroundColor: colors.page,
    color: colors.ink,
    fontSize: 14,
  },
  error: {color: '#9F2D27', fontSize: 13, lineHeight: 19, marginTop: 8},
});
