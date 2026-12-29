import React, {useMemo, useState} from 'react';
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native';
import Svg, {Circle, Line, Path, Rect} from 'react-native-svg';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import type {
  SettingsSimulation,
  SettingsSimulationMarker,
  SettingsSimulationMarkerKind,
  SettingsSimulationPoint,
} from '../../modules/settingsSuggestions/domain/simulationTypes';
import {type ChatPalette, chatStyles} from './ChatTheme';

/** The same loud red as the settings warning, in every theme. */
export const SIMULATION_ALERT = '#D50000';
const ON_ALERT = '#FFFFFF';

const DAY = 1440;
const KINDS: readonly SettingsSimulationMarkerKind[] = [
  'basalUp',
  'basalDown',
  'carbRatio',
  'sensitivity',
  'lowRisk',
  'biggestEffect',
];
const PERCENT_KINDS: readonly SettingsSimulationMarkerKind[] = [
  'basalUp',
  'basalDown',
  'carbRatio',
  'sensitivity',
];

const COPY = {
  he: {
    title: 'סימולציה: יום ממוצע עם ההגדרות המוצעות',
    caption: (days: number) =>
      `מודל של יום ממוצע לפי ${days} ימי נתונים. זו לא תחזית.`,
    unit: 'מ״ג/ד״ל',
    target: 'טווח היעד',
    band: 'החצי האמצעי של המדידות',
    recorded: 'חציון נמדד',
    simulated: 'חציון בסימולציה',
    kinds: {
      basalUp: 'בזאל למעלה',
      basalDown: 'בזאל למטה',
      carbRatio: 'יחס פחמימות',
      sensitivity: 'רגישות',
      lowRisk: 'סיכון להיפו',
      biggestEffect: 'ההשפעה הגדולה ביותר',
    } satisfies Record<SettingsSimulationMarkerKind, string>,
    basal: 'בזאל',
    inRange: 'זמן בטווח',
    below70: 'מתחת ל־70',
    now: 'עכשיו',
    inSimulation: 'בסימולציה',
    openWide: 'פתיחה לרוחב',
    readRecorded: 'נמדד',
    readSimulated: 'בסימולציה',
    difference: 'הפרש',
    spoken: {
      intro: (days: number) =>
        `גרף סימולציה של יום ממוצע לפי ${days} ימי נתונים, עם ההגדרות המוצעות.`,
      target: (min: number, max: number) => `טווח היעד ${min} עד ${max}`,
      span: (name: string, low: string, high: string) =>
        `${name}: הנמוך ביותר ${low}, הגבוה ביותר ${high}`,
      at: 'בשעה',
      markers: 'סימונים',
    },
  },
  en: {
    title: 'Simulation: an average day with the suggested settings',
    caption: (days: number) =>
      `A model of an average day from ${days} days of data. Not a forecast.`,
    unit: 'mg/dL',
    target: 'Target range',
    band: 'Middle half of readings',
    recorded: 'Recorded median',
    simulated: 'Simulated median',
    kinds: {
      basalUp: 'Basal up',
      basalDown: 'Basal down',
      carbRatio: 'Carb ratio',
      sensitivity: 'Sensitivity',
      lowRisk: 'Low risk',
      biggestEffect: 'Biggest effect',
    } satisfies Record<SettingsSimulationMarkerKind, string>,
    basal: 'Basal',
    inRange: 'Time in range',
    below70: 'Below 70',
    now: 'Now',
    inSimulation: 'Simulated',
    openWide: 'Open wide',
    readRecorded: 'Recorded',
    readSimulated: 'Simulated',
    difference: 'Difference',
    spoken: {
      intro: (days: number) =>
        `Simulation chart of an average day from ${days} days of data, with the suggested settings.`,
      target: (min: number, max: number) => `Target range ${min} to ${max}`,
      span: (name: string, low: string, high: string) =>
        `${name}: lowest ${low}, highest ${high}`,
      at: 'at',
      markers: 'Markers',
    },
  },
};

export const simulationCopy = (locale: AiLocale) => COPY[locale];

/** Keeps signs and digits in order inside Hebrew text. */
const LTR = '\u200e';
// An isolate keeps the sign, digits and percent together in Hebrew.
const signedNumber = (value: number, suffix = '') =>
  '\u2066' +
  (value > 0 ? '+' : value < 0 ? '−' : '') +
  Math.abs(Math.round(value)) +
  suffix +
  '\u2069';
const percent = (value: number) =>
  !Number.isFinite(value)
    ? '–'
    : value > 0 && value < 0.1
    ? '<0.1%'
    : Number(value.toFixed(1)) + '%';
export const clockTime = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, '0') +
  ':' +
  String(Math.round(minute) % 60).padStart(2, '0');

export interface SimulationModel {
  readonly points: readonly SettingsSimulationPoint[];
  readonly markers: readonly SettingsSimulationMarker[];
  readonly targetMin: number;
  readonly targetMax: number;
  readonly days: number;
  readonly summary: SettingsSimulation['summary'];
}

/** Drops anything that cannot be drawn. Undefined means no chart at all. */
export function simulationModel(
  value: SettingsSimulation,
): SimulationModel | undefined {
  const points = value.points
    .filter(
      p =>
        [p.minute, p.actual, p.low, p.high, p.simulated].every(
          Number.isFinite,
        ) &&
        p.minute >= 0 &&
        p.minute < DAY,
    )
    .slice()
    .sort((a, b) => a.minute - b.minute);
  if (
    points.length < 2 ||
    !Number.isFinite(value.targetMin) ||
    !Number.isFinite(value.targetMax) ||
    value.targetMin >= value.targetMax
  ) {
    return undefined;
  }
  return {
    points,
    markers: value.markers
      .filter(
        m =>
          KINDS.includes(m.kind) &&
          Number.isFinite(m.minute) &&
          m.minute >= 0 &&
          m.minute <= DAY,
      )
      .slice()
      .sort((a, b) => a.minute - b.minute),
    targetMin: value.targetMin,
    targetMax: value.targetMax,
    days: value.days,
    summary: value.summary,
  };
}

const nearest = (points: readonly SettingsSimulationPoint[], minute: number) =>
  points.reduce((best, p) =>
    Math.abs(p.minute - minute) < Math.abs(best.minute - minute) ? p : best,
  );

function markerValue(
  marker: SettingsSimulationMarker,
  locale: AiLocale,
  withUnit: boolean,
) {
  const {value, kind} = marker;
  if (value === undefined || !Number.isFinite(value)) {
    return '';
  }
  if (PERCENT_KINDS.includes(kind)) {
    return signedNumber(value, '%');
  }
  // A low is a level, an effect is a change.
  const number =
    kind === 'lowRisk' ? LTR + Math.round(value) : signedNumber(value);
  return withUnit ? number + ' ' + COPY[locale].unit : number;
}

function markerLabel(
  marker: SettingsSimulationMarker,
  locale: AiLocale,
  wide: boolean,
) {
  const copy = COPY[locale];
  const value = markerValue(marker, locale, wide);
  if (!wide) {
    return value;
  }
  // The sign already says which way the basal moves.
  const name =
    value && (marker.kind === 'basalUp' || marker.kind === 'basalDown')
      ? copy.basal
      : copy.kinds[marker.kind];
  return value ? name + ' ' + value : name;
}

/** The whole chart in words, for screen readers and for tests. */
export function describeSimulation(
  value: SettingsSimulation,
  locale: AiLocale,
): string {
  const model = simulationModel(value);
  const copy = COPY[locale];
  if (!model) {
    return copy.title;
  }
  const span = (name: string, key: 'actual' | 'simulated') => {
    const low = model.points.reduce((a, b) => (b[key] < a[key] ? b : a));
    const high = model.points.reduce((a, b) => (b[key] > a[key] ? b : a));
    const tell = (p: SettingsSimulationPoint) =>
      `${Math.round(p[key])} ${copy.spoken.at} ${clockTime(p.minute)}`;
    return copy.spoken.span(name, tell(low), tell(high));
  };
  const {summary} = model;
  const parts = [
    copy.spoken.intro(model.days),
    `${copy.spoken.target(model.targetMin, model.targetMax)} ${copy.unit}`,
    span(copy.recorded, 'actual'),
    span(copy.simulated, 'simulated'),
    `${copy.inRange}: ${copy.now} ${percent(summary.inRangeNow)}, ${
      copy.inSimulation
    } ${percent(summary.inRangeSimulated)}`,
    `${copy.below70}: ${copy.now} ${percent(summary.below70Now)}, ${
      copy.inSimulation
    } ${percent(summary.below70Simulated)}`,
  ];
  if (model.markers.length) {
    parts.push(
      copy.spoken.markers +
        ': ' +
        model.markers
          .map(m =>
            `${clockTime(m.minute)} ${copy.kinds[m.kind]} ${markerValue(
              m,
              locale,
              true,
            )}`.trim(),
          )
          .join('; '),
    );
  }
  parts.push(copy.caption(model.days));
  return parts
    .join('. ')
    .replace(/\.\./g, '.')
    .replace(/[\u200e\u2066\u2069]/g, '');
}

function glyph(
  kind: SettingsSimulationMarkerKind,
  cx: number,
  cy: number,
  colors: ChatPalette,
  key?: string,
) {
  // A thin surface edge keeps a glyph whole where it meets a line.
  const edge = {stroke: colors.surface, strokeWidth: 1};
  switch (kind) {
    case 'basalUp':
      return (
        <Path
          key={key}
          d={`M${cx} ${cy - 6}L${cx + 6.5} ${cy + 5}L${cx - 6.5} ${cy + 5}Z`}
          fill={colors.ink}
          {...edge}
        />
      );
    case 'basalDown':
      return (
        <Path
          key={key}
          d={`M${cx} ${cy + 6}L${cx + 6.5} ${cy - 5}L${cx - 6.5} ${cy - 5}Z`}
          fill={colors.ink}
          {...edge}
        />
      );
    case 'carbRatio':
      return (
        <Rect
          key={key}
          x={cx - 5}
          y={cy - 5}
          width={10}
          height={10}
          rx={2}
          fill={colors.ink}
          {...edge}
        />
      );
    case 'sensitivity':
      return (
        <Path
          key={key}
          d={`M${cx} ${cy - 6.5}L${cx + 6.5} ${cy}L${cx} ${cy + 6.5}L${
            cx - 6.5
          } ${cy}Z`}
          fill={colors.ink}
          {...edge}
        />
      );
    case 'lowRisk':
      return (
        <React.Fragment key={key}>
          <Circle cx={cx} cy={cy} r={7} fill={SIMULATION_ALERT} {...edge} />
          <Path
            d={`M${cx} ${cy - 4}L${cx} ${cy + 1}`}
            stroke={ON_ALERT}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <Circle cx={cx} cy={cy + 4} r={1.1} fill={ON_ALERT} />
        </React.Fragment>
      );
    case 'biggestEffect': {
      const star = Array.from({length: 10}, (_, i) => {
        const r = i % 2 ? 3.2 : 7.5;
        const a = (Math.PI * i) / 5 - Math.PI / 2;
        return `${i ? 'L' : 'M'}${(cx + r * Math.cos(a)).toFixed(1)} ${(
          cy +
          r * Math.sin(a)
        ).toFixed(1)}`;
      }).join('');
      return <Path key={key} d={star + 'Z'} fill={colors.teal} {...edge} />;
    }
  }
}

const GUTTER = 30;
const RIGHT = 16;
const TOP = 8;
const AXIS = 18;
const ROW = 20;

interface Placed {
  readonly marker: SettingsSimulationMarker;
  readonly x: number;
  readonly row: number;
  readonly label: string;
  readonly labelLeft: number;
  readonly labelWidth: number;
  readonly after: boolean;
}

/** Labels that would collide move a row down; the glyph stays on its time. */
function placeMarkers(
  model: SimulationModel,
  width: number,
  wide: boolean,
  locale: AiLocale,
) {
  const xAt = (minute: number) =>
    GUTTER + (minute / DAY) * (width - GUTTER - RIGHT);
  const rows: number[] = [];
  const maxRows = 3;
  const placed: Placed[] = model.markers.map(marker => {
    const x = xAt(marker.minute);
    const label = markerLabel(marker, locale, wide);
    const labelWidth = label
      ? Math.ceil(label.length * (wide ? 6.8 : 6.4)) + 4
      : 0;
    // Near the right edge the label goes before the glyph.
    const after = x + 10 + labelWidth <= width;
    const start = after || !label ? x - 8 : x - 10 - labelWidth;
    const end = after && label ? x + 10 + labelWidth : x + 8;
    let row = rows.findIndex(taken => start >= taken + 4);
    if (row < 0) {
      row = rows.length < maxRows ? rows.length : maxRows - 1;
    }
    rows[row] = Math.max(rows[row] ?? -Infinity, end);
    return {
      marker,
      x,
      row,
      label,
      labelLeft: after ? x + 10 : x - 10 - labelWidth,
      labelWidth,
      after,
    };
  });
  return {placed, rows: rows.length};
}

/** Height the plot needs besides the curves: hour labels and marker rows. */
export function simulationPlotExtras(
  model: SimulationModel,
  width: number,
  wide: boolean,
  locale: AiLocale,
) {
  return TOP + AXIS + placeMarkers(model, width, wide, locale).rows * ROW;
}

/**
 * Curves, axes and markers. Time always runs left to right, like the app's
 * other charts, so positions are physical and never follow the language.
 */
export function SimulationPlot({
  model,
  locale,
  width,
  height,
  wide = false,
  selected,
  onSelect,
  testID,
}: {
  model: SimulationModel;
  locale: AiLocale;
  width: number;
  /** Whole height. Left out, the plot picks one that suits the width. */
  height?: number | undefined;
  wide?: boolean | undefined;
  selected?: number | undefined;
  onSelect?: ((minute: number) => void) | undefined;
  testID?: string | undefined;
}) {
  const {s, colors} = useStyles();
  const layout = useMemo(() => {
    const {placed, rows} = placeMarkers(model, width, wide, locale);
    const extras = TOP + AXIS + rows * ROW;
    const plotHeight = Math.max(
      90,
      height === undefined
        ? Math.min(240, Math.max(150, Math.round(width * 0.5)))
        : height - extras,
    );
    const all = model.points.flatMap(p => [
      p.low,
      p.high,
      p.actual,
      p.simulated,
    ]);
    const low = Math.max(
      0,
      Math.floor((Math.min(model.targetMin, ...all) - 8) / 10) * 10,
    );
    const high = Math.ceil((Math.max(model.targetMax, ...all) + 8) / 10) * 10;
    const plotWidth = width - GUTTER - RIGHT;
    const x = (minute: number) => GUTTER + (minute / DAY) * plotWidth;
    const y = (value: number) =>
      TOP + plotHeight - ((value - low) / (high - low)) * plotHeight;
    // A gap in the readings breaks the line instead of bridging it.
    const runs: SettingsSimulationPoint[][] = [];
    for (const point of model.points) {
      const run = runs[runs.length - 1];
      const last = run?.[run.length - 1];
      if (run && last && point.minute - last.minute <= 15) {
        run.push(point);
      } else {
        runs.push([point]);
      }
    }
    const at = (
      p: SettingsSimulationPoint,
      key: keyof SettingsSimulationPoint,
    ) => `${x(p.minute).toFixed(1)} ${y(p[key]).toFixed(1)}`;
    const line = (key: 'actual' | 'simulated') =>
      runs
        .filter(run => run.length > 1)
        .map(run => run.map((p, i) => (i ? 'L' : 'M') + at(p, key)).join(''))
        .join('');
    const band = runs
      .filter(run => run.length > 1)
      .map(
        run =>
          run.map((p, i) => (i ? 'L' : 'M') + at(p, 'high')).join('') +
          run
            .slice()
            .reverse()
            .map(p => 'L' + at(p, 'low'))
            .join('') +
          'Z',
      )
      .join('');
    const targets = [model.targetMin, model.targetMax];
    const grid: number[] = [];
    for (let v = Math.ceil(low / 50) * 50; v <= high; v += 50) {
      // The target lines carry their own numbers.
      if (targets.every(t => Math.abs(y(t) - y(v)) > 15)) {
        grid.push(v);
      }
    }
    const step = plotWidth >= 760 ? 2 : plotWidth >= 480 ? 3 : 6;
    const hours = Array.from({length: 24 / step + 1}, (_, i) => i * step);
    return {
      placed,
      plotHeight,
      plotWidth,
      x,
      y,
      band,
      actual: line('actual'),
      simulated: line('simulated'),
      grid,
      targets,
      hours,
      total: plotHeight + extras,
    };
  }, [model, width, height, wide, locale]);
  const {x, y, plotHeight, plotWidth} = layout;
  const bottom = TOP + plotHeight;
  const point =
    selected === undefined ? undefined : nearest(model.points, selected);
  const pick = (offset: number) =>
    onSelect?.(
      nearest(model.points, Math.max(0, Math.min(1, offset / plotWidth)) * DAY)
        .minute,
    );
  // The browser reports a position that stays right when the view is
  // rotated; native touches do the same through the responder.
  const touch: ViewProps = !onSelect
    ? {}
    : Platform.OS === 'web'
    ? {
        onPointerDown: e => pick(e.nativeEvent.offsetX),
        onPointerMove: e => pick(e.nativeEvent.offsetX),
      }
    : {
        onStartShouldSetResponder: () => true,
        onMoveShouldSetResponder: () => wide,
        onResponderGrant: e => pick(e.nativeEvent.locationX),
        onResponderMove: e => pick(e.nativeEvent.locationX),
      };
  const targetFill = colors.range[1]![0];
  const hourText = (hour: number) =>
    String(hour).padStart(2, '0') + (plotWidth >= 480 ? ':00' : '');
  return (
    <View style={[s.plot, {width, height: layout.total}]} testID={testID}>
      <Svg width={width} height={layout.total}>
        <Rect
          x={GUTTER}
          y={y(model.targetMax)}
          width={plotWidth}
          height={y(model.targetMin) - y(model.targetMax)}
          fill={targetFill}
          opacity={0.55}
        />
        {layout.grid.map(v => (
          <Line
            key={v}
            x1={GUTTER}
            x2={width - RIGHT}
            y1={y(v)}
            y2={y(v)}
            stroke={colors.border}
            strokeWidth={1}
          />
        ))}
        {layout.hours.map(hour => (
          <Line
            key={hour}
            x1={x(hour * 60)}
            x2={x(hour * 60)}
            y1={bottom}
            y2={bottom + 4}
            stroke={colors.control}
            strokeWidth={1}
          />
        ))}
        <Line
          x1={GUTTER}
          x2={width - RIGHT}
          y1={bottom}
          y2={bottom}
          stroke={colors.control}
          strokeWidth={1}
        />
        {layout.placed.map(({marker, x: mx}, i) => (
          <Line
            key={i}
            x1={mx}
            x2={mx}
            y1={TOP}
            y2={bottom}
            stroke={
              marker.kind === 'lowRisk' ? SIMULATION_ALERT : colors.control
            }
            strokeWidth={1}
            strokeDasharray="2 4"
            opacity={marker.kind === 'lowRisk' ? 0.9 : 0.6}
          />
        ))}
        <Path d={layout.band} fill={colors.control} opacity={0.26} />
        <Path
          d={layout.actual}
          stroke={colors.ink}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          fill="none"
        />
        {/* A surface halo keeps the dashes whole where the lines cross. */}
        <Path
          d={layout.simulated}
          stroke={colors.surface}
          strokeWidth={4.5}
          strokeLinejoin="round"
          fill="none"
          opacity={0.7}
        />
        <Path
          d={layout.simulated}
          stroke={colors.teal}
          strokeWidth={2.5}
          strokeDasharray="7 4"
          strokeLinejoin="round"
          fill="none"
        />
        {layout.placed.map(({marker, x: mx}, i) => (
          <Circle
            key={i}
            cx={mx}
            cy={y(nearest(model.points, marker.minute).simulated)}
            r={3.5}
            fill={colors.surface}
            stroke={marker.kind === 'lowRisk' ? SIMULATION_ALERT : colors.teal}
            strokeWidth={2}
          />
        ))}
        {point ? (
          <>
            <Line
              x1={x(point.minute)}
              x2={x(point.minute)}
              y1={TOP}
              y2={bottom}
              stroke={colors.ink}
              strokeWidth={1}
            />
            <Circle
              cx={x(point.minute)}
              cy={y(point.actual)}
              r={4.5}
              fill={colors.ink}
              stroke={colors.surface}
              strokeWidth={2}
            />
            <Circle
              cx={x(point.minute)}
              cy={y(point.simulated)}
              r={4.5}
              fill={colors.teal}
              stroke={colors.surface}
              strokeWidth={2}
            />
          </>
        ) : null}
        {layout.placed.map(({marker, x: mx, row}, i) =>
          glyph(
            marker.kind,
            mx,
            bottom + AXIS + row * ROW + ROW / 2,
            colors,
            String(i),
          ),
        )}
      </Svg>
      {[...layout.grid, ...layout.targets].map(v => (
        <Text
          key={v}
          style={[
            s.tick,
            s.yTick,
            {top: y(v) - 8},
            layout.targets.includes(v) && s.targetTick,
          ]}>
          {v}
        </Text>
      ))}
      {layout.hours.map(hour => (
        <Text
          key={hour}
          style={[s.tick, s.xTick, {left: x(hour * 60) - 22, top: bottom + 4}]}>
          {hourText(hour)}
        </Text>
      ))}
      {layout.placed.map((item, i) =>
        item.label ? (
          <Text
            key={i}
            numberOfLines={1}
            style={[
              s.markerText,
              wide && s.markerTextWide,
              item.marker.kind === 'lowRisk' && s.alertText,
              {
                left: item.labelLeft,
                width: item.labelWidth,
                top: bottom + AXIS + item.row * ROW + 2,
                textAlign: item.after ? 'left' : 'right',
              },
            ]}>
            {item.label}
          </Text>
        ) : null,
      )}
      {onSelect ? (
        <View
          testID={testID ? testID + '-touch' : undefined}
          style={[
            s.touch,
            {left: GUTTER, top: 0, width: plotWidth, height: bottom},
          ]}
          {...touch}
        />
      ) : null}
    </View>
  );
}

function LegendGlyph({kind}: {kind: SettingsSimulationMarkerKind}) {
  const {colors} = useStyles();
  return (
    <Svg width={16} height={16}>
      {glyph(kind, 8, 8, colors)}
    </Svg>
  );
}

export function SimulationLegend({
  model,
  locale,
  markers,
}: {
  model: SimulationModel;
  locale: AiLocale;
  /** The wide view names each marker in place, so it leaves these out. */
  markers: boolean;
}) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const he = locale === 'he';
  const item = (key: string, swatch: React.ReactNode, label: string) => (
    <View key={key} style={[s.legendItem, he && s.reverse]}>
      {swatch}
      <Text style={[s.small, he && s.rtl]}>{label}</Text>
    </View>
  );
  const kinds = markers
    ? KINDS.filter(kind => model.markers.some(m => m.kind === kind))
    : [];
  return (
    <View style={[s.legend, he && s.reverse]}>
      {item(
        'recorded',
        <Svg width={24} height={12}>
          <Line
            x1={1}
            x2={23}
            y1={6}
            y2={6}
            stroke={colors.ink}
            strokeWidth={2}
          />
        </Svg>,
        copy.recorded,
      )}
      {item(
        'simulated',
        <Svg width={24} height={12}>
          <Line
            x1={1}
            x2={23}
            y1={6}
            y2={6}
            stroke={colors.teal}
            strokeWidth={2.5}
            strokeDasharray="7 4"
          />
        </Svg>,
        copy.simulated,
      )}
      {item('band', <View style={[s.swatch, s.bandSwatch]} />, copy.band)}
      {item(
        'target',
        <View style={[s.swatch, {backgroundColor: colors.range[1]![0]}]} />,
        `${copy.target} ${LTR}${model.targetMin}–${model.targetMax}`,
      )}
      {kinds.map(kind =>
        item(
          kind,
          <LegendGlyph kind={kind} />,
          copy.kinds[kind] +
            (kind === 'lowRisk' || kind === 'biggestEffect'
              ? ` (${copy.unit})`
              : ''),
        ),
      )}
    </View>
  );
}

export function SimulationSummary({
  model,
  locale,
  row = false,
}: {
  model: SimulationModel;
  locale: AiLocale;
  row?: boolean | undefined;
}) {
  const {s} = useStyles();
  const copy = COPY[locale];
  const he = locale === 'he';
  const {summary} = model;
  const line = (label: string, now: number, simulated: number) => (
    <View style={[s.summaryRow, he && s.reverse]}>
      <Text style={[s.summaryLabel, !row && s.grow, he && s.rtl]}>{label}</Text>
      <Text style={[s.summaryValue, he && s.rtl]}>
        {`${copy.now} ${LTR}${percent(now)}`}
      </Text>
      <Text style={[s.summaryValue, s.strong, he && s.rtl]}>
        {`${copy.inSimulation} ${LTR}${percent(simulated)}`}
      </Text>
    </View>
  );
  return (
    <View style={[s.summary, row && s.summaryWide, row && he && s.reverse]}>
      {line(copy.inRange, summary.inRangeNow, summary.inRangeSimulated)}
      {line(copy.below70, summary.below70Now, summary.below70Simulated)}
    </View>
  );
}

/** One time of day in numbers. Empty space is kept so nothing jumps. */
export function SimulationReadout({
  model,
  locale,
  minute,
  hint,
}: {
  model: SimulationModel;
  locale: AiLocale;
  minute: number | undefined;
  hint?: string | undefined;
}) {
  const {s} = useStyles();
  const copy = COPY[locale];
  const he = locale === 'he';
  if (minute === undefined) {
    return hint ? (
      <View style={s.readout}>
        <Text style={[s.small, he && s.rtl]}>{hint}</Text>
      </View>
    ) : null;
  }
  const p = nearest(model.points, minute);
  const cell = (label: string, value: string, strong = false) => (
    <Text style={[s.readoutText, he && s.rtl]}>
      {label ? label + ' ' : ''}
      <Text style={[s.readoutValue, strong && s.strong]}>{value}</Text>
    </Text>
  );
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[s.readout, s.readoutOn, he && s.reverse]}>
      {cell('', LTR + clockTime(p.minute), true)}
      {cell(copy.readRecorded, LTR + Math.round(p.actual))}
      {cell(copy.readSimulated, LTR + Math.round(p.simulated))}
      {cell(
        copy.difference,
        `${signedNumber(Math.round(p.simulated) - Math.round(p.actual))} ${
          copy.unit
        }`,
        true,
      )}
    </View>
  );
}

/** The chart as it sits inside a chat card. */
export function SettingsSimulationChart({
  simulation,
  locale,
  index,
  onOpenWide,
}: {
  simulation: SettingsSimulation;
  locale: AiLocale;
  index: number;
  onOpenWide?: (() => void) | undefined;
}) {
  const {s, colors} = useStyles();
  const [width, setWidth] = useState(328);
  const [selected, setSelected] = useState<number>();
  const model = useMemo(() => simulationModel(simulation), [simulation]);
  if (!model) {
    return null;
  }
  const copy = COPY[locale];
  const he = locale === 'he';
  const rtl = he && s.rtl;
  const id = `ai-simulation-${index}`;
  const measure = (event: LayoutChangeEvent) => {
    const next = Math.floor(event.nativeEvent.layout.width);
    if (next >= 200 && next !== width) {
      setWidth(next);
    }
  };
  return (
    <View style={s.root} testID={id} onLayout={measure}>
      <View style={[s.header, he && s.reverse]}>
        <Text accessibilityRole="header" style={[s.title, s.grow, rtl]}>
          {copy.title}
        </Text>
        {onOpenWide ? (
          <Pressable
            testID={id + '-wide'}
            accessibilityRole="button"
            accessibilityLabel={copy.openWide}
            hitSlop={6}
            onPress={onOpenWide}
            style={({pressed}) => [
              s.wideButton,
              he && s.reverse,
              pressed && s.pressed,
            ]}>
            <Icon name="arrow-expand" color={colors.teal} size={18} />
            <Text style={s.wideText}>{copy.openWide}</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={[s.small, rtl]}>{copy.unit}</Text>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={describeSimulation(simulation, locale)}>
        <SimulationPlot
          testID={id + '-plot'}
          model={model}
          locale={locale}
          width={width}
          selected={selected}
          onSelect={setSelected}
        />
      </View>
      <SimulationReadout model={model} locale={locale} minute={selected} />
      <SimulationLegend model={model} locale={locale} markers />
      <SimulationSummary model={model} locale={locale} />
      <Text style={[s.small, s.caption, rtl]}>{copy.caption(model.days)}</Text>
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1},
    pressed: {opacity: 0.6},
    strong: {fontWeight: '700', color: colors.ink},
    root: {
      marginTop: 10,
      paddingTop: 12,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    header: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
    title: {fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink},
    small: {fontSize: 12, lineHeight: 17, color: colors.muted},
    wideButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 34,
      paddingHorizontal: 10,
      borderRadius: 17,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.soft,
    },
    wideText: {fontSize: 13, fontWeight: '700', color: colors.teal},
    plot: {marginTop: 2},
    touch: {position: 'absolute'},
    tick: {
      position: 'absolute',
      fontSize: 11,
      lineHeight: 16,
      color: colors.muted,
      fontVariant: ['tabular-nums'],
      writingDirection: 'ltr',
    },
    yTick: {left: 0, width: GUTTER - 5, textAlign: 'right'},
    targetTick: {fontWeight: '700', color: colors.ink},
    xTick: {width: 44, textAlign: 'center'},
    markerText: {
      position: 'absolute',
      fontSize: 11,
      lineHeight: 16,
      fontWeight: '700',
      color: colors.ink,
      fontVariant: ['tabular-nums'],
    },
    markerTextWide: {fontSize: 12},
    alertText: {color: colors.error},
    legend: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: 12,
      rowGap: 2,
      marginTop: 6,
    },
    legendItem: {flexDirection: 'row', alignItems: 'center', gap: 5},
    swatch: {width: 16, height: 10, borderRadius: 2},
    bandSwatch: {backgroundColor: colors.control, opacity: 0.4},
    summary: {
      marginTop: 8,
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.soft,
      gap: 4,
    },
    summaryWide: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: 22,
      marginTop: 0,
      paddingVertical: 6,
    },
    summaryRow: {flexDirection: 'row', alignItems: 'baseline', gap: 10},
    summaryLabel: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      color: colors.ink,
    },
    summaryValue: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.muted,
      fontVariant: ['tabular-nums'],
    },
    readout: {minHeight: 30, justifyContent: 'center'},
    readoutOn: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'flex-start',
      columnGap: 14,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: colors.soft,
    },
    readoutText: {fontSize: 13, lineHeight: 19, color: colors.muted},
    readoutValue: {
      fontWeight: '600',
      color: colors.ink,
      fontVariant: ['tabular-nums'],
    },
    caption: {marginTop: 8},
  }),
);
