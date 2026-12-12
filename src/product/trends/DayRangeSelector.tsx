import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {productUiTokens} from '../ui';

interface DayRangeSelectorProps<Days extends number> {
  readonly options: readonly Days[];
  readonly selected: Days | undefined;
  readonly onSelect: (days: Days) => void;
  readonly daysLabel: string;
  readonly rtl: boolean;
  readonly testIDPrefix: string;
  readonly segmented?: boolean;
}

export function DayRangeSelector<Days extends number>({
  options,
  selected,
  onSelect,
  daysLabel,
  rtl,
  testIDPrefix,
  segmented = false,
}: DayRangeSelectorProps<Days>) {
  const styles = segmented ? segments : pills;
  return (
    <View style={[styles.rangeSelector, rtl && common.rowReverse]}>
      {options.map(days => {
        const active = days === selected;
        return (
          <Pressable
            accessibilityRole="tab"
            aria-selected={active}
            accessibilityState={{selected: active}}
            key={days}
            onPress={() => onSelect(days)}
            style={({pressed}) => [
              styles.rangeButton,
              active && styles.rangeButtonSelected,
              pressed && common.pressed,
            ]}
            testID={`${testIDPrefix}-${days}`}>
            <Text
              style={[
                styles.rangeButtonText,
                active && styles.rangeButtonTextSelected,
              ]}>
              {days} {daysLabel}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const common = StyleSheet.create({
  rowReverse: {flexDirection: 'row-reverse'},
  pressed: {opacity: productUiTokens.opacity.pressed},
});

const pills = StyleSheet.create({
  rangeSelector: {flexDirection: 'row', flexWrap: 'wrap'},
  rangeButton: {
    alignItems: 'center',
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
    marginBottom: productUiTokens.spacing.sm,
    marginEnd: productUiTokens.spacing.sm,
    minHeight: 42,
    paddingHorizontal: productUiTokens.spacing.lg,
  },
  rangeButtonSelected: {backgroundColor: productUiTokens.colors.action},
  rangeButtonText: {color: productUiTokens.colors.text, fontWeight: '700'},
  rangeButtonTextSelected: {color: productUiTokens.colors.actionText},
});

const segments = StyleSheet.create({
  rangeSelector: {
    flexDirection: 'row',
    backgroundColor: '#EAF0F4',
    borderRadius: 16,
    padding: 4,
    gap: 4,
  },
  rangeButton: {
    alignItems: 'center',
    borderRadius: 12,
    justifyContent: 'center',
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 8,
  },
  rangeButtonSelected: {backgroundColor: '#255E7F'},
  rangeButtonText: {color: '#536C7D', fontWeight: '700', fontSize: 14},
  rangeButtonTextSelected: {color: '#FFFFFF'},
});
