import React, {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {
  PATTERN_MINIMUM_DAYS,
  PATTERN_STALE_AFTER_DAYS,
} from '../../modules/personalPatterns';
import {MINIMUM_ADEQUATE_COVERAGE_PERCENT} from '../../modules/trends';
import {formatDateTime} from '../time/formatEventTime';
import {PersonalPatternsCard} from './PersonalPatternsCard';
import {
  RecommendationButton,
  recommendationColors as colors,
} from './RecommendationControls';
import type {PersonalPatternsView} from './usePersonalPatterns';

const COPY = {
  he: {
    title: 'הדפוסים שלי',
    entry: 'מה חזר על עצמו בנתונים שלך',
    intro: (days: number) => `מה חזר על עצמו ב־${days} הימים המלאים האחרונים`,
    privacy: `החישוב נעשה במכשיר. רק דפוס שאישרת נשלח לשירות ה־AI, יחד עם שאלות הצ׳אט, עד ${PATTERN_STALE_AFTER_DAYS} ימים מהחישוב האחרון. כניסה למסך מעדכנת את החישוב.`,
    updated: 'חושב ב־',
    loading: 'מחפש מה חזר על עצמו…',
    error: 'לא הצלחנו לחשב את הדפוסים. צריך חיבור ל־Nightscout ונתונים מלאים.',
    retry: 'ניסיון נוסף',
    insufficientTitle: 'עוד אין מספיק מדידות',
    insufficient: `דפוסים מוצגים רק כשיש לפחות ${PATTERN_MINIMUM_DAYS} ימים עם מספיק מדידות וכיסוי של ${MINIMUM_ADEQUATE_COVERAGE_PERCENT}%.`,
    soFar: (days: number, coverage: number) =>
      `כרגע יש ${days} ימים כאלה, וכיסוי של ${coverage}%.`,
    noneTitle: 'לא נמצא דפוס ברור',
    none: 'שום דבר לא חזר על עצמו מספיק כדי להציג אותו כאן. זה לא אומר שלא היו ירידות או עליות.',
    aside: 'דפוסים שהוסתרו או סומנו כלא מדויקים',
    disclaimer:
      'אלה תצפיות על נתוני עבר. הן לא מסבירות מה גרם להן ולא מיועדות לקביעת מינונים או הגדרות.',
    close: 'סגירה',
  },
  en: {
    title: 'My patterns',
    entry: 'What has repeated in your data',
    intro: (days: number) => `What repeated in your last ${days} full days`,
    privacy: `Calculated on this device. Only patterns you approve are sent to the AI service with your chat questions, for up to ${PATTERN_STALE_AFTER_DAYS} days after they were last calculated. Opening this screen updates them.`,
    updated: 'Calculated ',
    loading: 'Looking for what repeats…',
    error:
      'Patterns could not be calculated. This needs a Nightscout connection and complete data.',
    retry: 'Try again',
    insufficientTitle: 'Not enough readings yet',
    insufficient: `Patterns appear only with at least ${PATTERN_MINIMUM_DAYS} well-covered days and ${MINIMUM_ADEQUATE_COVERAGE_PERCENT}% coverage.`,
    soFar: (days: number, coverage: number) =>
      `So far there are ${days} such days, with ${coverage}% coverage.`,
    noneTitle: 'No clear pattern found',
    none: 'Nothing repeated often enough to show here. This does not mean there were no lows or highs.',
    aside: 'Hidden or marked as not accurate',
    disclaimer:
      'These are observations about past data. They do not explain causes and are not for deciding doses or settings.',
    close: 'Close',
  },
};

/** Menu entry beside the saved memory notes. */
export function PersonalPatternsEntry({
  locale,
  onPress,
}: {
  locale: AiLocale;
  onPress: () => void;
}) {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  return (
    <Pressable
      testID="ai-patterns-open"
      accessibilityRole="button"
      accessibilityLabel={copy.title}
      onPress={onPress}
      style={({pressed}) => [
        s.entry,
        rtl && s.reverse,
        pressed && s.entryPressed,
      ]}>
      <Icon name="chart-timeline-variant" size={24} color={colors.teal} />
      <View style={s.grow}>
        <Text style={[s.entryTitle, rtl && s.rtl]}>{copy.title}</Text>
        <Text style={[s.small, rtl && s.rtl]}>{copy.entry}</Text>
      </View>
      <Icon
        name={rtl ? 'chevron-left' : 'chevron-right'}
        size={22}
        color={colors.teal}
      />
    </Pressable>
  );
}

export function PersonalPatternsContent({
  locale,
  view,
}: {
  locale: AiLocale;
  view: PersonalPatternsView;
}) {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [showAside, setShowAside] = useState(false);
  const {status, examined} = view;
  // Recalculate once each time the screen opens.
  const refresh = useRef(view.refresh);
  useEffect(() => {
    refresh.current().catch(() => undefined);
  }, []);
  const text = (style: object) => [style, rtl && s.rtl];
  const aside = view.items.filter(
    ({state}) => state === 'hidden' || state === 'notAccurate',
  );
  const visible = view.items.filter(item => !aside.includes(item));
  const cards = (items: typeof visible) =>
    items.map(item => (
      <PersonalPatternsCard
        key={item.pattern.id}
        item={item}
        view={view}
        locale={locale}
      />
    ));

  if (status === 'idle' || status === 'loading') {
    return (
      <View style={s.center} accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.teal} />
        <Text style={s.centerText}>{copy.loading}</Text>
      </View>
    );
  }
  if (status === 'error') {
    return (
      <View style={s.center} testID="ai-patterns-error">
        <Icon name="cloud-off-outline" size={36} color={colors.muted} />
        <Text accessibilityRole="alert" style={s.centerText}>
          {copy.error}
        </Text>
        <RecommendationButton
          label={copy.retry}
          testID="ai-patterns-retry"
          onPress={() => {
            view.refresh().catch(() => undefined);
          }}
        />
      </View>
    );
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.content}>
      {status === 'insufficient' ? (
        <View style={s.center} testID="ai-patterns-insufficient">
          <Icon name="timer-sand" size={36} color={colors.teal} />
          <Text style={s.centerTitle}>{copy.insufficientTitle}</Text>
          <Text style={s.centerText}>
            {copy.insufficient +
              (examined
                ? ' ' +
                  copy.soFar(
                    examined.daysCovered,
                    Math.floor(examined.coveragePercent),
                  )
                : '')}
          </Text>
        </View>
      ) : (
        <>
          <Text style={text(s.intro)}>
            {copy.intro(examined?.windowDays ?? 0)}
          </Text>
          <Text style={text(s.small)}>{copy.privacy}</Text>
          {examined ? (
            <Text style={text(s.small)}>
              {copy.updated + formatDateTime(examined.computedAt, locale)}
            </Text>
          ) : null}
          {view.items.length ? (
            cards(visible)
          ) : (
            <View style={s.center} testID="ai-patterns-none">
              <Text style={s.centerTitle}>{copy.noneTitle}</Text>
              <Text style={s.centerText}>{copy.none}</Text>
            </View>
          )}
          {aside.length ? (
            <>
              <Pressable
                testID="ai-patterns-aside"
                accessibilityRole="button"
                accessibilityState={{expanded: showAside}}
                onPress={() => setShowAside(!showAside)}
                style={[s.asideToggle, rtl && s.reverse]}>
                <Text style={text(s.asideText)}>
                  {copy.aside + ' (' + aside.length + ')'}
                </Text>
                <Icon
                  name={showAside ? 'chevron-up' : 'chevron-down'}
                  size={22}
                  color={colors.teal}
                />
              </Pressable>
              {showAside ? cards(aside) : null}
            </>
          ) : null}
        </>
      )}
      <Text style={text(s.disclaimer)}>{copy.disclaimer}</Text>
    </ScrollView>
  );
}

export function PersonalPatterns({
  locale,
  view,
  visible,
  onClose,
}: {
  locale: AiLocale;
  view: PersonalPatternsView;
  visible: boolean;
  onClose: () => void;
}) {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider style={s.page}>
        <SafeAreaView
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={s.frame}>
          <KeyboardAvoidingView
            style={s.grow}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={[s.header, rtl && s.reverse]}>
              <Text
                accessibilityRole="header"
                style={[s.headerTitle, rtl && s.rtl]}>
                {copy.title}
              </Text>
              <Pressable
                testID="ai-patterns-close"
                accessibilityRole="button"
                accessibilityLabel={copy.close}
                onPress={onClose}
                style={s.close}>
                <Icon name="close" size={24} color={colors.teal} />
              </Pressable>
            </View>
            {visible ? (
              <PersonalPatternsContent locale={locale} view={view} />
            ) : null}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const s = StyleSheet.create({
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  reverse: {flexDirection: 'row-reverse'},
  grow: {flex: 1},
  page: {flex: 1, backgroundColor: colors.page},
  frame: {flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center'},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  headerTitle: {
    flex: 1,
    paddingHorizontal: 8,
    color: colors.ink,
    fontSize: 22,
    fontWeight: '700',
  },
  close: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {paddingHorizontal: 16, paddingBottom: 32},
  intro: {color: colors.ink, fontSize: 16, lineHeight: 23, fontWeight: '600'},
  small: {color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 4},
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingVertical: 48,
    paddingHorizontal: 28,
  },
  centerTitle: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  centerText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
  asideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    marginTop: 14,
  },
  asideText: {flex: 1, color: colors.teal, fontSize: 14, fontWeight: '600'},
  disclaimer: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 20,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 72,
    padding: 18,
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
  },
  entryPressed: {backgroundColor: colors.soft},
  entryTitle: {color: colors.ink, fontSize: 16, fontWeight: '700'},
});
