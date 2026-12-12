import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {productUiTokens} from '../ui';

interface AlertChoicesProps<Value> {
  readonly options: readonly Value[];
  readonly selected: Value;
  readonly choose: (value: Value) => void;
  readonly label: (value: Value) => string;
  readonly name: string;
  readonly prefix: string;
  readonly disabled: boolean;
  readonly rtl: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export const AlertChoices = <Value extends string | number>({
  options,
  selected,
  choose,
  label,
  name,
  prefix,
  disabled,
  rtl,
  style,
}: AlertChoicesProps<Value>) => (
  <View
    accessibilityLabel={name}
    accessibilityRole="radiogroup"
    style={[styles.choices, rtl && styles.rowReverse, style]}>
    {options.map(value => {
      const isSelected = selected === value;
      return (
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{selected: isSelected, disabled}}
          disabled={disabled}
          key={value}
          onPress={() => {
            choose(value);
          }}
          style={({pressed}) => [
            styles.choice,
            isSelected && styles.choiceSelected,
            disabled && styles.disabled,
            pressed && styles.pressed,
          ]}
          testID={prefix + value}>
          <Text
            style={[
              styles.choiceText,
              isSelected && styles.choiceTextSelected,
            ]}>
            {label(value)}
          </Text>
        </Pressable>
      );
    })}
  </View>
);

const styles = StyleSheet.create({
  choices: {flexDirection: 'row', flexWrap: 'wrap'},
  rowReverse: {flexDirection: 'row-reverse'},
  choice: {
    backgroundColor: '#FFFFFF',
    borderColor: productUiTokens.colors.border,
    borderRadius: productUiTokens.radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
    marginBottom: productUiTokens.spacing.sm,
    marginEnd: productUiTokens.spacing.sm,
    minHeight: 42,
    paddingHorizontal: productUiTokens.spacing.md,
  },
  choiceSelected: {
    backgroundColor: productUiTokens.colors.action,
    borderColor: productUiTokens.colors.action,
  },
  choiceText: {
    color: productUiTokens.colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  choiceTextSelected: {color: productUiTokens.colors.actionText},
  pressed: {opacity: productUiTokens.opacity.pressed},
  disabled: {opacity: productUiTokens.opacity.disabled},
});
