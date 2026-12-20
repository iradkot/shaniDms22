import React, {useEffect, useRef, useState} from 'react';
import {
  View,
  ScrollView,
  Pressable,
  Text,
  useWindowDimensions,
} from 'react-native';
import type {
  DayGraphDataSource,
  DayGraphModel,
} from '../../../modules/dayGraph';
import type {TrendsRangeThresholds} from '../../../modules/trends';
import type {DestinationLocale} from '../../destinations';
import {useDayGraphView} from '../useDayGraphView';
import type {DayGraphChartPreferencesRuntime} from '../runtime';
import {DayGraphSourceStatus} from '../DayGraphSourceStatus';
import {useHistory} from './useHistory';
import {
  at,
  frame,
  hour,
  scale,
  glucoseColor,
  type WindowState,
} from './timeline';
import {
  Plot,
  Navigator,
  blue,
  purple,
  ghost,
  clock,
  stamp,
  plotBottom,
} from './Plot';
import type {GlucoseForecastSnapshot} from '../../../modules/glucoseForecast';
import {historyWidth, outlook} from './outlook';
import {Surface} from './Surface';
import {styles as s} from './styles';

interface Props {
  locale: DestinationLocale;
  model: DayGraphModel;
  source: DayGraphDataSource;
  now: number;
  interval: number;
  thresholds: TrendsRangeThresholds;
  focus: number | undefined;
  preferences: DayGraphChartPreferencesRuntime | undefined;
  forecast: GlucoseForecastSnapshot | undefined;
  fresh: boolean;
  onToday: () => void;
  refresh: number;
}
export function DayExplorer({
  locale,
  model,
  source,
  now,
  interval,
  thresholds,
  focus,
  preferences,
  forecast,
  fresh,
  onToday,
  refresh,
}: Props) {
  const he = locale === 'he',
    tr = (h: string, en: string) => (he ? h : en);
  const day = model.period.dayStartMs,
    live = now < model.period.dayEndMs,
    limit = Math.min(now, model.period.dayEndMs - 1);
  const view = useDayGraphView(day, focus, preferences);
  const combined = view.mode === 'mixed';
  const [history, setHistory] = useState(48 * hour);
  const [lens, setLens] = useState(false),
    [compare, setCompare] = useState(false),
    [settings, setSettings] = useState(false);
  const [active, setActive] = useState(false),
    [width, setWidth] = useState(300);
  const [manual, setManual] = useState<WindowState>(),
    [midnight, setMidnight] = useState(false);
  const [follow, setFollow] = useState(true);
  const [selected, setSelected] = useState<number>();
  const strip = useRef<ScrollView>(null);
  const {data, partial, pending} = useHistory(
    source,
    model,
    limit,
    history,
    compare,
    interval,
    refresh,
  );
  const duration =
    view.windowHours === 'full-day' ? 24 * hour : view.windowHours * hour;
  const baseWindow = manual
    ? frame(manual.end, manual.span, limit, history, manual.cursor)
    : midnight
    ? {
        end: limit,
        span: Math.max(1, limit - day),
        cursor: day + (limit - day) / 2,
      }
    : frame(limit, duration, limit, history);
  const window = follow
    ? {...baseWindow, end: limit, cursor: limit}
    : baseWindow;
  const {end, span, cursor} = window,
    start = end - span;
  const showFuture = live && end === limit;
  const preview = React.useMemo(
    () =>
      outlook(
        data,
        forecast,
        limit,
        fresh &&
          model.dataAvailability.deviceStatus === 'available' &&
          model.dataAvailability.treatments === 'available',
      ),
    [data, forecast, limit, fresh, model.dataAvailability],
  );
  useEffect(() => {
    setSelected(undefined);
    setMidnight(false);
    setFollow(focus === undefined);
    setManual(
      focus === undefined
        ? undefined
        : frame(
            focus + 1.5 * hour,
            3 * hour,
            Math.min(now, model.period.dayEndMs - 1),
            48 * hour,
            focus,
          ),
    );
    // A clock refresh must not undo a user's pan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, day]);
  const change = (state: WindowState) => {
    setMidnight(false);
    setSelected(undefined);
    setFollow(state.cursor === limit);
    setManual(state);
  };
  const center = (time: number, index?: number) => {
    change(frame(time + span / 2, span, limit, history, time));
    setSelected(index);
  };
  const events = data.markers.filter(m => m.time >= limit - history);
  const visible = events.filter(m => m.time >= start && m.time <= end);
  const last = events.filter(m => m.time <= cursor).length - 1;
  const current =
    selected !== undefined && events[selected]?.time === cursor
      ? selected
      : last;
  const index = visible.findIndex(m => m === events[current]);
  const select = (i: number) => {
    const item = events[i];
    if (item) {
      center(item.time, i);
    }
  };
  const previous = events[current]?.time === cursor ? current - 1 : last;
  const next = current + 1;
  useEffect(() => {
    if (!active) {
      strip.current?.scrollTo({
        x: Math.max(0, index * 108 - width / 2 + 54),
        animated: false,
      });
    }
  }, [index, width, active]);
  const onTap = (time: number, x: number, y: number) => {
    let distance = 17,
      hit = -1;
    for (const m of visible) {
      const dx =
        x -
        32 -
        historyWidth(showFuture) * scale((m.time - start) / span, lens);
      const dy = y - plotBottom(combined) - (m.kind === 'carb' ? 11 : 27);
      const d = Math.hypot(dx, dy);
      if (d < distance) {
        distance = d;
        hit = events.indexOf(m);
      }
    }
    if (hit >= 0) {
      select(hit);
      setActive(false);
    } else {
      center(time);
    }
  };
  const height = Math.min(
    (width * 334) / 360,
    Math.max(246, useWindowDimensions().height - 570),
  );
  const shared = {
    width,
    height,
    limit,
    history,
    window,
    lens,
    showFuture,
    onChange: change,
    onTap,
  };
  const plot = {
    ...shared,
    preview,
    combined,
    compare,
    data,
    markers: visible,
    thresholds,
    gap: interval * 3,
  };
  const bg = at(data.glucose, cursor),
    iob = at(data.iobPoints, cursor),
    cob = at(data.cobPoints, cursor),
    split = at(data.splitIobPoints, cursor);
  const row = [s.row, he && s.reverse];
  const button = (
    id: string,
    label: string,
    action: () => void,
    on = false,
    disabled = false,
  ) => (
    <Pressable
      key={id}
      testID={'explorer-' + id}
      accessibilityRole="button"
      accessibilityState={{selected: on, disabled}}
      disabled={disabled}
      onPress={action}
      style={({pressed}) => [
        s.button,
        on && s.selected,
        disabled && s.disabled,
        pressed && s.pressed,
      ]}>
      <Text style={[s.label, on && s.dark]}>{label}</Text>
    </Pressable>
  );
  const metric = (
    name: string,
    value: string | undefined,
    unit: string,
    color: string,
  ) => (
    <View style={s.metric}>
      <Text style={s.muted}>{name}</Text>
      <Text style={[s.value, {color}]}>
        {value ?? '—'} <Text style={s.muted}>{unit}</Text>
      </Text>
    </View>
  );
  const valueAt = (
    label: string,
    p: typeof iob,
    unit: string,
    digits: number,
  ) => (
    <Text style={s.label}>
      {label}{' '}
      {p ? stamp(p.x) + '  ·  ' + p.y.toFixed(digits) + ' ' + unit : '—'}
    </Text>
  );
  const preset = ([3, 6, 12, 24] as const).find(n => n * hour === span);
  return (
    <View testID="day-explorer" style={s.card}>
      <View style={[...row, s.group]}>
        {([3, 6, 12, 24] as const).map(n =>
          button(
            'range-' + n,
            n + tr(' ש׳', 'h'),
            () => {
              view.setWindowHours(n === 24 ? 'full-day' : n);
              setManual(undefined);
              setFollow(true);
              setSelected(undefined);
              setMidnight(false);
            },
            !midnight && preset === n,
          ),
        )}
        {button(
          'midnight',
          tr('מחצות', 'Day'),
          () => {
            setManual(undefined);
            setFollow(true);
            setSelected(undefined);
            setMidnight(true);
          },
          midnight,
        )}
      </View>
      <Text style={s.muted}>
        {stamp(start)} – {stamp(end)}
      </Text>
      <View style={row}>
        <Text style={[s.label, s.grow]}>
          {follow && live ? tr('עכשיו', 'Now') : tr('בסמן', 'Cursor')} ·{' '}
          {stamp(cursor)}
        </Text>
        {button(
          'settings',
          (combined ? tr('ביחד', 'Overlay') : tr('בנפרד', 'Separate')) + ' ⚙',
          () => setSettings(!settings),
          settings,
        )}
      </View>
      {settings && (
        <View style={s.panel}>
          <View style={row}>
            {button(
              'lens',
              tr('זכוכית מגדלת', 'Magnify'),
              () => setLens(!lens),
              lens,
            )}
            {button(
              'compare',
              tr('השוואה לאתמול', 'Compare yesterday'),
              () => setCompare(!compare),
              compare,
            )}
          </View>
          <View style={row}>
            {button(
              'separate',
              tr('בנפרד', 'Separate'),
              () => view.setMode('separate'),
              !combined,
            )}
            {button(
              'combined',
              tr('ביחד', 'Overlay'),
              () => view.setMode('mixed'),
              combined,
            )}
          </View>
          <View style={row}>
            {preferences?.onSave &&
              button(
                'save',
                tr('שמירת טווח', 'Save range'),
                () => {
                  if (preset) {
                    view.setWindowHours(preset === 24 ? 'full-day' : preset);
                    view.save();
                  }
                },
                false,
                !preset || midnight || preferences.hydrated === false,
              )}
          </View>
          {view.saveStatus === 'error' && (
            <Text style={s.muted}>{tr('השמירה נכשלה', 'Save failed')}</Text>
          )}
        </View>
      )}
      {lens && (
        <Text style={s.muted}>
          {tr(
            'הגדלה במרכז ×2.6 · ציר זמן לא אחיד',
            'Center ×2.6 · nonuniform time axis',
          )}
        </Text>
      )}
      <View style={row}>
        {metric(
          tr('סוכר', 'Glucose'),
          bg?.y.toString(),
          'mg/dL',
          bg ? glucoseColor(bg.y, thresholds) : ghost,
        )}
        {metric('IOB', iob?.y.toFixed(2), 'U', purple)}
        {metric('COB', cob?.y.toFixed(1), 'g', blue)}
      </View>
      <View style={row}>
        <Text style={[s.label, s.grow, {color: blue}]}>
          {tr('● ארוחה', '● Meal')}
        </Text>
        <Text style={[s.label, s.grow, {color: purple}]}>
          {tr('● בולוס', '● Bolus')}
        </Text>
        <Text style={[s.label, s.grow, s.low]}>{tr('נמוך', 'Low')}</Text>
        <Text style={[s.label, s.grow, s.high]}>{tr('גבוה', 'High')}</Text>
      </View>
      {combined && <Text style={s.muted}>IOB ━ U COB ┄ g</Text>}
      <View
        onLayout={event => {
          const w = Math.floor(event.nativeEvent.layout.width);
          if (w > 0) {
            setWidth(Math.min(w, 490));
          }
        }}
        style={s.center}>
        <Surface {...shared}>
          <Plot {...plot} />
        </Surface>
      </View>
      {showFuture &&
        (preview.glucose.length > 0 ||
          preview.loads.some(points => points.length)) && (
          <Text style={s.muted} testID="explorer-outlook">
            {[
              preview.glucose.length
                ? tr('צפי סוכר מ־Loop', 'Loop glucose forecast')
                : '',
              preview.loads.some(points => points.length)
                ? tr(
                    'המשך מגמת ירידה משוער בלבד · לא למינון',
                    'Estimated decline only · not for dosing',
                  )
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
      <View style={row}>
        {button(
          'previous',
          tr('אירוע קודם', 'Previous'),
          () => select(previous),
          false,
          previous < 0,
        )}
        {button('now', tr('לעכשיו', 'Now'), () => {
          if (!live) {
            onToday();
            return;
          }
          center(limit);
        })}
        {button(
          'next',
          tr('אירוע הבא', 'Next'),
          () => select(next),
          false,
          next >= events.length,
        )}
      </View>
      <View style={row}>
        {button(
          'events',
          tr('אירועים', 'Events') + ' (' + visible.length + ')',
          () => setActive(false),
          !active,
        )}
        {button(
          'active',
          tr('מה עדיין פעיל?', 'Still active?'),
          () => setActive(true),
          active,
        )}
      </View>
      {active ? (
        <View style={s.panel} testID="explorer-loads">
          {valueAt('IOB', iob, 'U', 2)}
          {split && split.x === iob?.x && (
            <Text style={s.muted}>
              {tr('בולוס', 'Bolus')} {split.bolus.toFixed(2)} U ·{' '}
              {tr('בזאל', 'Basal')} {split.basal.toFixed(2)} U
            </Text>
          )}
          {valueAt('COB', cob, 'g', 1)}
          <Text style={s.muted}>
            {tr(
              'המקור מדווח יתרות כוללות ללא שיוך לאירוע. — מציין נתון חסר.',
              'Source totals only. No per-event attribution. — means unavailable.',
            )}
          </Text>
        </View>
      ) : visible.length ? (
        <ScrollView
          horizontal
          ref={strip}
          showsHorizontalScrollIndicator={false}
          testID="explorer-cards">
          {visible.map((m, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityState={{selected: index === i}}
              testID={'explorer-card-' + i}
              style={[s.event, index === i && s.eventSelected]}
              onPress={() => select(events.indexOf(m))}>
              <Text style={s.label}>
                #{i + 1} · {clock(m.time)}
              </Text>
              <Text
                style={[s.label, {color: m.kind === 'carb' ? blue : purple}]}>
                {m.value + (m.kind === 'carb' ? ' g' : ' U')}
              </Text>
              {m.label ? (
                <Text numberOfLines={1} style={s.muted}>
                  {m.label}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <Text style={s.muted}>
          {tr('אין אירועים בטווח', 'No events in range')}
        </Text>
      )}
      <View style={row}>
        <Text style={[s.muted, s.grow]}>{tr('ניווט', 'Navigate')}</Text>
        {[24, 48].map(n =>
          button(
            'history-' + n,
            n + tr(' ש׳', 'h'),
            () => {
              setHistory(n * hour);
              setSelected(undefined);
              if (manual) {
                change(frame(end, span, limit, n * hour, cursor));
              }
            },
            history === n * hour,
          ),
        )}
      </View>
      <View style={s.center}>
        <Surface {...shared} rail>
          <Navigator {...plot} />
        </Surface>
      </View>
      {pending && (
        <Text style={s.muted}>{tr('טוען היסטוריה…', 'Loading history…')}</Text>
      )}
      {partial && (
        <Text style={s.muted}>
          {tr(
            'חלק מההיסטוריה חסר או שמור במטמון.',
            'Some history is missing or cached.',
          )}
        </Text>
      )}
      <DayGraphSourceStatus
        availability={model.dataAvailability}
        locale={locale}
      />
    </View>
  );
}
