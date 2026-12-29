import React, {useContext, useMemo, useState} from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {SafeAreaInsetsContext} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import type {SettingsSimulation} from '../../modules/settingsSuggestions/domain/simulationTypes';
import {chatStyles} from './ChatTheme';
import {
  describeSimulation,
  SettingsSimulationChart,
  simulationCopy,
  SimulationLegend,
  simulationModel,
  SimulationPlot,
  SimulationReadout,
  SimulationSummary,
} from './SettingsSimulationChart';

const COPY = {
  he: {
    close: 'סגירה',
    hint: 'נגיעה בגרף מציגה את המספרים באותה שעה.',
  },
  en: {
    close: 'Close',
    hint: 'Tap or move over the chart to read a time.',
  },
};

const PAD = 12;
const HEADER = 44;

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The chart on the long edge of the screen. A portrait phone gets the
 * content turned a quarter, so no native orientation lock is needed and the
 * rest of the app stays portrait.
 */
const NO_INSETS = {top: 0, right: 0, bottom: 0, left: 0};

export function SettingsSimulationFullScreen({
  simulation,
  locale,
  visible,
  onClose,
  rotate = 'auto',
}: {
  simulation: SettingsSimulation;
  locale: AiLocale;
  visible: boolean;
  onClose: () => void;
  /** 'auto' turns the content only in a narrow portrait window. */
  rotate?: 'auto' | 'always' | 'never' | undefined;
}) {
  const {s, colors} = useStyles();
  // The web shell has no safe-area provider, and needs no insets either.
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS;
  const window = useWindowDimensions();
  // The modal can be taller than the reported window on Android.
  const [measured, setMeasured] = useState<Size>();
  const [body, setBody] = useState<Size>();
  const [selected, setSelected] = useState<number>();
  const model = useMemo(() => simulationModel(simulation), [simulation]);
  if (!model) {
    return null;
  }
  const screen = measured ?? window;
  const turned =
    rotate === 'always' ||
    (rotate === 'auto' && screen.height > screen.width && screen.width < 700);
  const frame = turned
    ? {width: screen.height, height: screen.width}
    : {width: screen.width, height: screen.height};
  // After a clockwise quarter turn the content's top is the screen's right.
  const edge = turned
    ? {
        top: insets.right,
        right: insets.bottom,
        bottom: insets.left,
        left: insets.top,
      }
    : insets;
  const innerWidth = Math.max(
    240,
    frame.width - edge.left - edge.right - PAD * 2,
  );
  const copy = simulationCopy(locale);
  const own = COPY[locale];
  const he = locale === 'he';
  const rtl = he && s.rtl;
  // Until the body is measured, leave room for the rows around it.
  const plotHeight =
    body?.height ??
    Math.max(
      140,
      frame.height - edge.top - edge.bottom - PAD * 2 - HEADER - 86,
    );
  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={[
        'portrait',
        'landscape',
        'landscape-left',
        'landscape-right',
      ]}
      onRequestClose={onClose}>
      <View
        style={s.screen}
        testID="ai-simulation-wide"
        onLayout={event => {
          const {width, height} = event.nativeEvent.layout;
          if (width > 0 && height > 0) {
            setMeasured({width, height});
          }
        }}>
        <View
          testID="ai-simulation-wide-frame"
          style={[
            s.frame,
            {
              width: frame.width,
              height: frame.height,
              left: (screen.width - frame.width) / 2,
              top: (screen.height - frame.height) / 2,
              paddingTop: edge.top + PAD,
              paddingBottom: edge.bottom + PAD,
              paddingLeft: edge.left + PAD,
              paddingRight: edge.right + PAD,
            },
            turned && s.turned,
          ]}>
          <View style={[s.header, he && s.reverse]}>
            <View style={s.grow}>
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={[s.title, rtl]}>
                {copy.title}
              </Text>
              <Text numberOfLines={1} style={[s.small, rtl]}>
                {copy.caption(model.days) + ' · ' + copy.unit}
              </Text>
            </View>
            <Pressable
              testID="ai-simulation-wide-close"
              accessibilityRole="button"
              accessibilityLabel={own.close}
              hitSlop={8}
              onPress={onClose}
              style={({pressed}) => [s.close, pressed && s.pressed]}>
              <Icon name="close" color={colors.ink} size={24} />
            </Pressable>
          </View>
          <SimulationReadout
            model={model}
            locale={locale}
            minute={selected}
            hint={own.hint}
          />
          <View
            style={s.body}
            accessible
            accessibilityRole="image"
            accessibilityLabel={describeSimulation(simulation, locale)}
            onLayout={event => {
              const {width, height} = event.nativeEvent.layout;
              if (height > 0 && Math.abs(height - (body?.height ?? 0)) >= 1) {
                setBody({width, height});
              }
            }}>
            <SimulationPlot
              testID="ai-simulation-wide-plot"
              model={model}
              locale={locale}
              width={innerWidth}
              height={plotHeight}
              wide
              selected={selected}
              onSelect={setSelected}
            />
          </View>
          <View style={[s.footer, he && s.reverse]}>
            <View style={s.grow}>
              <SimulationLegend model={model} locale={locale} markers={false} />
            </View>
            <SimulationSummary model={model} locale={locale} row />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** The inline chart with its "open wide" button already wired. */
export function ChatSettingsSimulation({
  simulation,
  locale,
  index,
  initiallyWide = false,
  rotate,
}: {
  simulation: SettingsSimulation;
  locale: AiLocale;
  index: number;
  initiallyWide?: boolean | undefined;
  rotate?: 'auto' | 'always' | 'never' | undefined;
}) {
  const [wide, setWide] = useState(initiallyWide);
  return (
    <>
      <SettingsSimulationChart
        simulation={simulation}
        locale={locale}
        index={index}
        onOpenWide={() => setWide(true)}
      />
      {wide ? (
        <SettingsSimulationFullScreen
          simulation={simulation}
          locale={locale}
          visible
          rotate={rotate}
          onClose={() => setWide(false)}
        />
      ) : null}
    </>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1},
    pressed: {opacity: 0.6},
    screen: {flex: 1, backgroundColor: colors.surface, overflow: 'hidden'},
    frame: {position: 'absolute', backgroundColor: colors.surface},
    turned: {transform: [{rotate: '90deg'}]},
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      height: HEADER,
    },
    title: {fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink},
    small: {fontSize: 12, lineHeight: 17, color: colors.muted},
    close: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.soft,
    },
    body: {flex: 1, overflow: 'hidden'},
    footer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 16,
      rowGap: 4,
    },
  }),
);
