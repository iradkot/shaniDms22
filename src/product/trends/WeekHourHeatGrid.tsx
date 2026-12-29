import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {RecurringPatterns} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';
import {productUiTokens} from '../ui';
import {RECURRING_PATTERNS_COPY} from './recurringPatternsCopy';

/** One hue per direction; darker means a larger share of the readings. */
export const PATTERN_COLORS = {
  low: ['#F8CFCD', '#EC9591', '#D9545A', '#9C1F2E'],
  high: ['#DED2F3', '#B99BE3', '#8E62C9', '#5B2F99'],
  none: '#E9F1EE',
} as const;
const STEP_LABELS = ['<10%', '10–25%', '25–50%', '50%+'] as const;
const BLOCK_START_HOURS = [0, 4, 8, 12, 16, 20] as const;

export const patternColor = (kind: 'low' | 'high', percent: number): string => {
  if (percent <= 0) {
    return PATTERN_COLORS.none;
  }
  const step = percent < 10 ? 0 : percent < 25 ? 1 : percent < 50 ? 2 : 3;
  return PATTERN_COLORS[kind][step]!;
};

export const WeekHourHeatGrid = ({
  weekdayHours,
  locale,
}: {
  readonly weekdayHours: RecurringPatterns['weekdayHours'];
  readonly locale: DestinationLocale;
}) => {
  const copy = RECURRING_PATTERNS_COPY[locale];
  const rtl = locale === 'he';
  const cells = weekdayHours.flat();
  const [selectedIndex, setSelectedIndex] = useState<number>();
  const selected =
    selectedIndex === undefined ? undefined : cells[selectedIndex];
  const move = (step: -1 | 1): void =>
    setSelectedIndex(index =>
      index === undefined
        ? index
        : (index + step + cells.length) % cells.length,
    );

  return (
    <View style={styles.card} testID="trends-patterns-grid">
      <Text
        accessibilityRole="header"
        style={[styles.title, rtl && styles.rtlText]}>
        {copy.gridTitle}
      </Text>
      <Text style={[styles.note, rtl && styles.rtlText]}>{copy.gridNote}</Text>

      <View style={styles.legend}>
        {(['high', 'low'] as const).map(kind => (
          <View key={kind} style={[styles.legendRow, rtl && styles.reverse]}>
            <Text style={[styles.legendLabel, rtl && styles.rtlText]}>
              {kind === 'high' ? copy.highLegend : copy.lowLegend}
            </Text>
            <View style={styles.legendRamp}>
              {PATTERN_COLORS[kind].map((color, index) => (
                <View key={color} style={styles.legendStep}>
                  <View
                    style={[styles.legendSwatch, {backgroundColor: color}]}
                  />
                  <Text style={styles.legendTick}>{STEP_LABELS[index]}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <View style={[styles.legendKeys, rtl && styles.reverse]}>
          <View style={[styles.legendKey, rtl && styles.reverse]}>
            <View
              style={[styles.key, {backgroundColor: PATTERN_COLORS.none}]}
            />
            <Text style={styles.legendKeyText}>{copy.none}</Text>
          </View>
          <View style={[styles.legendKey, rtl && styles.reverse]}>
            <View style={[styles.key, styles.noDataCell]} />
            <Text style={styles.legendKeyText}>{copy.noData}</Text>
          </View>
        </View>
      </View>

      {weekdayHours.map((row, weekday) => (
        <View key={weekday} style={[styles.gridRow, rtl && styles.reverse]}>
          <Text style={styles.dayLabel}>{copy.weekdays[weekday]}</Text>
          {/* Time always runs left to right, also in Hebrew. */}
          <View style={styles.hours} testID={`trends-patterns-row-${weekday}`}>
            {BLOCK_START_HOURS.map(blockStart => (
              <View key={blockStart} style={styles.block}>
                {row.slice(blockStart, blockStart + 4).map(cell => {
                  const index = weekday * 24 + cell.hour;
                  const {lowPercent, highPercent} = cell;
                  const missing =
                    lowPercent === undefined || highPercent === undefined;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${copy.cellTime(
                        copy.weekdayNames[weekday]!,
                        cell.hour,
                      )}. ${
                        missing
                          ? copy.noData
                          : copy.cellValues(highPercent, lowPercent)
                      }`}
                      accessibilityState={{selected: selectedIndex === index}}
                      key={cell.hour}
                      onPress={() => setSelectedIndex(index)}
                      style={[
                        styles.cell,
                        missing && styles.noDataCell,
                        selectedIndex === index && styles.cellSelected,
                      ]}
                      testID={`trends-patterns-cell-${weekday}-${cell.hour}`}>
                      {missing ? null : (
                        <>
                          <View
                            style={[
                              styles.half,
                              {
                                backgroundColor: patternColor(
                                  'high',
                                  highPercent,
                                ),
                              },
                            ]}
                          />
                          <View
                            style={[
                              styles.half,
                              {
                                backgroundColor: patternColor(
                                  'low',
                                  lowPercent,
                                ),
                              },
                            ]}
                          />
                        </>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      ))}
      <View style={[styles.gridRow, rtl && styles.reverse]}>
        <View style={styles.dayLabelSpace} />
        <View style={styles.hours} testID="trends-patterns-time-axis">
          {BLOCK_START_HOURS.map(hour => (
            <Text key={hour} style={styles.axisLabel}>
              {String(hour).padStart(2, '0')}:00
            </Text>
          ))}
        </View>
      </View>

      <View
        accessibilityLiveRegion="polite"
        style={[styles.detail, rtl && styles.reverse]}
        testID="trends-patterns-cell-detail">
        {selected ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.previousHour}
              onPress={() => move(-1)}
              style={({pressed}) => [styles.step, pressed && styles.pressed]}
              testID="trends-patterns-previous-hour">
              <Text style={styles.stepText}>{rtl ? '›' : '‹'}</Text>
            </Pressable>
            <View style={styles.detailText}>
              <Text style={[styles.detailTitle, rtl && styles.rtlText]}>
                {copy.cellTime(
                  copy.weekdayNames[selected.weekday]!,
                  selected.hour,
                )}
              </Text>
              <Text style={[styles.detailValue, rtl && styles.rtlText]}>
                {selected.lowPercent === undefined ||
                selected.highPercent === undefined
                  ? copy.cellNoData
                  : copy.cellValues(selected.highPercent, selected.lowPercent)}
              </Text>
              <Text style={[styles.detailBasis, rtl && styles.rtlText]}>
                {copy.cellBasis(selected.sampleCount, selected.dayCount)}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.nextHour}
              onPress={() => move(1)}
              style={({pressed}) => [styles.step, pressed && styles.pressed]}
              testID="trends-patterns-next-hour">
              <Text style={styles.stepText}>{rtl ? '‹' : '›'}</Text>
            </Pressable>
          </>
        ) : (
          <Text
            style={[styles.detailBasis, styles.flex, rtl && styles.rtlText]}>
            {copy.tapHint}
          </Text>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: {flex: 1},
  reverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  pressed: {opacity: productUiTokens.opacity.pressed},
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9EE',
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
  },
  title: {color: '#233D49', fontSize: 17, fontWeight: '700'},
  note: {color: '#647785', fontSize: 12, lineHeight: 18, marginTop: 4},
  legend: {gap: 8, marginBottom: 14, marginTop: 12},
  legendRow: {alignItems: 'flex-start', flexDirection: 'row', gap: 10},
  legendLabel: {color: '#344F62', fontSize: 12, fontWeight: '700', width: 78},
  legendRamp: {flex: 1, flexDirection: 'row', gap: 2},
  legendStep: {flex: 1},
  legendSwatch: {borderRadius: 3, height: 12},
  legendTick: {
    color: '#647785',
    fontSize: 10,
    marginTop: 2,
    writingDirection: 'ltr',
  },
  legendKeys: {flexDirection: 'row', gap: 16},
  legendKey: {alignItems: 'center', flexDirection: 'row', gap: 6},
  legendKeyText: {color: '#647785', fontSize: 11},
  key: {borderRadius: 3, height: 12, width: 12},
  gridRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    marginBottom: 5,
  },
  dayLabel: {
    color: '#536C7D',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    width: 27,
  },
  dayLabelSpace: {width: 27},
  hours: {direction: 'ltr', flex: 1, flexDirection: 'row', gap: 3},
  block: {flex: 1, flexDirection: 'row'},
  cell: {
    borderRadius: 3,
    flex: 1,
    height: 28,
    marginHorizontal: 0.5,
    overflow: 'hidden',
  },
  half: {flex: 1},
  noDataCell: {
    backgroundColor: '#FFFFFF',
    borderColor: '#C3CFD7',
    borderStyle: 'dashed',
    borderWidth: 1,
  },
  cellSelected: {borderColor: '#17202A', borderStyle: 'solid', borderWidth: 2},
  axisLabel: {
    color: '#647785',
    flex: 1,
    fontSize: 10,
    textAlign: 'left',
    writingDirection: 'ltr',
  },
  detail: {
    alignItems: 'center',
    backgroundColor: '#F3F7FA',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    minHeight: 48,
    padding: 10,
  },
  detailText: {flex: 1},
  detailTitle: {color: '#233D49', fontSize: 13, fontWeight: '700'},
  detailValue: {color: '#344F62', fontSize: 13, lineHeight: 19, marginTop: 2},
  detailBasis: {color: '#647785', fontSize: 12, lineHeight: 18},
  step: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  stepText: {color: '#225F8C', fontSize: 24, fontWeight: '700'},
});
