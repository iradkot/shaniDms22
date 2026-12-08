import React, {useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {DestinationLocale} from '../destinations';
import {productUiTokens} from '../ui';
import type {
  AlertAlarmRuntime,
  AlertBackgroundCheckId,
  AlertBackgroundMonitoringRuntime,
} from './runtime';

const COPY = {
  en: {
    alarmHelp:
      'Rings at alarm volume, like an alarm clock, even when the phone is on silent. It rings for up to 5 minutes or until you press Stop or Snooze.',
    alarmSound: 'Alarm sound',
    alarmSoundDefault: 'Phone default alarm sound',
    alarmSoundLoading: 'Loading…',
    changeSound: 'Change sound',
    testSound: 'Test sound',
    soundPickError: 'The sound could not be changed. Try again.',
    backgroundTitle: 'Alerts while the app is closed',
    backgroundHelp:
      'This phone checks your glucose in the background about every 2 minutes. These phone settings must allow it.',
    backgroundLoading: 'Checking phone settings…',
    checks: {
      notifications: 'Notifications are allowed',
      battery: 'No battery limits for this app',
      'exact-alarms': 'On-time checks are allowed',
    },
    ok: 'Ready',
    needed: 'Needs action',
    fix: 'Fix',
    fixError: 'The phone settings could not be opened.',
    vendorHint:
      'Some phones (like Samsung or Xiaomi) have extra battery settings. If alerts arrive late, set this app to “Unrestricted” and allow it to start automatically.',
  },
  he: {
    alarmHelp:
      'מצלצלת בעוצמת השעון המעורר, גם כשהטלפון במצב שקט. הצלצול נמשך עד 5 דקות או עד שלוחצים על עצירה או נודניק.',
    alarmSound: 'צליל האזעקה',
    alarmSoundDefault: 'צליל ברירת המחדל של הטלפון',
    alarmSoundLoading: 'טוען…',
    changeSound: 'החלפת צליל',
    testSound: 'השמעת ניסיון',
    soundPickError: 'לא הצלחנו להחליף את הצליל. אפשר לנסות שוב.',
    backgroundTitle: 'התראות כשהאפליקציה סגורה',
    backgroundHelp:
      'הטלפון בודק את הסוכר ברקע בערך כל 2 דקות. הגדרות הטלפון האלה צריכות לאפשר את זה.',
    backgroundLoading: 'בודק את הגדרות הטלפון…',
    checks: {
      notifications: 'התראות מותרות',
      battery: 'אין הגבלת סוללה לאפליקציה',
      'exact-alarms': 'בדיקות בזמן מדויק מותרות',
    },
    ok: 'תקין',
    needed: 'צריך לאשר',
    fix: 'לתיקון',
    fixError: 'לא הצלחנו לפתוח את הגדרות הטלפון.',
    vendorHint:
      'בחלק מהטלפונים (כמו סמסונג או שיאומי) יש הגדרות סוללה נוספות. אם התראות מגיעות באיחור, יש להגדיר את האפליקציה כ״ללא הגבלה״ ולאפשר לה לעלות אוטומטית.',
  },
} as const;

const CHECK_ORDER: readonly AlertBackgroundCheckId[] = [
  'notifications',
  'battery',
  'exact-alarms',
];

export const AlarmSoundSettings = ({
  locale,
  alarm,
}: {
  readonly locale: DestinationLocale;
  readonly alarm: AlertAlarmRuntime;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const soundName =
    alarm.soundName === undefined
      ? copy.alarmSoundLoading
      : alarm.soundName.length > 0
      ? alarm.soundName
      : copy.alarmSoundDefault;

  const choose = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(false);
    try {
      await alarm.chooseSound();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.alarmBox} testID="alert-alarm-settings">
      <Text style={[styles.help, rtl && styles.rtlText]}>{copy.alarmHelp}</Text>
      <Text style={[styles.label, rtl && styles.rtlText]}>
        {copy.alarmSound}
      </Text>
      <Text
        style={[styles.soundName, rtl && styles.rtlText]}
        testID="alert-alarm-sound-name">
        {soundName}
      </Text>
      <View style={[styles.buttons, rtl && styles.rowReverse]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{disabled: busy}}
          disabled={busy}
          onPress={() => {
            choose().catch(() => undefined);
          }}
          style={({pressed}) => [
            styles.button,
            busy && styles.disabled,
            pressed && styles.pressed,
          ]}
          testID="alert-alarm-change-sound">
          <Text style={styles.buttonText}>{copy.changeSound}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={alarm.testSound}
          style={({pressed}) => [styles.button, pressed && styles.pressed]}
          testID="alert-alarm-test-sound">
          <Text style={styles.buttonText}>{copy.testSound}</Text>
        </Pressable>
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[styles.error, rtl && styles.rtlText]}>
          {copy.soundPickError}
        </Text>
      ) : null}
    </View>
  );
};

export const BackgroundMonitoringCard = ({
  locale,
  monitoring,
}: {
  readonly locale: DestinationLocale;
  readonly monitoring: AlertBackgroundMonitoringRuntime;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [error, setError] = useState(false);
  const runRef = useRef(0);

  const fix = async (check: AlertBackgroundCheckId) => {
    const run = runRef.current + 1;
    runRef.current = run;
    setError(false);
    try {
      await monitoring.fix(check);
    } catch {
      if (runRef.current === run) {
        setError(true);
      }
    }
  };

  return (
    <View style={styles.card} testID="alert-background-monitoring">
      <Text style={[styles.title, rtl && styles.rtlText]}>
        {copy.backgroundTitle}
      </Text>
      <Text style={[styles.help, rtl && styles.rtlText]}>
        {copy.backgroundHelp}
      </Text>
      {monitoring.checks === undefined ? (
        <Text style={[styles.help, rtl && styles.rtlText]}>
          {copy.backgroundLoading}
        </Text>
      ) : (
        CHECK_ORDER.map(check => {
          const ok = monitoring.checks?.[check] === true;
          return (
            <View
              key={check}
              style={[styles.checkRow, rtl && styles.rowReverse]}
              testID={`alert-background-check-${check}`}>
              <Text
                accessibilityLabel={`${copy.checks[check]}: ${
                  ok ? copy.ok : copy.needed
                }`}
                style={[
                  styles.checkMark,
                  ok ? styles.okText : styles.neededText,
                ]}>
                {ok ? '✓' : '!'}
              </Text>
              <View style={styles.checkTextBlock}>
                <Text style={[styles.checkLabel, rtl && styles.rtlText]}>
                  {copy.checks[check]}
                </Text>
                <Text
                  style={[
                    styles.checkStatus,
                    ok ? styles.okText : styles.neededText,
                    rtl && styles.rtlText,
                  ]}>
                  {ok ? copy.ok : copy.needed}
                </Text>
              </View>
              {ok ? null : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    fix(check).catch(() => undefined);
                  }}
                  style={({pressed}) => [
                    styles.fixButton,
                    pressed && styles.pressed,
                  ]}
                  testID={`alert-background-fix-${check}`}>
                  <Text style={styles.fixButtonText}>{copy.fix}</Text>
                </Pressable>
              )}
            </View>
          );
        })
      )}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[styles.error, rtl && styles.rtlText]}>
          {copy.fixError}
        </Text>
      ) : null}
      <Text style={[styles.hint, rtl && styles.rtlText]}>
        {copy.vendorHint}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  alarmBox: {
    borderTopColor: productUiTokens.colors.border,
    borderTopWidth: 1,
    marginTop: productUiTokens.spacing.sm,
    paddingTop: productUiTokens.spacing.md,
  },
  card: {
    backgroundColor: productUiTokens.colors.surface,
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.card,
    borderWidth: 1,
    marginTop: productUiTokens.spacing.md,
    padding: productUiTokens.spacing.lg,
  },
  title: {
    color: productUiTokens.colors.text,
    fontSize: 17,
    fontWeight: '800',
  },
  help: {
    color: productUiTokens.colors.textMuted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 6,
  },
  label: {
    color: productUiTokens.colors.text,
    fontSize: 14,
    fontWeight: '700',
    marginTop: productUiTokens.spacing.md,
  },
  soundName: {
    color: productUiTokens.colors.text,
    fontSize: 15,
    marginTop: 2,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: productUiTokens.spacing.sm,
    marginTop: productUiTokens.spacing.md,
  },
  button: {
    alignItems: 'center',
    borderColor: productUiTokens.colors.action,
    borderRadius: productUiTokens.radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: productUiTokens.spacing.lg,
  },
  buttonText: {color: productUiTokens.colors.action, fontWeight: '800'},
  checkRow: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: productUiTokens.spacing.md,
  },
  checkMark: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    width: 28,
  },
  checkTextBlock: {flex: 1, marginHorizontal: productUiTokens.spacing.sm},
  checkLabel: {
    color: productUiTokens.colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  checkStatus: {fontSize: 12, marginTop: 2},
  okText: {color: '#15803D'},
  neededText: {color: productUiTokens.colors.danger},
  fixButton: {
    alignItems: 'center',
    backgroundColor: productUiTokens.colors.action,
    borderRadius: productUiTokens.radii.pill,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: productUiTokens.spacing.lg,
  },
  fixButtonText: {color: productUiTokens.colors.actionText, fontWeight: '800'},
  hint: {
    color: productUiTokens.colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: productUiTokens.spacing.md,
  },
  error: {
    color: productUiTokens.colors.danger,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
    marginTop: 8,
  },
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  disabled: {opacity: 0.5},
  pressed: {opacity: 0.75},
});
