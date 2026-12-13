import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type {
  DailyOverviewDataSource,
  DailyOverviewPeriod,
} from '../../modules/dailyOverview';
import {
  getLocalDayPeriod,
  localDayStart,
  moveLocalDay,
} from '../../modules/dailyOverview';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  type TrendsRangeThresholds,
} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';
import type {DestinationFocus} from '../shell';
import {ProductPage} from '../ui';
import {
  DEFAULT_DAILY_OVERVIEW_PREFERENCES,
  type StoredDailyOverviewPreferences,
} from '../personalization/types';
import type {DailyOverviewPreferencesRuntime} from './runtime';
import {DAILY_OVERVIEW_COPY} from './copy';
import {
  DailyOverviewCard,
  dailyCardLabel,
  dailyCardLayout,
} from './DailyOverviewCards';
import {DailyRangeMotionContext, RangeGraphic} from './DailyRangeGraphic';
import {DailyOverviewReorderList} from './DailyOverviewReorderList';

import {DailyIcon} from './DailyIcon';
import {DailyCardPlaceholder} from './DailyCardPlaceholder';
import {DailyDayTransition, useDailyMotionEnabled} from './DailyDayTransition';
import {useDailyOverview} from './useDailyOverview';
import {dailyColors} from './dailyOverviewCardStyles';
import {
  dailyAsOfTime,
  formatDailyClock,
  formatDailyDate,
} from './dailyOverviewPresentation';

const systemNow = (): number => Date.now();
export interface DailyOverviewModuleViewProps {
  readonly locale: DestinationLocale;
  readonly dataSource: DailyOverviewDataSource;
  readonly thresholds: TrendsRangeThresholds;
  readonly focus?: DestinationFocus;
  readonly expectedSampleIntervalMs?: number;
  readonly now?: () => number;
  readonly layoutPreferences?: DailyOverviewPreferencesRuntime;
}

// A scope change unmounts the presentation session, including any pending draft.
export const DailyOverviewModuleView = (
  props: DailyOverviewModuleViewProps,
) => {
  const focusedDayStartMs =
    props.focus?.kind === 'day'
      ? localDayStart(props.focus.dayStartMs)
      : undefined;
  const [selectedDayStartMs, setSelectedDayStartMs] = useState(() =>
    localDayStart(focusedDayStartMs ?? (props.now ?? systemNow)()),
  );
  useEffect(() => {
    if (focusedDayStartMs !== undefined) {
      setSelectedDayStartMs(focusedDayStartMs);
    }
  }, [focusedDayStartMs]);
  return (
    <DailyOverviewSession
      key={`${props.layoutPreferences?.scopeKey ?? 'preview'}:${
        props.layoutPreferences?.layout ?? 'phone'
      }`}
      {...props}
      selectedDayStartMs={selectedDayStartMs}
      setSelectedDayStartMs={setSelectedDayStartMs}
    />
  );
};

interface DailyOverviewSessionProps extends DailyOverviewModuleViewProps {
  readonly selectedDayStartMs: number;
  readonly setSelectedDayStartMs: React.Dispatch<React.SetStateAction<number>>;
}

const DailyOverviewSession = ({
  locale,
  dataSource,
  thresholds,
  expectedSampleIntervalMs = DEFAULT_DAILY_CGM_INTERVAL_MS,
  now = systemNow,
  layoutPreferences,
  selectedDayStartMs,
  setSelectedDayStartMs,
}: DailyOverviewSessionProps) => {
  const copy = DAILY_OVERVIEW_COPY[locale];
  const rtl = locale === 'he';
  const motionEnabled = useDailyMotionEnabled();
  // Keep the last drawn proportions across cold loads, scoped to this data source.
  const rangeMotion = useMemo(
    () =>
      motionEnabled
        ? {current: undefined, dataSource, thresholds, expectedSampleIntervalMs}
        : undefined,
    [motionEnabled, dataSource, thresholds, expectedSampleIntervalMs],
  );
  const mounted = useRef(true);
  const savingRef = useRef(false);
  const [saved, setSaved] = useState(
    layoutPreferences?.value ?? DEFAULT_DAILY_OVERVIEW_PREFERENCES,
  );
  const [draft, setDraft] = useState<StoredDailyOverviewPreferences | null>(
    null,
  );
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved' | 'error'>(
    'idle',
  );
  const preferences = draft ?? saved;
  const canEdit = layoutPreferences?.hydrated !== false;
  const todayStartMs = localDayStart(now());
  const selectedPeriod = useMemo<DailyOverviewPeriod>(
    () => getLocalDayPeriod(selectedDayStartMs),
    [selectedDayStartMs],
  );
  const isToday = selectedDayStartMs >= todayStartMs;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    // A native host can publish an optimistic value before its disk write.
    // Only a successful save may replace the baseline of an open editor.
    if (layoutPreferences?.value && draftRef.current === null) {
      setSaved(layoutPreferences.value);
    }
  }, [layoutPreferences?.value]);
  const {overview, failed, refreshing, insulinComparison, retry} =
    useDailyOverview({
      dataSource,
      period: selectedPeriod,
      thresholds,
      expectedSampleIntervalMs,
      now,
    });
  const moveSelection = (delta: -1 | 1): void => {
    if (delta === 1 && isToday) {
      return;
    }
    setSelectedDayStartMs(current =>
      Math.min(moveLocalDay(current, delta), todayStartMs),
    );
  };
  const saveDesign = async (): Promise<void> => {
    if (!draft || savingRef.current || !canEdit) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveStatus('idle');
    try {
      await layoutPreferences?.onSave?.(draft);
      if (mounted.current) {
        setSaved(draft);
        setDraft(null);
        setSaveStatus('saved');
      }
    } catch {
      if (mounted.current) {
        setSaveStatus('error');
      }
    } finally {
      savingRef.current = false;
      if (mounted.current) {
        setSaving(false);
      }
    }
  };
  const {width, fontScale} = useWindowDimensions();
  const compactDate = width / fontScale < 370;
  const formattedDay = new Date(selectedDayStartMs).toLocaleDateString(
    locale === 'he' ? 'he-IL' : 'en-US',
    {
      weekday: 'long',
      year: 'numeric',
      month: compactDate ? 'numeric' : 'long',
      day: 'numeric',
    },
  );
  const direction = rtl && styles.rowReverse;
  const textDirection = rtl && styles.rtlText;
  const freshness = overview?.glucoseFreshness;
  const asOfTime = overview && dailyAsOfTime(overview);
  const fetchTime =
    freshness?.kind === 'fresh'
      ? localDayStart(freshness.fetchedAtMs) === todayStartMs
        ? formatDailyClock(freshness.fetchedAtMs)
        : `${formatDailyDate(freshness.fetchedAtMs)} ${formatDailyClock(
            freshness.fetchedAtMs,
          )}`
      : undefined;
  const heading = (
    <View style={[styles.pageHeader, direction]}>
      <View style={[styles.headingText, direction]}>
        <Text
          accessibilityRole="header"
          style={[styles.pageTitle, textDirection]}>
          {copy.title}
        </Text>
        {!overview && !failed ? (
          <ActivityIndicator
            size="small"
            color={dailyColors.teal}
            accessibilityLabel={copy.loading}
          />
        ) : refreshing || (failed && overview) ? (
          <View
            style={[styles.updated, direction]}
            testID={
              refreshing ? 'daily-overview-refreshing' : 'daily-overview-cached'
            }
            accessibilityState={{busy: refreshing}}>
            {refreshing ? (
              <ActivityIndicator
                size="small"
                style={styles.smallSpinner}
                color={dailyColors.teal}
                accessibilityLabel={copy.refreshing}
              />
            ) : null}
            <Text style={[styles.subtitle, textDirection]}>{copy.cached}</Text>
            {asOfTime ? (
              <Text style={[styles.subtitle, styles.numeric]}>{asOfTime}</Text>
            ) : null}
          </View>
        ) : fetchTime ? (
          <View
            style={[styles.updated, direction]}
            testID="daily-overview-updated">
            <Text style={[styles.subtitle, textDirection]}>{copy.updated}</Text>
            <Text style={[styles.subtitle, styles.numeric]}>{fetchTime}</Text>
          </View>
        ) : asOfTime ? (
          <Text style={[styles.subtitle, textDirection]}>
            {copy.asOf} {asOfTime}
          </Text>
        ) : null}
      </View>
      {!draft ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{disabled: !canEdit}}
          disabled={!canEdit}
          accessibilityLabel={copy.customize}
          testID="daily-overview-customize"
          onPress={() => {
            setDraft(saved);
            setSaveStatus('idle');
          }}
          style={({pressed}) => [
            styles.customizeButton,
            !canEdit && styles.disabled,
            pressed && styles.pressed,
          ]}>
          <DailyIcon name="settings" color={dailyColors.ink} locale={locale} />
        </Pressable>
      ) : null}
    </View>
  );
  return (
    <ProductPage
      locale={locale}
      title={copy.title}
      subtitle={copy.subtitle}
      testID="daily-overview-view"
      header={heading}
      style={styles.page}>
      <View style={styles.pageBody}>
        <View
          style={[styles.dayControls, direction]}
          testID="daily-overview-day-controls">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.previous}
            onPress={() => moveSelection(-1)}
            style={({pressed}) => [styles.dayButton, pressed && styles.pressed]}
            testID="daily-overview-previous">
            <DailyIcon
              name="back"
              color={dailyColors.ink}
              locale={locale}
              size={22}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${formattedDay}, ${
              isToday ? copy.today : copy.returnToday
            }`}
            accessibilityState={{selected: isToday}}
            onPress={() => setSelectedDayStartMs(todayStartMs)}
            style={({pressed}) => [
              styles.todayButton,
              direction,
              pressed && styles.pressed,
            ]}
            testID="daily-overview-today">
            <View style={styles.todaySlot}>
              <Text
                numberOfLines={1}
                testID="daily-overview-today-label"
                style={[styles.dayButtonText, isToday && styles.todaySelected]}>
                {isToday ? copy.today : copy.returnToday}
              </Text>
            </View>
            <View style={styles.dateViewport}>
              <DailyDayTransition
                dayStartMs={selectedDayStartMs}
                locale={locale}
                enabled={motionEnabled}>
                <Text
                  numberOfLines={2}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  style={[styles.dayTitle, rtl && styles.dateRtl]}
                  testID="daily-overview-selected-day">
                  {formattedDay}
                </Text>
              </DailyDayTransition>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.next}
            accessibilityState={{disabled: isToday}}
            disabled={isToday}
            onPress={() => moveSelection(1)}
            style={({pressed}) => [
              styles.dayButton,
              isToday && styles.disabled,
              pressed && styles.pressed,
            ]}
            testID="daily-overview-next">
            <DailyIcon
              name="forward"
              color={dailyColors.ink}
              locale={locale}
              size={22}
            />
          </Pressable>
        </View>
        {draft ? (
          <View style={styles.editor} testID="daily-overview-editor">
            <Text
              accessibilityRole="header"
              style={[styles.editorTitle, textDirection]}>
              {copy.editorTitle}
            </Text>
            <Text style={[styles.hint, textDirection]}>
              {copy.editorDescription}
            </Text>
            <View style={[styles.editorActions, direction]}>
              <Pressable
                disabled={saving || !canEdit}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: saving || !canEdit,
                  busy: saving,
                }}
                testID="daily-overview-save"
                onPress={saveDesign}
                style={({pressed}) => [
                  styles.saveButton,
                  saving && styles.disabled,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.saveText}>
                  {saving ? copy.saving : copy.save}
                </Text>
              </Pressable>
              <Pressable
                disabled={saving}
                accessibilityRole="button"
                testID="daily-overview-cancel"
                onPress={() => {
                  setDraft(null);
                  setSaveStatus('idle');
                }}
                style={styles.textButton}>
                <Text style={styles.buttonText}>{copy.cancel}</Text>
              </Pressable>
              <Pressable
                disabled={saving}
                accessibilityRole="button"
                testID="daily-overview-reset"
                onPress={() => setDraft(DEFAULT_DAILY_OVERVIEW_PREFERENCES)}
                style={styles.textButton}>
                <Text style={styles.resetText}>{copy.reset}</Text>
              </Pressable>
            </View>
            {saveStatus === 'error' ? (
              <Text
                accessibilityRole="alert"
                style={[styles.errorText, textDirection]}>
                {copy.saveFailed}
              </Text>
            ) : null}
            {!layoutPreferences?.onSave ? (
              <Text style={[styles.hint, textDirection]}>
                {copy.sessionOnly}
              </Text>
            ) : null}
            <Text style={[styles.controlTitle, textDirection]}>
              {copy.rangeStyle}
            </Text>
            <View style={[styles.styleOptions, direction]}>
              {(['ring', 'bar', 'list'] as const).map(variant => (
                <Pressable
                  key={variant}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel={copy[variant]}
                  accessibilityState={{
                    selected: draft.rangeStyle === variant,
                    disabled: saving,
                  }}
                  testID={`daily-overview-style-${variant}`}
                  onPress={() => setDraft({...draft, rangeStyle: variant})}
                  style={({pressed}) => [
                    styles.styleOption,
                    draft.rangeStyle === variant && styles.styleSelected,
                    pressed && styles.pressed,
                  ]}>
                  <View style={styles.styleIcon}>
                    <RangeGraphic
                      ranges={
                        overview?.ranges
                          ? overview.ranges
                          : {
                              veryLowPercent: 5,
                              lowPercent: 5,
                              targetPercent: 75,
                              highPercent: 10,
                              veryHighPercent: 5,
                            }
                      }
                      variant={variant}
                      miniature
                    />
                  </View>
                  <Text
                    style={[
                      styles.optionText,
                      draft.rangeStyle === variant && styles.optionSelected,
                    ]}>
                    {copy[variant]}
                  </Text>
                </Pressable>
              ))}
            </View>
            {overview ? (
              <>
                <View style={[styles.liveHeading, direction]}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveText}>{copy.live}</Text>
                </View>
                <DailyOverviewCard
                  id="ranges"
                  overview={overview}
                  locale={locale}
                  rangeStyle={draft.rangeStyle}
                  insulinComparison={insulinComparison}
                />
                <Text style={[styles.controlTitle, textDirection]}>
                  {copy.reorder}
                </Text>
                <Text style={[styles.hint, textDirection]}>
                  {copy.reorderHint}
                </Text>
                <DailyOverviewReorderList
                  locale={locale}
                  disabled={saving}
                  items={draft.cardOrder.map(id => ({
                    id,
                    label: dailyCardLabel(id, locale),
                    preview: (
                      <DailyOverviewCard
                        id={id}
                        overview={overview}
                        locale={locale}
                        rangeStyle={draft.rangeStyle}
                        insulinComparison={insulinComparison}
                        compact
                      />
                    ),
                  }))}
                  onReorder={ids => {
                    const cardOrder = ids.flatMap(id =>
                      draft.cardOrder.filter(card => card === id),
                    );
                    if (
                      cardOrder.length === draft.cardOrder.length &&
                      new Set(cardOrder).size === cardOrder.length
                    ) {
                      setDraft({...draft, cardOrder});
                    }
                  }}
                />
                <View style={[styles.editorActions, direction]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{
                      disabled: saving || !canEdit,
                      busy: saving,
                    }}
                    disabled={saving || !canEdit}
                    onPress={saveDesign}
                    style={styles.saveButton}
                    testID="daily-overview-save-bottom">
                    <Text style={styles.saveText}>
                      {saving ? copy.saving : copy.save}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => {
                      setDraft(null);
                      setSaveStatus('idle');
                    }}
                    style={styles.textButton}
                    testID="daily-overview-cancel-bottom">
                    <Text style={styles.buttonText}>{copy.cancel}</Text>
                  </Pressable>
                </View>
                {saveStatus === 'error' ? (
                  <Text
                    accessibilityRole="alert"
                    style={[styles.errorText, textDirection]}>
                    {copy.saveFailed}
                  </Text>
                ) : null}
              </>
            ) : null}
          </View>
        ) : saveStatus === 'saved' ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.savedText, textDirection]}>
            {layoutPreferences?.onSave ? copy.saved : copy.sessionOnly}
          </Text>
        ) : null}
        {failed ? (
          <View
            style={[
              styles.stateCard,
              overview && styles.inlineError,
              overview && direction,
            ]}
            testID={
              overview
                ? 'daily-overview-refresh-failed'
                : 'daily-overview-error'
            }>
            <Text
              accessibilityRole="alert"
              style={[styles.errorText, styles.failureReason, textDirection]}>
              {overview ? copy.refreshFailed : copy.failed}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={overview ? styles.textButton : styles.saveButton}
              testID="daily-overview-retry">
              <Text style={overview ? styles.buttonText : styles.saveText}>
                {copy.retry}
              </Text>
            </Pressable>
          </View>
        ) : null}
        <DailyRangeMotionContext.Provider value={rangeMotion}>
          {overview ? (
            <View testID="daily-overview-content" style={styles.cards}>
              {draft ? (
                <View style={[styles.liveHeading, direction]}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveText}>{copy.live}</Text>
                </View>
              ) : null}
              {dailyCardLayout(preferences.cardOrder).map(id => (
                <View key={id} testID={`daily-overview-card-${id}`}>
                  <DailyOverviewCard
                    id={id}
                    overview={overview}
                    locale={locale}
                    rangeStyle={preferences.rangeStyle}
                    insulinComparison={insulinComparison}
                  />
                </View>
              ))}
            </View>
          ) : !failed ? (
            <View
              testID="daily-overview-placeholders"
              style={styles.cards}
              accessibilityState={{busy: true}}>
              {dailyCardLayout(preferences.cardOrder).map(id => (
                <DailyCardPlaceholder
                  key={id}
                  id={id}
                  locale={locale}
                  rangeStyle={preferences.rangeStyle}
                />
              ))}
            </View>
          ) : null}
        </DailyRangeMotionContext.Provider>
      </View>
    </ProductPage>
  );
};

const styles = StyleSheet.create({
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  pressed: {opacity: 0.72},
  disabled: {opacity: 0.45},
  page: {backgroundColor: dailyColors.background},
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
  },
  pageBody: {width: '100%', maxWidth: 620, alignSelf: 'center'},
  headingText: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 10,
  },
  pageTitle: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
    color: dailyColors.ink,
  },
  smallSpinner: {width: 14, height: 14, transform: [{scale: 0.72}]},
  updated: {flexDirection: 'row', alignItems: 'center', gap: 4},
  subtitle: {fontSize: 12, color: dailyColors.muted},
  numeric: {writingDirection: 'ltr', fontVariant: ['tabular-nums']},
  customizeButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    width: 44,
    height: 44,
    backgroundColor: dailyColors.surface,
  },
  dayControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: dailyColors.surface,
    borderRadius: 15,
    marginVertical: 10,
    minHeight: 46,
  },
  dayButton: {
    width: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayButtonText: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: '700',
    color: dailyColors.teal,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 16,
    overflow: 'hidden',
  },
  todayButton: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 5,
  },
  todaySlot: {minWidth: 82, alignItems: 'center'},
  dateViewport: {flex: 1, overflow: 'hidden', justifyContent: 'center'},
  dateRtl: {writingDirection: 'rtl'},
  todaySelected: {backgroundColor: dailyColors.subtle},
  dayTitle: {
    fontSize: 13,
    lineHeight: 17,
    includeFontPadding: false,
    fontWeight: '600',
    flexShrink: 1,
    color: dailyColors.ink,
    textAlign: 'center',
  },
  cards: {gap: 10},
  inlineError: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  failureReason: {flexShrink: 1},
  stateCard: {
    padding: 24,
    gap: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    alignItems: 'center',
  },
  editor: {
    padding: 12,
    backgroundColor: '#EAF1F8',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#CBDDEC',
    marginBottom: 20,
  },
  editorTitle: {fontSize: 20, color: '#254F6D', fontWeight: '800'},
  hint: {color: '#627A8C', fontSize: 12, lineHeight: 19, marginTop: 6},
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 12,
    alignItems: 'center',
  },
  saveButton: {
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#286F9E',
    borderRadius: 12,
  },
  saveText: {color: '#FFFFFF', fontWeight: '700', fontSize: 13},
  textButton: {
    minHeight: 44,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {color: '#345B78', fontWeight: '600', fontSize: 13},
  resetText: {color: '#627A8C', fontSize: 12},
  controlTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#345B78',
    marginTop: 20,
    marginBottom: 8,
  },
  styleOptions: {flexDirection: 'row', gap: 8},
  styleOption: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: '#F7FAFC',
    minHeight: 86,
    gap: 5,
  },
  styleSelected: {borderColor: '#286F9E', backgroundColor: '#FFFFFF'},
  styleIcon: {height: 38, justifyContent: 'center'},
  optionText: {fontSize: 12, color: '#627A8C'},
  optionSelected: {color: '#286F9E', fontWeight: '800'},
  liveHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginVertical: 14,
  },
  liveDot: {height: 6, width: 6, borderRadius: 3, backgroundColor: '#169C79'},
  liveText: {fontSize: 12, fontWeight: '700', color: '#39806D'},
  savedText: {fontSize: 13, color: '#187F65', marginBottom: 14},
  errorText: {
    fontSize: 13,
    lineHeight: 20,
    color: '#A23438',
    marginVertical: 8,
  },
});
