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
  type Marker,
  glucoseColor,
  type WindowState,
} from './timeline';
import {Plot, Navigator, blue, purple, ghost, clock, stamp} from './Plot';
import type {GlucoseForecastSnapshot} from '../../../modules/glucoseForecast';
import {basalAt, basalColor} from './BasalLane';
import {markerGroups, plotHeight} from './layout';
import {
  historyWidth,
  horizon,
  futureWidth,
  forecastAt,
  outlook,
} from './outlook';
import {activeContext} from './eventContext';
import {ActiveEvents} from './ActiveEvents';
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
  const [cluster, setCluster] = useState<Marker[]>([]);
  const [forecastTime, setForecastTime] = useState<number>();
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
  const past = follow ? {...baseWindow, end: limit, cursor: limit} : baseWindow;
  const {end, span} = past,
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
  const prediction = showFuture
    ? preview.glucose.find(p => p.x === forecastTime)
    : undefined;
  const cursor = prediction?.x ?? past.cursor;
  const window = {...past, cursor};
  const canForecast = live && preview.glucose.length > 0;
  const resetSelection = () => {
    setSelected(undefined);
    setCluster([]);
    setForecastTime(undefined);
  };
  useEffect(() => {
    resetSelection();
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
    resetSelection();
    if (canForecast && state.cursor > limit) {
      setForecastTime(forecastAt(preview.glucose, limit, state.cursor)?.x);
      setActive(false);
    }
    setFollow(state.cursor >= limit);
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
  const groups = markerGroups(visible, window, lens, showFuture, combined);
  const choices =
    groups.find(g => g.items[0] === cluster[0] && g.items.length > 1)?.items ??
    [];
  const onTap = (time: number, x: number, y: number) => {
    const hit = groups
      .filter(g => Math.abs(g.x - x) <= 18 && Math.abs(g.y - y) <= 12)
      .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (hit) {
      setActive(false);
      if (hit.items.length > 1) {
        setCluster(hit.items);
        return;
      }
      select(events.indexOf(hit.items[0]!));
    } else if (showFuture && canForecast && x > 32 + historyWidth(true)) {
      change({
        ...window,
        cursor: limit + (horizon * (x - 32 - historyWidth(true))) / futureWidth,
      });
    } else {
      center(time);
    }
  };
  const height = Math.min(
    (width * plotHeight) / 360,
    Math.max(304, useWindowDimensions().height - 570),
  );
  const shared = {
    width,
    height,
    limit,
    history,
    window,
    lens,
    showFuture,
    canForecast,
    onChange: change,
    onTap,
  };
  const context = activeContext(data, cursor);
  const plot = {
    ...shared,
    preview,
    combined,
    compare,
    data,
    groups,
    related: active ? context.markers : undefined,
    selectedMarker:
      events[current]?.time === cursor ? events[current] : undefined,
    thresholds,
    gap: interval * 3,
  };
  const bg = prediction ?? at(data.glucose, cursor);
  const iob = prediction
    ? preview.loads[0]?.find(p => p.x === cursor)
    : context.iob;
  const cob = prediction
    ? preview.loads[1]?.find(p => p.x === cursor)
    : context.cob;
  const basal = basalAt(data.basal, cursor);
  const sourceLabel =
    basal?.source === 'tempBasal'
      ? tr('זמני', 'Temp')
      : basal?.source === 'suspendPump'
      ? tr('השהיה', 'Suspended')
      : basal
      ? tr('פרופיל', 'Profile')
      : '';
  const forecastIndex = prediction ? preview.glucose.indexOf(prediction) : -1;
  const stepForecast = (step: number) =>
    change({
      ...window,
      cursor: preview.glucose[forecastIndex + step]?.x ?? limit,
    });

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
  const eventCard = (m: Marker, i: number, id: string) => (
    <Pressable
      key={i}
      accessibilityRole="button"
      accessibilityState={{selected: index === i}}
      testID={id}
      style={[s.event, index === i && s.eventSelected]}
      onPress={() => select(events.indexOf(m))}>
      <Text style={s.label}>
        #{i + 1} · {clock(m.time)}
      </Text>
      <Text style={[s.label, {color: m.kind === 'carb' ? blue : purple}]}>
        {m.value + (m.kind === 'carb' ? ' g' : ' U')}
      </Text>
      {m.label ? (
        <Text numberOfLines={1} style={s.muted}>
          {m.label}
        </Text>
      ) : null}
    </Pressable>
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
              resetSelection();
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
            resetSelection();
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
          {prediction
            ? tr('צפי Loop', 'Loop forecast')
            : follow && live
            ? tr('עכשיו', 'Now')
            : tr('בסמן', 'Cursor')}{' '}
          · {stamp(cursor)}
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
          prediction ? tr('צפי סוכר', 'Forecast') : tr('סוכר', 'Glucose'),
          bg?.y.toString(),
          'mg/dL',
          prediction ? ghost : bg ? glucoseColor(bg.y, thresholds) : ghost,
        )}
        {metric(prediction ? 'IOB ≈' : 'IOB', iob?.y.toFixed(2), 'U', purple)}
        {metric(prediction ? 'COB ≈' : 'COB', cob?.y.toFixed(1), 'g', blue)}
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
      <Text testID="explorer-basal" style={[s.label, {color: basalColor}]}>
        {[
          tr('בזאל', 'Basal'),
          sourceLabel,
          basal ? Number(basal.rate.toFixed(3)) + ' U/h' : '—',
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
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
      {choices.length > 0 && (
        <View style={s.panel}>
          <View style={row}>
            <Text style={[s.label, s.grow]}>
              {choices.length} {tr('אירועים בקבוצה', 'grouped events')}
            </Text>
            {button('close-group', tr('סגירה', 'Close'), () => setCluster([]))}
          </View>
          <ScrollView horizontal testID="explorer-group">
            {choices.map((m, i) =>
              eventCard(m, visible.indexOf(m), 'explorer-choice-' + i),
            )}
          </ScrollView>
        </View>
      )}
      {showFuture && canForecast && (
        <View style={row}>
          {prediction &&
            button('forecast-back', tr('צפי קודם', 'Earlier'), () =>
              stepForecast(-1),
            )}
          {button(
            'forecast-next',
            prediction
              ? tr('צפי הבא', 'Later')
              : tr('מעבר לצפי סוכר', 'Explore forecast'),
            () => stepForecast(1),
            false,
            forecastIndex === preview.glucose.length - 1,
          )}
        </View>
      )}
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
          tr('מה עדיין פעיל?', 'Still active?') +
            (!prediction && context.markers.size
              ? ' (' + context.markers.size + ')'
              : ''),
          () => setActive(true),
          active,
          !!prediction,
        )}
      </View>
      {active ? (
        <ActiveEvents
          context={context}
          visible={visible}
          he={he}
          cursor={cursor}
          select={marker => {
            select(events.indexOf(marker));
            setActive(false);
          }}
        />
      ) : visible.length ? (
        <ScrollView
          horizontal
          ref={strip}
          showsHorizontalScrollIndicator={false}
          testID="explorer-cards">
          {visible.map((m, i) => eventCard(m, i, 'explorer-card-' + i))}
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
              resetSelection();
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
