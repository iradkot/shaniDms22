import React from 'react';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {DestinationLocale} from '../destinations';

const icons = {
  settings: 'tune-variant',
  range: 'chart-pie',
  activity: 'pulse',
  insulin: 'needle',
  coverage: 'access-point',
  info: 'information-outline',
  close: 'close',
} as const;

export const DailyIcon = ({
  name,
  color,
  size = 20,
  locale,
}: {
  readonly name: keyof typeof icons | 'forward' | 'back';
  readonly color: string;
  readonly size?: number;
  readonly locale: DestinationLocale;
}) => (
  <Icon
    accessible={false}
    importantForAccessibility="no"
    name={
      name === 'forward' || name === 'back'
        ? (name === 'back') === (locale === 'he')
          ? 'chevron-right'
          : 'chevron-left'
        : icons[name]
    }
    color={color}
    size={size}
  />
);
