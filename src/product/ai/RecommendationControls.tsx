import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {AiLocale} from '../../modules/ai';
import {chatStyles} from './ChatTheme';

export {recommendationColors} from './ChatTheme';

export const RecommendationButton = ({
  label,
  onPress,
  testID,
  secondary = false,
  disabled = false,
  selected,
  accessibilityLabel,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly secondary?: boolean;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly accessibilityLabel?: string;
}) => {
  const {s: styles} = useStyles();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{
        disabled,
        ...(selected === undefined ? {} : {selected}),
      }}
      {...(selected === undefined ? {} : {'aria-pressed': selected})}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.button,
        secondary && styles.secondary,
        selected && styles.selected,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
      testID={testID}>
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>
        {label}
      </Text>
    </Pressable>
  );
};

export const RecommendationChoice = ({
  label,
  description,
  locale,
  selected,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly description?: string;
  readonly locale: AiLocale;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) => {
  const {s: styles} = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{checked: selected}}
      accessibilityLabel={description ? `${label}. ${description}` : label}
      onPress={onPress}
      style={({pressed}) => [
        styles.choice,
        selected && styles.choiceSelected,
        pressed && styles.pressed,
        locale === 'he' && styles.reverse,
      ]}
      testID={testID}>
      <View style={[styles.radio, selected && styles.radioSelected]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
      <View style={styles.choiceContent}>
        <Text style={[styles.choiceLabel, locale === 'he' && styles.rtl]}>
          {label}
        </Text>
        {description ? (
          <Text
            style={[styles.choiceDescription, locale === 'he' && styles.rtl]}>
            {description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
};

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    pressed: {opacity: 0.72},
    disabled: {opacity: 0.5},
    button: {
      minHeight: 48,
      minWidth: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 18,
      paddingVertical: 11,
      backgroundColor: colors.teal,
      borderColor: colors.teal,
      borderWidth: 1,
      borderRadius: 16,
    },
    buttonText: {color: colors.onTeal, fontSize: 14, fontWeight: '700'},
    secondary: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    secondaryText: {color: colors.teal},
    selected: {
      backgroundColor: colors.selected,
      borderColor: colors.teal,
    },
    choice: {
      alignItems: 'center',
      flexDirection: 'row',
      minHeight: 60,
      padding: 14,
      gap: 12,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
    },
    choiceSelected: {
      backgroundColor: colors.selected,
      borderColor: colors.teal,
    },
    choiceContent: {flex: 1},
    choiceLabel: {
      color: colors.ink,
      fontSize: 16,
      fontWeight: '600',
    },
    choiceDescription: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 20,
      marginTop: 3,
    },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: colors.control,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioSelected: {borderColor: colors.teal},
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: colors.teal,
    },
  }),
);
