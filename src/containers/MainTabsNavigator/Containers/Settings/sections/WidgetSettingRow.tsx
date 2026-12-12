import React from 'react';
import {View, Text, Pressable} from 'react-native';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import {theme} from 'app/style/theme';
import {addOpacity} from 'app/style/styling.utils';
import {
  getIconContainerStyle,
  getLabelStyle,
  getRowStyle,
} from '../settingsShared';

export function WidgetSettingRow({
  icon,
  title,
  description,
  children,
}: {
  icon: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <View style={getRowStyle()}>
      <View style={getIconContainerStyle()}>
        <MaterialIcons
          name={icon}
          size={theme.typography.size.xl}
          color={theme.textColor}
        />
      </View>
      <View style={{flex: 1, paddingRight: theme.spacing.sm}}>
        <Text style={getLabelStyle()}>{title}</Text>
        <Text
          style={{
            color: theme.textColor,
            opacity: 0.72,
            fontSize: theme.typography.size.xs,
          }}>
          {description}
        </Text>
      </View>
      {children}
    </View>
  );
}

export function WidgetChoices<T extends number | string>({
  value,
  options,
  onSelect,
}: {
  value: T;
  options: readonly {id: T; label: string}[];
  onSelect: (id: T) => void;
}) {
  return (
    <View style={{flexDirection: 'row', alignItems: 'center'}}>
      {options.map(({id, label}) => {
        const selected = value === id;
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{checked: selected}}
            onPress={() => onSelect(id)}
            style={({pressed}) => ({
              paddingHorizontal: 10,
              paddingVertical: 6,
              marginLeft: theme.spacing.xs,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: selected ? theme.textColor : theme.borderColor,
              backgroundColor: selected
                ? addOpacity(theme.textColor, 0.12)
                : pressed
                ? addOpacity(theme.borderColor, 0.4)
                : theme.white,
            })}>
            <Text
              style={{
                color: theme.textColor,
                fontWeight: selected ? '700' : '500',
              }}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
